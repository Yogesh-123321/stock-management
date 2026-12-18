// backend/src/controllers/inwardChallanController.js
import asyncHandler from "express-async-handler";
import InwardChallan from "../models/InwardChallan.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import Vendor from "../models/Vendor.js";
import StockEntry from "../models/StockEntry.js";
import ReceivingSession from "../models/ReceivingSession.js";
import Part from "../models/Part.js";
import { uploadFileToCloudinary } from "../config/cloudinary.js";
import { deleteCloudinaryFiles } from "../utils/cloudinaryCleanup.js";
import { generateBatchCode } from "../utils/batchCode.js";
import { reconcileDelivery } from "./taxInvoiceController.js";

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const userName = (req) => req.user?.name || req.user?.username || "";

// GET /api/inward-challans?vendor=&purchaseOrder=&search=
// search: challan number, vendor name / GSTIN, or the linked PO/PI number.
export const getInwardChallans = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.purchaseOrder) filter.purchaseOrder = req.query.purchaseOrder;
  if (req.query.vendor) filter.vendor = req.query.vendor;

  const q = String(req.query.search || "").trim();
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    const [vendors, pos] = await Promise.all([
      Vendor.find({ $or: [{ companyName: rx }, { taxRegistrationNo: rx }] }, "_id").lean(),
      PurchaseOrder.find({ documentNumber: rx }, "_id").lean(),
    ]);
    filter.$or = [
      { challanNumber: rx },
      ...(vendors.length ? [{ vendor: { $in: vendors.map((v) => v._id) } }] : []),
      ...(pos.length ? [{ purchaseOrder: { $in: pos.map((p) => p._id) } }] : []),
    ];
  }

  const rows = await InwardChallan.find(filter).populate("vendor purchaseOrder").sort({ createdAt: -1 });
  res.json(rows);
});

// GET /api/inward-challans/check-duplicate?vendor=&challanNumber=
// Same challan number twice for one vendor is refused (case-insensitive).
export const checkInwardChallanDuplicate = asyncHandler(async (req, res) => {
  const vendorId = req.query.vendor;
  const challanNumber = String(req.query.challanNumber || "").trim();
  if (!vendorId || !challanNumber) return res.json({ duplicate: false });

  const existing = await InwardChallan.findOne({
    vendor: vendorId,
    challanNumber: { $regex: `^${escapeRegex(challanNumber)}$`, $options: "i" },
  })
    .populate("purchaseOrder")
    .sort({ createdAt: -1 });

  if (!existing) return res.json({ duplicate: false });
  res.json({
    duplicate: true,
    challan: {
      _id: existing._id,
      challanNumber: existing.challanNumber,
      challanDate: existing.challanDate,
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

// GET /api/inward-challans/:id
export const getInwardChallanById = asyncHandler(async (req, res) => {
  const challan = await InwardChallan.findById(req.params.id).populate("vendor purchaseOrder");
  if (!challan) {
    res.status(404);
    throw new Error("Challan not found");
  }
  res.json(challan);
});

// GET /api/inward-challans/:id/stock-entries
// The stock lines this challan moved into IQC (stamped appliedViaChallan).
export const getInwardChallanStockEntries = asyncHandler(async (req, res) => {
  const challan = await InwardChallan.findById(req.params.id).populate("vendor purchaseOrder");
  if (!challan) {
    res.status(404);
    throw new Error("Challan not found");
  }
  const entries = await StockEntry.find({ appliedViaChallan: challan._id })
    .populate("part")
    .sort({ createdAt: -1 });
  const totalQuantity = entries.reduce((sum, e) => sum + (Number(e.quantityReceived) || 0), 0);
  res.json({ challan, entries, totalQuantity });
});

/*
  Moves a delivery's pending stock into IQC once its challan has arrived —
  the challan twin of moveDeliveryStockToIqc in taxInvoiceController.js.
  Lines are stamped with appliedViaChallan (NOT appliedVia, which is
  reserved for tax invoices and is what Billing keys off) and a batch code
  built from the challan date.
*/
const moveDeliveryStockToIqc = async (poDoc, vendorId, challan, receivingSession) => {
  const docIds = [];
  if (poDoc) {
    docIds.push(poDoc._id);
    const sibling =
      (poDoc.linkedDocument && (await PurchaseOrder.findById(poDoc.linkedDocument))) ||
      (await PurchaseOrder.findOne({ linkedDocument: poDoc._id }));
    if (sibling) docIds.push(sibling._id);
  }

  const filter = receivingSession
    ? { receivingSession, iqcStatus: "awaiting_invoice" }
    : docIds.length > 0
    ? { purchaseOrder: { $in: docIds }, iqcStatus: "awaiting_invoice" }
    : { vendor: vendorId, purchaseOrder: null, iqcStatus: "awaiting_invoice" };

  const pending = await StockEntry.find(filter).populate("part");
  const batchCode = generateBatchCode(challan.challanDate);

  const moved = [];
  for (const entry of pending) {
    entry.iqcStatus = "in_iqc_stock";
    entry.appliedAt = new Date();
    entry.appliedViaChallan = challan._id;
    if (batchCode) entry.batchCode = batchCode;
    await entry.save();
    moved.push(entry);
  }
  return moved;
};

// POST /api/inward-challans  (multipart: document + fields)
// Last step of "Receive material" when the vendor sent a challan, not a tax invoice.
export const uploadInwardChallan = asyncHandler(async (req, res) => {
  const { vendor, purchaseOrder, challanNumber, challanDate, quantity, notes, receivingSession } = req.body;

  if (!vendor) {
    res.status(400);
    throw new Error("vendor is required");
  }
  const number = String(challanNumber || "").trim();
  if (!number) {
    res.status(400);
    throw new Error("Challan number is required");
  }
  if (!req.file) {
    res.status(400);
    throw new Error("Challan file is required");
  }

  let qty = null;
  if (quantity !== undefined && quantity !== null && String(quantity).trim() !== "") {
    qty = Number(quantity);
    if (!Number.isFinite(qty) || qty < 0) {
      res.status(400);
      throw new Error("Quantity must be a number, 0 or more");
    }
  }

  const dup = await InwardChallan.findOne({
    vendor,
    challanNumber: { $regex: `^${escapeRegex(number)}$`, $options: "i" },
  });
  if (dup) {
    res.status(409);
    throw new Error(
      `Challan ${number} has already been uploaded for this vendor. Change the challan number before uploading again.`
    );
  }

  let poDoc = null;
  if (purchaseOrder) {
    poDoc = await PurchaseOrder.findById(purchaseOrder);
    if (!poDoc) {
      res.status(404);
      throw new Error("Purchase order / invoice for this delivery not found");
    }
  }

  const vendorDoc = await Vendor.findById(vendor).lean();
  const documentUrl = await uploadFileToCloudinary(req.file, {
    party: vendorDoc || { _id: vendor },
    kind: "vendor",
    category: "challans",
  });

  const challan = await InwardChallan.create({
    vendor,
    purchaseOrder: poDoc ? poDoc._id : null,
    receivingSession: receivingSession || null,
    challanNumber: number,
    challanDate: challanDate || undefined,
    quantity: qty,
    notes,
    documentUrl,
    originalFileName: req.file.originalname,
    enteredBy: userName(req),
  });

  const movedEntries = await moveDeliveryStockToIqc(poDoc, vendor, challan, receivingSession || null);

  // The challan completes the delivery, same as a tax invoice would.
  if (receivingSession) {
    await ReceivingSession.findByIdAndUpdate(receivingSession, {
      currentStep: 5,
      stockEntryDone: true,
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

  // Close the PO/PI when PO/PI, stock and challan quantities all agree.
  const reconciliation = await reconcileDelivery(poDoc, qty);

  const populated = await challan.populate("vendor purchaseOrder");
  res.status(201).json({ ...populated.toObject(), reconciliation, iqcPending });
});

/*
  DELETE /api/inward-challans/:id   — ADMIN ONLY

  Deletes the challan together with every stock line booked against it:
    - lines already ACCEPTED in IQC were credited to main stock, so that
      quantity is taken back out of quantityInStock
    - lines still in IQC / rejected never touched main stock and are removed
    - each part keeps a trace in Part.invoiceDeletions
  Refused (nothing changes) if accepted quantity has already been used.
*/
export const deleteInwardChallan = asyncHandler(async (req, res) => {
  const challan = await InwardChallan.findById(req.params.id).populate("vendor", "companyName");
  if (!challan) {
    res.status(404);
    throw new Error("Challan not found");
  }

  const entries = await StockEntry.find({ appliedViaChallan: challan._id }).populate(
    "part",
    "ttUniquePartNumber itemDescription quantityInStock"
  );

  const takeBack = new Map();
  for (const e of entries) {
    if (!e.stockApplied || !e.part) continue;
    const key = String(e.part._id);
    const row = takeBack.get(key) || { part: e.part, qty: 0 };
    row.qty += Number(e.quantityReceived) || 0;
    takeBack.set(key, row);
  }
  const short = [...takeBack.values()].filter((r) => (Number(r.part.quantityInStock) || 0) + 1e-9 < r.qty);
  if (short.length) {
    res.status(409);
    throw new Error(
      `Part of this challan's stock has already been used, so it cannot be taken back: ${short
        .map((r) => `${r.part.ttUniquePartNumber} (needs ${r.qty}, only ${r.part.quantityInStock} in stock)`)
        .join("; ")}. Revert the issue(s) first.`
    );
  }

  const deletedBy = userName(req);
  const vendorName = challan.vendor?.companyName || "";

  for (const e of entries) {
    if (e.part) {
      const partDoc = await Part.findById(e.part._id);
      if (partDoc) {
        const qty = Number(e.quantityReceived) || 0;
        if (e.stockApplied) {
          partDoc.quantityInStock = Math.max(0, (Number(partDoc.quantityInStock) || 0) - qty);
        }
        partDoc.invoiceDeletions.push({
          invoiceNumber: `Challan ${challan.challanNumber || ""}`.trim(),
          invoiceDate: challan.challanDate || null,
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
  if (challan.purchaseOrder) {
    const po = await PurchaseOrder.findById(challan.purchaseOrder);
    const ids = [challan.purchaseOrder];
    if (po?.linkedDocument) ids.push(po.linkedDocument);
    await PurchaseOrder.updateMany(
      { _id: { $in: ids }, lifecycleStatus: "closed", closedReason: /^Auto-closed/ },
      { lifecycleStatus: "open", closedAt: null, closedReason: "" }
    );
  }

  await challan.deleteOne();
  // The uploaded challan file goes too.
  await deleteCloudinaryFiles(challan.documentUrl);

  res.json({
    message: "Challan deleted",
    _id: challan._id,
    challanNumber: challan.challanNumber || "",
    stockLinesDeleted: entries.length,
    totalQuantityRemoved: entries.reduce((n, e) => n + (Number(e.quantityReceived) || 0), 0),
  });
});