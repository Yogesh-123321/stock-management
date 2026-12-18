import asyncHandler from "express-async-handler";
import { uploadFileToCloudinary } from "../config/cloudinary.js";
import { deleteCloudinaryFiles } from "../utils/cloudinaryCleanup.js";
import mongoose from "mongoose";
import TaxInvoice, { GST_TYPES } from "../models/TaxInvoice.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import Vendor from "../models/Vendor.js";
import StockEntry from "../models/StockEntry.js";
import ReceivingSession from "../models/ReceivingSession.js";
import Part from "../models/Part.js";
import { generateBatchCode } from "../utils/batchCode.js";
import { extractInvoiceLineItems, AiExtractionError } from "../utils/aiDocumentExtract.js";
import { getEmbeddings, cosineSimilarity, EmbeddingError } from "../utils/embeddings.js";

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Rounds to 2 decimal places without floating-point drift (e.g. 0.1 + 0.2).
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/*
  Reads the bill-amount fields off a request body and returns either
  { error } or { amounts } ready to spread into TaxInvoice.create().

    totalBill  = paymentAmount + CGST + SGST (or IGST)   — freight is NOT added
    grandTotal = the invoice's own final total as entered / read off the
                 invoice; falls back to totalBill when not given


  Every field is optional (the invoice file is still the only thing required),
  but anything that IS sent must be a valid non-negative number, and only the
  GST figures matching gstType are kept — e.g. with "igst" any CGST/SGST sent
  is dropped, so the stored split can never contradict the chosen type.
  totalBill is computed here so it can't be tampered with from the client; it
  stays null when no amount at all was entered.
*/
const parseAmount = (raw, label) => {
  if (raw === undefined || raw === null || String(raw).trim() === "") return { value: null };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return { error: `${label} must be a number, 0 or more` };
  return { value: round2(n) };
};

export const computeBillAmounts = (body = {}) => {
  const fields = [
    ["paymentAmount", "Payment amount"],
    ["cgstAmount", "CGST"],
    ["sgstAmount", "SGST"],
    ["igstAmount", "IGST"],
    ["freightCharges", "Freight charges"],
    ["grandTotal", "Grand total"],
  ];
  const v = {};
  for (const [key, label] of fields) {
    const r = parseAmount(body[key], label);
    if (r.error) return { error: r.error };
    v[key] = r.value;
  }

  let gstType = String(body.gstType || "").trim() || null;
  if (gstType && !GST_TYPES.includes(gstType)) return { error: "Choose a valid GST type" };

  // GST amounts entered with no type picked: infer it from which ones were
  // filled in, rather than silently throwing the figures away.
  if (!gstType) {
    if (v.igstAmount) gstType = "igst";
    else if (v.cgstAmount || v.sgstAmount) gstType = "cgst_sgst";
  }

  const cgst = gstType === "cgst_sgst" ? v.cgstAmount || 0 : 0;
  const sgst = gstType === "cgst_sgst" ? v.sgstAmount || 0 : 0;
  const igst = gstType === "igst" ? v.igstAmount || 0 : 0;
  const freight = v.freightCharges || 0;

  // Freight is stored and shown alongside the bill but never added to it.
  const anyEntered = v.paymentAmount != null || cgst || sgst || igst;
  const totalBill = anyEntered ? round2((v.paymentAmount || 0) + cgst + sgst + igst) : null;

  return {
    amounts: {
      paymentAmount: v.paymentAmount,
      gstType,
      cgstAmount: cgst,
      sgstAmount: sgst,
      igstAmount: igst,
      freightCharges: freight,
      totalBill,
      grandTotal: v.grandTotal != null ? v.grandTotal : totalBill,
    },
  };
};

// GET /api/tax-invoices?purchaseOrder=&vendor=&search=
// search: matches invoiceNumber OR the vendor's company name/GSTIN OR the
// linked PO/PI's document number — same smart, number-or-party search as
// the other document tables.
export const getTaxInvoices = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.purchaseOrder) filter.purchaseOrder = req.query.purchaseOrder;
  if (req.query.vendor) filter.vendor = req.query.vendor;

  const q = String(req.query.search || "").trim();
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    const [matchingVendors, matchingPOs] = await Promise.all([
      Vendor.find({ $or: [{ companyName: rx }, { taxRegistrationNo: rx }] }, "_id").lean(),
      PurchaseOrder.find({ documentNumber: rx }, "_id").lean(),
    ]);
    const vendorIds = matchingVendors.map((v) => v._id);
    const poIds = matchingPOs.map((p) => p._id);
    filter.$or = [
      { invoiceNumber: rx },
      ...(vendorIds.length ? [{ vendor: { $in: vendorIds } }] : []),
      ...(poIds.length ? [{ purchaseOrder: { $in: poIds } }] : []),
    ];
  }

  const invoices = await TaxInvoice.find(filter)
    .populate("vendor purchaseOrder")
    .sort({ createdAt: -1 });
  res.json(invoices);
});

// GET /api/tax-invoices/check-duplicate?vendor=&invoiceNumber=
// Used by Step 5 of the receiving wizard: the moment an invoice number is
// typed in (or filled in by the AI auto-read of the uploaded file), this
// checks whether the same vendor already has a tax invoice on file with
// that same number — same-number-different-casing/spacing counts as the
// same invoice — so the operator is warned before uploading what's likely
// a duplicate, rather than after. Matching is scoped to the vendor only
// (not the PO/PI), since the same invoice number should never repeat for
// one vendor regardless of which delivery it's tied to.
export const checkTaxInvoiceDuplicate = asyncHandler(async (req, res) => {
  const vendorId = req.query.vendor;
  const invoiceNumber = String(req.query.invoiceNumber || "").trim();

  if (!vendorId || !invoiceNumber) {
    return res.json({ duplicate: false });
  }

  const existing = await TaxInvoice.findOne({
    vendor: vendorId,
    invoiceNumber: { $regex: `^${escapeRegex(invoiceNumber)}$`, $options: "i" },
  })
    .populate("purchaseOrder")
    .sort({ createdAt: -1 });

  if (!existing) {
    return res.json({ duplicate: false });
  }

  res.json({
    duplicate: true,
    invoice: {
      _id: existing._id,
      invoiceNumber: existing.invoiceNumber,
      invoiceDate: existing.invoiceDate,
      createdAt: existing.createdAt,
      purchaseOrder: existing.purchaseOrder
        ? {
            documentType: existing.purchaseOrder.documentType,
            documentNumber: existing.purchaseOrder.documentNumber,
          }
        : null,
    },
  });
});

// GET /api/tax-invoices/:id
export const getTaxInvoiceById = asyncHandler(async (req, res) => {
  const invoice = await TaxInvoice.findById(req.params.id).populate("vendor purchaseOrder");
  if (!invoice) {
    res.status(404);
    throw new Error("Tax invoice not found");
  }
  res.json(invoice);
});

// Shared by getTaxInvoiceStockEntries and getTaxInvoiceLineMatch: the stock
// entries THIS invoice actually pulled into IQC when it was uploaded (see
// moveDeliveryStockToIqc) — i.e. only what was entered in that one
// receiving session before this invoice arrived, not the PO/PI's whole
// receiving history. Every entry moved into IQC by an invoice upload is
// stamped appliedVia = that invoice's id at the time, so that stamp is the
// reliable scope here — matching by PO/PI id alone (the old approach)
// pulled in stock entered on other days / other sessions against the same
// still-open PO/PI, which is the bug this fixes.
const resolveStockEntriesForInvoice = async (invoice) => {
  const docIds = [];
  const linkedDocs = [];

  if (invoice.purchaseOrder) {
    docIds.push(invoice.purchaseOrder._id);
    linkedDocs.push(invoice.purchaseOrder);

    // The PO and PI of one delivery are cross-linked — stock may have been
    // booked against either of them, so include the sibling as well (this
    // only affects the "linked documents" info chips shown in the dialog,
    // not which stock entries are listed).
    const sibling =
      (invoice.purchaseOrder.linkedDocument &&
        (await PurchaseOrder.findById(invoice.purchaseOrder.linkedDocument))) ||
      (await PurchaseOrder.findOne({ linkedDocument: invoice.purchaseOrder._id }));

    if (sibling) {
      docIds.push(sibling._id);
      linkedDocs.push(sibling);
    }
  }

  const linkedDocuments = linkedDocs.map((d) => ({
    _id: d._id,
    documentType: d.documentType,
    documentNumber: d.documentNumber,
    totalQuantity: d.totalQuantity,
    lifecycleStatus: d.lifecycleStatus,
  }));

  const entries = await StockEntry.find({ appliedVia: invoice._id })
    .populate("part")
    .sort({ createdAt: -1 });

  // Purely informational now (shown as a note in the dialog when there was
  // no PO/PI on record for this invoice) — no longer used to pick the
  // entries query above.
  const matchedBy = docIds.length > 0 ? "purchase_order" : "vendor_without_document";

  return { entries, matchedBy, linkedDocuments };
};

// GET /api/tax-invoices/:id/stock-entries
// Every stock entry booked against the PO/PI (and its cross-linked sibling
// document) that this tax invoice belongs to — shown in the drill-down dialog.
//
// Response shape is dictated by <InvoiceStockDialog/> on the frontend:
//   { invoice, entries, totalQuantity, matchedBy, linkedDocuments }
export const getTaxInvoiceStockEntries = asyncHandler(async (req, res) => {
  const invoice = await TaxInvoice.findById(req.params.id).populate("vendor purchaseOrder");
  if (!invoice) {
    res.status(404);
    throw new Error("Tax invoice not found");
  }

  const { entries, matchedBy, linkedDocuments } = await resolveStockEntriesForInvoice(invoice);

  const totalQuantity = entries.reduce(
    (sum, entry) => sum + (Number(entry.quantityReceived) || 0),
    0
  );

  res.json({ invoice, entries, totalQuantity, matchedBy, linkedDocuments });
});

const isPdfUrlOrName = (invoice) =>
  /\.pdf(\?|$)/i.test(invoice?.documentUrl || "") || /\.pdf$/i.test(invoice?.originalFileName || "");

// Word (.docx) invoices can be read too — their text is extracted and sent to
// the AI (see docxToText in utils/aiDocumentExtract.js). Older uploads have no
// extension in the stored URL, so the original file name is checked as well.
const isDocxUrlOrName = (invoice) =>
  /\.docx(\?|$)/i.test(invoice?.documentUrl || "") || /\.docx$/i.test(invoice?.originalFileName || "");

const partDescriptionOf = (part) => part?.itemDescription || "";
const partNumberOf = (part) => part?.ttUniquePartNumber || part?.manufacturerPartNumber || "";

// Score two things (0-1) by exact match, or a loose "one contains the
// other" fallback for part numbers keyed/printed slightly differently
// (leading zeros, dashes, casing already stripped by toUpperCase/trim).
const partNumberScore = (a, b) => {
  const x = String(a || "").trim().toUpperCase();
  const y = String(b || "").trim().toUpperCase();
  if (!x || !y) return null; // no signal either way
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.6;
  return 0;
};

// Shared "how close are these two numbers" scorer — used for both
// quantity and price agreement (a 1 = exact match, tapering to 0 the
// further apart the two values are, relative to their own size).
const closenessScore = (a, b) => {
  if (a == null || b == null) return null; // no signal either way
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (x === y) return 1;
  const diff = Math.abs(x - y);
  const base = Math.max(x, y, 1);
  return Math.max(0, 1 - diff / base);
};

const quantityScore = closenessScore;

// Compares the per-unit rate AI-extracted from the invoice line
// (invoiceLine.unitPrice — see utils/aiDocumentExtract.js) against the
// price registered on the matched part at registration time (Part.price
// — see models/Part.js / utils/stockBooking.js). Both are a rate per
// `unit` (PCS/KG/MTR/...), not a line total, so they're directly
// comparable regardless of quantity.
const priceScore = (invoiceUnitPrice, partPrice) => closenessScore(invoiceUnitPrice, partPrice);

// Weighted blend of however many of the four signals are actually
// available for this pair — a signal that's missing on one side (e.g. no
// part number printed on the invoice, or no price registered on the part
// yet) is left out of the average rather than silently counted as 0, so a
// good description match on a document with nothing else to compare
// doesn't get unfairly capped.
const combineScores = (descSim, partScore, qtyScore, priceScoreValue) => {
  const weighted = [
    [descSim, 0.45],
    [partScore, 0.2],
    [qtyScore, 0.2],
    [priceScoreValue, 0.15],
  ].filter(([s]) => s != null);
  if (weighted.length === 0) return 0;
  const totalWeight = weighted.reduce((sum, [, w]) => sum + w, 0);
  const sum = weighted.reduce((acc, [s, w]) => acc + s * w, 0);
  return sum / totalWeight;
};

const MIN_MATCH_SIMILARITY = 0.35; // below this, descriptions are treated as unrelated, not a weak match

// GET /api/tax-invoices/:id/line-match?refresh=true
//
// Reads the invoice PDF's own line items (via AI, cached on the invoice
// document afterwards) and semantically matches each one to a stock entry
// booked against this invoice — via embeddings on the description text,
// blended with part-number and quantity agreement into one correctness
// score per pair. Feeds <InvoiceStockDialog/>'s "Matched" and
// "Differences" tabs.
export const getTaxInvoiceLineMatch = asyncHandler(async (req, res) => {
  const invoice = await TaxInvoice.findById(req.params.id).populate("vendor purchaseOrder");
  if (!invoice) {
    res.status(404);
    throw new Error("Tax invoice not found");
  }

  const isPdf = isPdfUrlOrName(invoice);
  const isDocx = !isPdf && isDocxUrlOrName(invoice);
  if (!isPdf && !isDocx) {
    res.status(400);
    throw new Error("Only PDF and Word (.docx) invoices can be read for line-item matching right now");
  }

  const forceRefresh = String(req.query.refresh || "") === "true";

  // An empty cached list is treated as "not read yet" — a genuine read never
  // stores zero lines (see extractInvoiceLineItems), so an empty array here is
  // left over from a bad earlier read and should be redone, not reused.
  if (!invoice.extractedLines?.length || forceRefresh) {
    let fileResponse;
    try {
      fileResponse = await fetch(invoice.documentUrl);
      if (!fileResponse.ok) throw new Error(`HTTP ${fileResponse.status} fetching invoice file`);
    } catch (err) {
      res.status(502);
      throw new Error(`Couldn't download the invoice file to read it: ${err.message}`);
    }
    const arrayBuffer = await fileResponse.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    try {
      const { lineItems, modelUsed } = await extractInvoiceLineItems({
        buffer,
        mimeType: isDocx
          ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          : "application/pdf",
        fileName: invoice.originalFileName || (isDocx ? "invoice.docx" : "invoice.pdf"),
      });
      invoice.extractedLines = lineItems;
      invoice.lineExtractionModel = modelUsed;
      invoice.lineExtractedAt = new Date();
      await invoice.save();
    } catch (err) {
      res.status(err instanceof AiExtractionError ? 502 : 500);
      throw new Error(err.message || "Could not read line items from this invoice");
    }
  }

  const { entries: stockEntries } = await resolveStockEntriesForInvoice(invoice);
  const invoiceLines = invoice.extractedLines || [];

  if (invoiceLines.length === 0 || stockEntries.length === 0) {
    return res.json({
      lines: invoiceLines,
      modelUsed: invoice.lineExtractionModel,
      lineExtractedAt: invoice.lineExtractedAt,
      matches: [],
      unmatchedInvoiceLines: invoiceLines,
      unmatchedStockEntries: stockEntries,
    });
  }

  // One batched embeddings call for every invoice-line description and
  // every stock-entry (part) description, in a fixed order we can slice
  // back apart afterwards.
  const invoiceTexts = invoiceLines.map((l) => l.description || l.partNumber || "");
  const stockTexts = stockEntries.map((e) => partDescriptionOf(e.part) || partNumberOf(e.part) || "");

  let invoiceVectors;
  let stockVectors;
  try {
    const allVectors = await getEmbeddings([...invoiceTexts, ...stockTexts]);
    invoiceVectors = allVectors.slice(0, invoiceTexts.length);
    stockVectors = allVectors.slice(invoiceTexts.length);
  } catch (err) {
    res.status(err instanceof EmbeddingError ? 502 : 500);
    throw new Error(err.message || "Could not run semantic matching for this invoice");
  }

  // Score every invoice-line / stock-entry pair, then greedily assign
  // highest-scoring pairs first (each side used at most once) — simple and
  // good enough at the line counts a single delivery invoice has.
  const pairs = [];
  for (let i = 0; i < invoiceLines.length; i++) {
    for (let j = 0; j < stockEntries.length; j++) {
      const descSim = cosineSimilarity(invoiceVectors[i], stockVectors[j]);
      if (descSim < MIN_MATCH_SIMILARITY) continue;
      const partScore = partNumberScore(invoiceLines[i].partNumber, partNumberOf(stockEntries[j].part));
      const qtyScore = quantityScore(invoiceLines[i].quantity, stockEntries[j].quantityReceived);
      const priceScoreValue = priceScore(invoiceLines[i].unitPrice, stockEntries[j].price ?? stockEntries[j].part?.price);
      pairs.push({
        i,
        j,
        descSim,
        partScore,
        qtyScore,
        priceScoreValue,
        score: combineScores(descSim, partScore, qtyScore, priceScoreValue),
      });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const usedInvoiceLines = new Set();
  const usedStockEntries = new Set();
  const matches = [];

  for (const pair of pairs) {
    if (usedInvoiceLines.has(pair.i) || usedStockEntries.has(pair.j)) continue;
    usedInvoiceLines.add(pair.i);
    usedStockEntries.add(pair.j);

    const invoiceLine = invoiceLines[pair.i];
    const stockEntry = stockEntries[pair.j];
    const differences = [];
    if (pair.qtyScore != null && pair.qtyScore < 1) {
      differences.push({
        field: "quantity",
        invoiceValue: invoiceLine.quantity,
        enteredValue: stockEntry.quantityReceived,
      });
    }
    if (pair.partScore != null && pair.partScore < 1) {
      differences.push({
        field: "partNumber",
        invoiceValue: invoiceLine.partNumber,
        enteredValue: partNumberOf(stockEntry.part),
      });
    }
    if (pair.priceScoreValue != null && pair.priceScoreValue < 1) {
      differences.push({
        field: "price",
        invoiceValue: invoiceLine.unitPrice,
        enteredValue: stockEntry.price ?? stockEntry.part?.price ?? null,
      });
    }

    matches.push({
      invoiceLine,
      stockEntry,
      score: Math.round(pair.score * 100),
      descriptionSimilarity: Math.round(pair.descSim * 100),
      differences,
    });
  }

  matches.sort((a, b) => b.score - a.score);

  const unmatchedInvoiceLines = invoiceLines.filter((_, i) => !usedInvoiceLines.has(i));
  const unmatchedStockEntries = stockEntries.filter((_, j) => !usedStockEntries.has(j));

  res.json({
    lines: invoiceLines,
    modelUsed: invoice.lineExtractionModel,
    lineExtractedAt: invoice.lineExtractedAt,
    matches,
    unmatchedInvoiceLines,
    unmatchedStockEntries,
  });
});

// Total quantity actually entered into stock against a PO/PI (and, when the
// PO and PI of the same delivery are cross-linked, against either of them).
const stockQtyForDocs = async (docIds) => {
  const ids = docIds.filter(Boolean).map((id) => new mongoose.Types.ObjectId(String(id)));
  if (ids.length === 0) return 0;
  const [row] = await StockEntry.aggregate([
    { $match: { purchaseOrder: { $in: ids } } },
    { $group: { _id: null, total: { $sum: "$quantityReceived" } } },
  ]);
  return row?.total || 0;
};

/*
  Reconcile a delivery once the tax invoice arrives.

  - Collects the PO and the PI of the delivery (they are cross-linked via
    linkedDocument) plus the quantity each of them declares.
  - Sums every stock entry booked against either document.
  - If all declared quantities are present and equal the stock quantity (and
    the invoice quantity, when it was captured), both documents are closed.
  - Otherwise they are deliberately left open so the shortfall/excess can be
    chased, and the mismatch is reported back to the caller.
*/
export const reconcileDelivery = async (primaryDoc, invoiceQuantity) => {
  if (!primaryDoc) return null;

  const docs = [primaryDoc];
  if (primaryDoc.linkedDocument) {
    const sibling = await PurchaseOrder.findById(primaryDoc.linkedDocument);
    if (sibling) docs.push(sibling);
  }

  const stockQty = await stockQtyForDocs(docs.map((d) => d._id));

  const declared = docs
    .filter((d) => d.totalQuantity !== null && d.totalQuantity !== undefined)
    .map((d) => ({ type: d.documentType, number: d.documentNumber || "", qty: Number(d.totalQuantity) }));

  const invQty =
    invoiceQuantity === undefined || invoiceQuantity === null || invoiceQuantity === ""
      ? null
      : Number(invoiceQuantity);

  // Every document of the delivery must declare a quantity, otherwise there is
  // nothing to reconcile against and the documents stay open.
  const allDeclared = declared.length === docs.length && declared.length > 0;
  const quantities = [...declared.map((d) => d.qty), stockQty];
  if (invQty !== null) quantities.push(invQty);

  const matched = allDeclared && quantities.every((q) => q === quantities[0]);

  if (matched) {
    await PurchaseOrder.updateMany(
      { _id: { $in: docs.map((d) => d._id) } },
      {
        lifecycleStatus: "closed",
        closedAt: new Date(),
        closedReason: "Auto-closed: PO / PI, stock entry and tax invoice quantities matched",
        status: "completed",
      }
    );
  }

  return {
    matched,
    stockQuantity: stockQty,
    invoiceQuantity: invQty,
    documents: declared,
    documentsClosed: matched,
    reason: matched
      ? "Quantities matched — PO/PI closed automatically"
      : !allDeclared
      ? "Quantity not recorded on every PO/PI of this delivery — left open"
      : "Quantities do not match — PO/PI left open",
  };
};

/*
  Moves a delivery's stock into IQC once its tax invoice has arrived.

  Material entered in Step 4 of the receiving wizard is logged as a
  StockEntry right away, but is deliberately kept OUT of the part's
  quantityInStock (stockApplied: false, iqcStatus: "awaiting_invoice") until
  the tax invoice for the same delivery shows up. This function is that
  trigger — but it no longer credits stock directly. Instead it hands the
  line to IQC (Incoming Quality Control):

    - the line's iqcStatus becomes "in_iqc_stock" — held in "IQC stock",
      separate from the part's main stock
    - it stays there, out of quantityInStock, until someone fills out an
      IQC report for it and marks it accepted or rejected (see
      submitIqcReport in iqcInspectionController.js)
    - only an "accepted" decision ever credits Part.quantityInStock; a
      line left unresolved, or marked "rejected", never does

  Finds every not-yet-processed StockEntry for this delivery — matched the
  same way getTaxInvoiceStockEntries matches them (by PO/PI id, and its
  cross-linked sibling, or by vendor when neither document exists) — and
  stamps each with a batch code (WW/YY) built from the invoice's own
  invoiceDate — see utils/batchCode.js. If the invoice didn't carry a date,
  invoiceDate is null and no batch code is generated (left blank rather than
  guessed from "today", since that would be exactly the stock-entry date
  this is meant to be independent of).
*/
const moveDeliveryStockToIqc = async (poDoc, vendorId, invoiceId, invoiceDate, receivingSession = null) => {
  const docIds = [];
  if (poDoc) {
    docIds.push(poDoc._id);
    const sibling =
      (poDoc.linkedDocument && (await PurchaseOrder.findById(poDoc.linkedDocument))) ||
      (await PurchaseOrder.findOne({ linkedDocument: poDoc._id }));
    if (sibling) docIds.push(sibling._id);
  }

  // When the invoice is uploaded from the "Receive material" wizard, only the
  // lines logged in THAT delivery move to IQC. Without this, an invoice for one
  // delivery would also sweep in another delivery's lines (same vendor with no
  // PO/PI, or the same PO/PI received across sessions) whose own tax invoice
  // has not been uploaded — stock must reach IQC only against its own invoice.
  const filter = receivingSession
    ? { receivingSession, iqcStatus: "awaiting_invoice" }
    : docIds.length > 0
    ? { purchaseOrder: { $in: docIds }, iqcStatus: "awaiting_invoice" }
    : { vendor: vendorId, purchaseOrder: null, iqcStatus: "awaiting_invoice" };

  const pending = await StockEntry.find(filter).populate("part");
  const batchCode = generateBatchCode(invoiceDate);

  const movedEntries = [];
  for (const entry of pending) {
    entry.iqcStatus = "in_iqc_stock";
    entry.appliedAt = new Date();
    entry.appliedVia = invoiceId;
    if (batchCode) entry.batchCode = batchCode;
    await entry.save();
    movedEntries.push(entry);
  }

  return movedEntries;
};

// POST /api/tax-invoices (upload the tax invoice for a delivery, after stock entry)
export const uploadTaxInvoice = asyncHandler(async (req, res) => {
  const { vendor, purchaseOrder, invoiceNumber, invoiceDate, notes, invoiceQuantity, receivingSession } = req.body;

  // Bill amounts (payment + GST; freight kept separate) — optional, validated up front so a
  // bad figure is rejected before the file is uploaded or any stock moves.
  const { error: amountError, amounts } = computeBillAmounts(req.body);
  if (amountError) {
    res.status(400);
    throw new Error(amountError);
  }

  if (!vendor) {
    res.status(400);
    throw new Error("vendor is required");
  }
  if (!req.file) {
    res.status(400);
    throw new Error("Tax invoice file is required");
  }

  // Reject a duplicate invoice number for this vendor outright — this is
  // the same check as GET /check-duplicate above (used by Step 5 to warn
  // before upload), repeated here server-side so a stale/bypassed frontend
  // check can never actually create a second invoice under the same number.
  const trimmedInvoiceNumber = String(invoiceNumber || "").trim();
  if (trimmedInvoiceNumber) {
    const dup = await TaxInvoice.findOne({
      vendor,
      invoiceNumber: { $regex: `^${escapeRegex(trimmedInvoiceNumber)}$`, $options: "i" },
    });
    if (dup) {
      res.status(409);
      throw new Error(
        `Invoice ${trimmedInvoiceNumber} has already been uploaded for this vendor. Change the invoice number before uploading again.`
      );
    }
  }

  // A PO/PI link is optional — the invoice may be the only paperwork received.
  let poDoc = null;
  if (purchaseOrder) {
    poDoc = await PurchaseOrder.findById(purchaseOrder);
    if (!poDoc) {
      res.status(404);
      throw new Error("Purchase order / invoice for this delivery not found");
    }
  }

  // Filed under the vendor's own Cloudinary folder.
  const vendorDoc = await Vendor.findById(vendor).lean();
  const documentUrl = await uploadFileToCloudinary(req.file, {
    party: vendorDoc || { _id: vendor },
    kind: "vendor",
    category: "tax-invoices",
  });

  const invoice = await TaxInvoice.create({
    vendor,
    purchaseOrder: poDoc ? poDoc._id : null,
    invoiceNumber,
    invoiceDate: invoiceDate || undefined,
    notes,
    documentUrl,
    originalFileName: req.file.originalname,
    ...amounts,
  });

  // The invoice has now arrived — every stock entry for this delivery that
  // was still pending moves into IQC stock (not the parts master yet — see
  // moveDeliveryStockToIqc above) and is stamped with a batch code derived
  // from the invoice's own date.
  const movedEntries = await moveDeliveryStockToIqc(
    poDoc,
    vendor,
    invoice._id,
    invoice.invoiceDate,
    receivingSession || null
  );

  // The tax invoice is what completes a delivery in the "Receive material"
  // wizard. The session is closed here, server-side, only once the invoice has
  // really been saved — it can no longer be marked complete without one (see
  // updateReceivingSession).
  if (receivingSession) {
    await ReceivingSession.findByIdAndUpdate(receivingSession, {
      currentStep: 5,
      stockEntryDone: true,
      taxInvoiceDone: true,
      status: "completed",
      completedAt: new Date(),
      lastSavedAt: new Date(),
    });
  }
  const iqcPending = {
    count: movedEntries.length,
    totalQuantity: movedEntries.reduce((sum, e) => sum + (Number(e.quantityReceived) || 0), 0),
    entryIds: movedEntries.map((e) => String(e._id)),
  };

  // Close the PO/PI automatically when everything lines up, else leave open.
  // (Reconciliation is purely about quantities entered vs. the PO/PI/invoice
  // documents, so it runs regardless of IQC outcome.)
  const reconciliation = await reconcileDelivery(poDoc, invoiceQuantity);

  const populated = await invoice.populate("vendor purchaseOrder");
  res.status(201).json({ ...populated.toObject(), reconciliation, iqcPending });
});

/*
  DELETE /api/tax-invoices/:id   — ADMIN ONLY

  Deletes a tax invoice together with every stock line booked against it
  (the lines it moved into IQC, plus any added to it later):

    - lines already ACCEPTED in IQC were credited to the part's main stock,
      so that quantity is taken back out of quantityInStock
    - lines still in IQC stock or rejected never touched main stock, so
      they are simply removed
    - each affected part gets an entry in Part.invoiceDeletions, which is
      what the part's "Stock movements" history shows ("Tax invoice
      deleted") — the removal always leaves a trace

  Refused (nothing changes) when:
    - a payment is recorded against the invoice — delete the payment on the
      Billing page first
    - an accepted line's quantity has already been used (issued in a kit /
      to R&D / as a sample), so taking it back would push stock below zero —
      revert that issue first

  A PO/PI that was auto-closed because its quantities matched is re-opened,
  since the stock behind that match no longer exists.
*/
export const deleteTaxInvoice = asyncHandler(async (req, res) => {
  const invoice = await TaxInvoice.findById(req.params.id).populate("vendor", "companyName");
  if (!invoice) {
    res.status(404);
    throw new Error("Tax invoice not found");
  }

  const pay = invoice.payment || {};
  if (pay.status === "paid" || pay.status === "partial" || Number(pay.paidAmount) > 0) {
    res.status(409);
    throw new Error(
      "A payment is recorded against this invoice. Delete the payment on the Billing page first, then delete the invoice."
    );
  }

  const entries = await StockEntry.find({ appliedVia: invoice._id }).populate(
    "part",
    "ttUniquePartNumber itemDescription quantityInStock"
  );

  // Work out the stock effect per part up front, so a refusal changes nothing.
  const takeBack = new Map(); // partId -> { part, qty }
  for (const e of entries) {
    if (!e.stockApplied || !e.part) continue;
    const key = String(e.part._id);
    const row = takeBack.get(key) || { part: e.part, qty: 0 };
    row.qty += Number(e.quantityReceived) || 0;
    takeBack.set(key, row);
  }
  const short = [...takeBack.values()].filter(
    (r) => (Number(r.part.quantityInStock) || 0) + 1e-9 < r.qty
  );
  if (short.length) {
    res.status(409);
    throw new Error(
      `Part of this invoice's stock has already been used, so it cannot be taken back: ${short
        .map(
          (r) =>
            `${r.part.ttUniquePartNumber} (needs ${r.qty}, only ${r.part.quantityInStock} in stock)`
        )
        .join("; ")}. Revert the issue(s) first.`
    );
  }

  const deletedBy = req.user?.name || req.user?.username || "";
  const vendorName = invoice.vendor?.companyName || "";

  for (const e of entries) {
    if (e.part) {
      const partDoc = await Part.findById(e.part._id);
      if (partDoc) {
        const qty = Number(e.quantityReceived) || 0;
        if (e.stockApplied) {
          partDoc.quantityInStock = Math.max(0, (Number(partDoc.quantityInStock) || 0) - qty);
        }
        partDoc.invoiceDeletions.push({
          invoiceNumber: invoice.invoiceNumber || "",
          invoiceDate: invoice.invoiceDate || null,
          vendorName,
          quantity: qty,
          unit: e.unit || "",
          price: e.price ?? null,
          batchCode: e.batchCode || "",
          iqcStatus: e.iqcStatus || "",
          removedFromStock: !!e.stockApplied,
          deletedBy,
          deletedAt: new Date(),
        });
        await partDoc.save();
      }
    }
    await e.deleteOne();
  }

  // Re-open a PO/PI that was auto-closed on the strength of this delivery.
  if (invoice.purchaseOrder) {
    const po = await PurchaseOrder.findById(invoice.purchaseOrder);
    const ids = [invoice.purchaseOrder];
    if (po?.linkedDocument) ids.push(po.linkedDocument);
    await PurchaseOrder.updateMany(
      {
        _id: { $in: ids },
        lifecycleStatus: "closed",
        closedReason: /^Auto-closed/,
      },
      { lifecycleStatus: "open", closedAt: null, closedReason: "" }
    );
  }

  await invoice.deleteOne();
  // The uploaded invoice file goes too.
  await deleteCloudinaryFiles(invoice.documentUrl);

  res.json({
    message: "Tax invoice deleted",
    _id: invoice._id,
    invoiceNumber: invoice.invoiceNumber || "",
    stockLinesDeleted: entries.length,
    totalQuantityRemoved: entries.reduce((n, e) => n + (Number(e.quantityReceived) || 0), 0),
  });
});