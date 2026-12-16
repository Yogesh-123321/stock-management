// backend/src/controllers/taxInvoiceGeneratorController.js
import TaxInvoiceGen from "../models/TaxInvoiceGen.js";
import Vendor from "../models/Vendor.js";
import Buyer from "../models/Buyer.js";
import {
  generateTaxInvoicePdf,
  COMPANY_STATE_CODE,
  DEFAULT_BANK_DETAILS,
  DEFAULT_DECLARATION,
  COPY_LABELS,
} from "../utils/generateTaxInvoicePdf.js";
import { numberToWordsIndian } from "../utils/numberToWordsIndian.js";
import { stateFromGstin } from "../utils/gstStates.js";
import { isAdminRole } from "../config/permissions.js";
import { createDocumentApproval } from "../utils/documentApproval.js";
import { uploadFileToCloudinary } from "../config/cloudinary.js";
import Part from "../models/Part.js";
import mongoose from "mongoose";

const escapeRegex = (s = "") => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ---------------------------------------------------------------------------
   Invoice numbering — TISPL/INV/<seq>/<FY>, e.g. TISPL/INV/07/26-27 — the
   same scheme as TISPL/PI/.. and TISPL/PO/..
   The sequence restarts for every financial year (April–March). For a brand
   new financial year / fresh database the first number is TAX_INVOICE_START_SEQ
   (env, default 1); afterwards it is the highest number on record + 1.
   The prefix defaults to "TISPL/INV/" and can be changed with TAX_INVOICE_PREFIX.
--------------------------------------------------------------------------- */
const INVOICE_PREFIX = process.env.TAX_INVOICE_PREFIX || "TISPL/INV/";

function fyString(date = new Date()) {
  const y = date.getFullYear();
  const start = date.getMonth() >= 3 ? y : y - 1;
  return `${String(start % 100).padStart(2, "0")}-${String((start + 1) % 100).padStart(2, "0")}`;
}

async function suggestInvoiceNo(date = new Date()) {
  const fy = fyString(date);
  const docs = await TaxInvoiceGen.find(
    { invoiceNo: new RegExp(`^${escapeRegex(INVOICE_PREFIX)}\\d+/${escapeRegex(fy)}$`) },
    "invoiceNo"
  ).lean();
  let maxSeq = (Number(process.env.TAX_INVOICE_START_SEQ) || 1) - 1;
  for (const d of docs) {
    const m = String(d.invoiceNo).slice(INVOICE_PREFIX.length).match(/^(\d+)\//);
    if (m) maxSeq = Math.max(maxSeq, Number(m[1]));
  }
  return `${INVOICE_PREFIX}${maxSeq + 1}/${fy}`;
}

// "INR Eighteen Thousand Four Hundred Eight Only" (paise handled too)
function inrWords(value) {
  const totalPaise = Math.round((Number(value) || 0) * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  let words = `INR ${numberToWordsIndian(rupees)}`;
  if (paise) words += ` and ${numberToWordsIndian(paise)} Paise`;
  return `${words} Only`;
}

const cleanParty = (p = {}) => {
  const gstin = String(p.gstin || "").trim().toUpperCase();
  const derived = stateFromGstin(gstin);
  return {
    name: String(p.name || "").trim(),
    address: String(p.address || "").trim(),
    gstin,
    stateName: String(p.stateName || "").trim() || derived.stateName,
    stateCode: String(p.stateCode || "").trim() || derived.stateCode,
  };
};

const validDate = (v) => {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

const text = (v) => (v == null ? undefined : String(v).trim() || undefined);

/* ---------------------------------------------------------------------------
   Cloudinary archival — once the invoice is approved its PDF is uploaded to the
   buyer's folder (buyers/<buyer-slug>-<gstin>/generated-tax-invoice/) and the
   permanent URL is stored as `pdfUrl`, exactly like the PI generator.
--------------------------------------------------------------------------- */
async function archiveInvoicePdf(inv) {
  const buffer = await generateTaxInvoicePdf(inv.toObject ? inv.toObject() : inv, {
    copies: [COPY_LABELS[2].label],
  });
  const safeNo = (inv.invoiceNo || "TAX_INVOICE").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
  const pdfUrl = await uploadFileToCloudinary(
    { buffer, mimetype: "application/pdf", originalname: `${safeNo}.pdf` },
    {
      party: { companyName: inv.buyer?.name, taxRegistrationNo: inv.buyer?.gstin },
      kind: "buyer",
      category: "generated-tax-invoice",
    }
  );
  inv.pdfUrl = pdfUrl;
  await inv.save();
  return pdfUrl;
}

// Archival must never block creation/approval — if Cloudinary is down the invoice is still saved.
async function tryArchiveInvoicePdf(inv) {
  try {
    return await archiveInvoicePdf(inv);
  } catch (err) {
    console.error(`[tax-invoice-generator] Cloudinary archive failed for ${inv.invoiceNo}:`, err.message);
    return null;
  }
}


/* ---------------------------------------------------------------------------
   Stock — lines picked from the parts master are taken out of main stock
   (Part.quantityInStock) the moment the invoice is generated, with atomic
   conditional updates (never read-modify-write). Anything already moved is
   rolled back if a later step fails, and a REJECTED invoice puts its stock
   back (restoreTaxInvoiceStock, called from approvalController.js).
   The movement shows in the part's stock history (getPartHistory).
--------------------------------------------------------------------------- */
const STOCK_EPS = 0.0005;
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

async function takeFromStock(partId, qty) {
  const res = await Part.updateOne(
    { _id: partId, quantityInStock: { $gte: qty - STOCK_EPS } },
    { $inc: { quantityInStock: -qty } }
  );
  if (res.modifiedCount !== 1) return false;
  // Float dust guard: never leave stock a hair below zero.
  await Part.updateOne({ _id: partId, quantityInStock: { $lt: 0 } }, { $set: { quantityInStock: 0 } });
  return true;
}

const giveBackToStock = (partId, qty) => Part.updateOne({ _id: partId }, { $inc: { quantityInStock: qty } });

// Total quantity per linked part (the same part on two rows is one deduction).
function stockNeeds(items) {
  const need = new Map();
  for (const it of items) {
    if (!it.part) continue;
    need.set(String(it.part), r3((need.get(String(it.part)) || 0) + it.quantity));
  }
  return need;
}

/** Puts a rejected invoice's stock back. Safe to call twice. */
export async function restoreTaxInvoiceStock(invoiceId) {
  const inv = await TaxInvoiceGen.findOneAndUpdate(
    { _id: invoiceId, stockDeducted: true, stockReversedAt: null },
    { $set: { stockReversedAt: new Date() } },
    { new: true }
  );
  if (!inv) return false;
  for (const [partId, qty] of stockNeeds(inv.items)) await giveBackToStock(partId, qty);
  return true;
}

// GET /api/tax-invoice-generator/parts?q=  — part-number search for the item rows
export async function searchParts(req, res) {
  try {
    const q = String(req.query.q ?? req.query.search ?? "").trim();
    const rx = q ? new RegExp(escapeRegex(q), "i") : null;
    const filter = rx
      ? { $or: [{ ttUniquePartNumber: rx }, { manufacturerPartNumber: rx }, { itemDescription: rx }] }
      : {};
    const parts = await Part.find(filter)
      .select("ttUniquePartNumber manufacturerPartNumber itemDescription hsnCode unit price quantityInStock")
      .sort({ ttUniquePartNumber: 1 })
      .limit(15)
      .lean();
    res.json(
      parts.map((p) => ({
        _id: p._id,
        ttUniquePartNumber: p.ttUniquePartNumber,
        manufacturerPartNumber: p.manufacturerPartNumber || "",
        itemDescription: p.itemDescription || "",
        hsnCode: p.hsnCode || "",
        unit: p.unit || "",
        price: p.price ?? null,
        quantityInStock: p.quantityInStock || 0,
      }))
    );
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator/parties?q=
export async function searchParties(req, res) {
  try {
    const q = String(req.query.q ?? req.query.search ?? "").trim();
    const filter = q
      ? { $or: [{ companyName: new RegExp(escapeRegex(q), "i") }, { taxRegistrationNo: new RegExp(escapeRegex(q), "i") }] }
      : {};
    const pick = (doc, type) => {
      const gstin = doc.taxRegistrationNo || "";
      return {
        _id: doc._id,
        type,
        name: doc.companyName || "",
        gstin,
        address: doc.address || "",
        ...stateFromGstin(gstin),
      };
    };
    const [buyers, vendors] = await Promise.all([
      Buyer.find(filter).sort({ companyName: 1 }).limit(10).lean(),
      Vendor.find(filter).sort({ companyName: 1 }).limit(10).lean(),
    ]);
    res.json([...buyers.map((d) => pick(d, "buyer")), ...vendors.map((d) => pick(d, "vendor"))]);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator/next-no?date=
export async function nextNumber(req, res) {
  try {
    const date = req.query.date ? new Date(req.query.date) : new Date();
    res.json({ invoiceNo: await suggestInvoiceNo(Number.isNaN(date.getTime()) ? new Date() : date) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// POST /api/tax-invoice-generator
export async function generateTaxInvoice(req, res) {
  try {
    const body = req.body || {};
    const invoiceNo = String(body.invoiceNo || "").trim();
    if (!invoiceNo) return res.status(400).json({ message: "Invoice number is required" });

    // "Buyer (Bill to)" and "Consignee (Ship to)" are independent blocks; whichever
    // is left blank is copied from the other.
    const hasBuyer = Boolean(body.buyer?.name?.trim());
    const hasConsignee = Boolean(body.consignee?.name?.trim());
    if (!hasBuyer && !hasConsignee) return res.status(400).json({ message: "Buyer name is required" });
    const buyer = hasBuyer ? cleanParty(body.buyer) : cleanParty(body.consignee);
    const consignee = hasConsignee ? cleanParty(body.consignee) : { ...buyer };

    if (await TaxInvoiceGen.exists({ invoiceNo })) {
      return res.status(409).json({ message: `Invoice ${invoiceNo} already exists. Use a different number.` });
    }

    const items = (Array.isArray(body.items) ? body.items : [])
      .filter((it) => String(it.description || "").trim())
      .map((it) => {
        const quantity = Number(it.quantity) || 0;
        const rate = Number(it.rate) || 0;
        const partId = it.part && mongoose.isValidObjectId(it.part) ? it.part : null;
        return {
          part: partId,
          description: String(it.description).trim(),
          hsnSac: String(it.hsnSac || "").trim(),
          quantity,
          unit: String(it.unit || "NOS").trim().toUpperCase() || "NOS",
          rate,
          amount: Number((quantity * rate).toFixed(2)),
        };
      });
    if (!items.length) return res.status(400).json({ message: "At least one item is required" });

    // Lines linked to a part must have enough main stock — checked up front so a
    // short invoice is refused before anything is saved or moved.
    const needs = stockNeeds(items);
    const linkedParts = needs.size ? await Part.find({ _id: { $in: [...needs.keys()] } }) : [];
    const partById = new Map(linkedParts.map((p) => [String(p._id), p]));
    const shortages = [];
    for (const [id, qty] of needs) {
      const p = partById.get(id);
      if (!p) return res.status(404).json({ message: "One of the selected parts was not found" });
      if (qty > (p.quantityInStock || 0) + STOCK_EPS) {
        shortages.push(`${p.ttUniquePartNumber}: need ${qty}, only ${r3(p.quantityInStock || 0)} in main stock`);
      }
    }
    if (shortages.length) {
      return res.status(400).json({ message: `Not enough main stock — ${shortages.join("; ")}` });
    }
    for (const it of items) {
      if (it.part) it.ttUniquePartNumber = partById.get(String(it.part))?.ttUniquePartNumber || "";
    }

    // Intra-state (same state code as TISPL) -> CGST+SGST, otherwise IGST.
    // The place of supply follows the buyer (bill to). An explicit choice from the form wins.
    const gstin = buyer.gstin || consignee.gstin;
    const derivedType = gstin && gstin.startsWith(COMPANY_STATE_CODE) ? "CGST_SGST" : "IGST";
    const taxType = ["IGST", "CGST_SGST", "NONE"].includes(body.taxType) ? body.taxType : derivedType;
    const taxRate = taxType === "NONE" ? 0 : Number(body.taxRate) || 0;

    const subTotal = Number(items.reduce((s, it) => s + it.amount, 0).toFixed(2));
    const taxAmount = Number(((subTotal * taxRate) / 100).toFixed(2));
    const totalAmount = Number((subTotal + taxAmount).toFixed(2));

    // Take the stock out, remembering what moved so it can be undone on failure.
    const moved = [];
    for (const [id, qty] of needs) {
      if (!(await takeFromStock(id, qty))) {
        for (const [pid, q] of moved) await giveBackToStock(pid, q).catch(() => {});
        const p = await Part.findById(id).select("ttUniquePartNumber quantityInStock");
        return res.status(400).json({
          message: `Not enough main stock for ${p?.ttUniquePartNumber || "a part"} (only ${r3(p?.quantityInStock || 0)} left)`,
        });
      }
      moved.push([id, qty]);
    }

    let invoice;
    try {
    invoice = await TaxInvoiceGen.create({
      stockDeducted: moved.length > 0,
      invoiceNo,
      invoiceDate: validDate(body.invoiceDate) || new Date(),
      irn: text(body.irn),
      ackNo: text(body.ackNo),
      ackDate: validDate(body.ackDate),
      eWayBillNo: text(body.eWayBillNo),
      consignee,
      buyer,
      deliveryNote: text(body.deliveryNote),
      deliveryNoteDate: validDate(body.deliveryNoteDate),
      modeTermsOfPayment: text(body.modeTermsOfPayment),
      referenceNoDate: text(body.referenceNoDate),
      otherReferences: text(body.otherReferences),
      buyersOrderNo: text(body.buyersOrderNo),
      buyersOrderDate: validDate(body.buyersOrderDate),
      dispatchDocNo: text(body.dispatchDocNo),
      dispatchedThrough: text(body.dispatchedThrough),
      destination: text(body.destination),
      billOfLadingNo: text(body.billOfLadingNo),
      motorVehicleNo: text(body.motorVehicleNo),
      termsOfDelivery: text(body.termsOfDelivery),
      bankDetails: text(body.bankDetails) || DEFAULT_BANK_DETAILS,
      declaration: text(body.declaration) || DEFAULT_DECLARATION,
      items,
      taxType,
      taxRate,
      subTotal,
      taxAmount,
      totalAmount,
      amountInWords: inrWords(totalAmount),
      taxAmountInWords: taxAmount > 0 ? inrWords(taxAmount) : "",
      approvalStatus: isAdminRole(req.user?.role) ? "approved" : "pending",
      createdByUser: req.user?._id,
    });
    } catch (createErr) {
      for (const [pid, q] of moved) await giveBackToStock(pid, q).catch(() => {});
      throw createErr;
    }

    if (!isAdminRole(req.user?.role)) {
      // Non-admin invoices wait for admin sign-off (same flow as the PI generator).
      const totalQty = items.reduce((n, it) => n + (Number(it.quantity) || 0), 0);
      await createDocumentApproval({
        docType: "taxinvoice",
        docId: invoice._id,
        refNo: invoice.invoiceNo,
        requestedBy: req.user,
        summary: `${buyer.name} — ${items.length} item(s), ${totalQty} qty`,
        amount: totalAmount,
        requestRemarks: [invoice.termsOfDelivery, invoice.modeTermsOfPayment && `Payment terms: ${invoice.modeTermsOfPayment}`]
          .filter(Boolean)
          .join(" · "),
        payload: { invoiceNo: invoice.invoiceNo, buyerName: buyer.name, buyerGSTIN: buyer.gstin },
      });
    } else {
      // Admin-created invoices are approved immediately, so archive right away.
      await tryArchiveInvoicePdf(invoice);
    }

    res.status(201).json(invoice);
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ message: "Invoice number already exists" });
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator?q=&status=
export async function listTaxInvoices(req, res) {
  try {
    const q = String(req.query.q ?? req.query.search ?? "").trim();
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      filter.$or = [{ invoiceNo: rx }, { "buyer.name": rx }, { "consignee.name": rx }, { buyersOrderNo: rx }];
    }
    res.json(await TaxInvoiceGen.find(filter).sort({ createdAt: -1 }).limit(200).lean());
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator/:id
export async function getTaxInvoice(req, res) {
  try {
    const invoice = await TaxInvoiceGen.findById(req.params.id).lean();
    if (!invoice) return res.status(404).json({ message: "Tax invoice not found" });
    res.json(invoice);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator/:id/copy — an earlier invoice's data with a fresh number.
// e-Invoice / e-way bill identifiers are NOT carried over: they are unique to each invoice.
export async function copyTaxInvoice(req, res) {
  try {
    const src = await TaxInvoiceGen.findById(req.params.id).lean();
    if (!src) return res.status(404).json({ message: "Tax invoice not found" });
    const copy = { ...src };
    ["_id", "createdAt", "updatedAt", "__v", "status", "closedAt", "irn", "ackNo", "ackDate", "eWayBillNo", "approvalStatus", "pdfUrl", "stockDeducted", "stockReversedAt"].forEach(
      (k) => delete copy[k]
    );
    copy.invoiceNo = await suggestInvoiceNo(new Date());
    copy.invoiceDate = new Date();
    res.json({ ...copy, copiedFrom: { invoiceNo: src.invoiceNo } });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// PATCH /api/tax-invoice-generator/:id/status  { status: "open" | "closed" }
export async function setTaxInvoiceStatus(req, res) {
  try {
    const status = req.body?.status === "closed" ? "closed" : "open";
    const invoice = await TaxInvoiceGen.findByIdAndUpdate(
      req.params.id,
      { status, closedAt: status === "closed" ? new Date() : null },
      { new: true }
    ).lean();
    if (!invoice) return res.status(404).json({ message: "Tax invoice not found" });
    res.json(invoice);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}

// GET /api/tax-invoice-generator/:id/download?copy=original|duplicate|triplicate|all
export async function downloadTaxInvoice(req, res) {
  try {
    const doc = await TaxInvoiceGen.findById(req.params.id);
    if (!doc) return res.status(404).json({ message: "Tax invoice not found" });

    // Only an approved invoice may leave the building.
    if (doc.approvalStatus && doc.approvalStatus !== "approved" && !isAdminRole(req.user?.role)) {
      return res.status(403).json({
        message: `This tax invoice is ${doc.approvalStatus}. PDF download unlocks after admin approval.`,
      });
    }

    const copy = String(req.query.copy || "triplicate").toLowerCase();

    // The archived Cloudinary file is the supplier copy — serve it for that default request.
    if (doc.pdfUrl && copy === "triplicate") return res.redirect(doc.pdfUrl);

    const invoice = doc.toObject();
    const labels = copy === "all" ? COPY_LABELS.map((c) => c.label) : [(COPY_LABELS.find((c) => c.key === copy) || COPY_LABELS[2]).label];

    const buffer = await generateTaxInvoicePdf(invoice, { copies: labels });

    // Lazy archive for approved invoices that have no pdfUrl yet.
    if (!doc.pdfUrl && doc.approvalStatus === "approved" && copy === "triplicate") tryArchiveInvoicePdf(doc);

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${invoice.invoiceNo.replace(/\//g, "-")}.pdf"`);
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
}