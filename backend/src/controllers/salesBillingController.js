import asyncHandler from "express-async-handler";
import mongoose from "mongoose";
import TaxInvoiceGen, { RECEIPT_METHODS, CASH_RECEIPT } from "../models/TaxInvoiceGen.js";

/**
 * Sales billing = the GST tax invoices WE issue to buyers (Tax invoice
 * generator). Each approved invoice sits here as UNPAID until the buyer's money
 * is received. Receipts can come in installments:
 *
 *      unpaid --part receipt--> partial --last receipt--> paid
 *
 * Counterpart of billingController.js, which handles the vendor invoices we pay.
 * Only invoices that are approved (or pre-date the approval step) are listed:
 * pending ones are not issued yet and rejected ones are void.
 */

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Issued invoices only. A missing approvalStatus means an old, pre-approval invoice.
const ISSUED = { approvalStatus: { $in: ["approved", null] } };

// An invoice with no payment.status is unpaid, unless it was already closed by
// hand on the Tax invoice page (then it counts as paid, with no payment details).
const PAID_Q = {
  $or: [{ "payment.status": "paid" }, { "payment.status": null, status: "closed" }],
};
const PARTIAL_Q = { "payment.status": "partial" };
const STILL_OWED_Q = { $nor: [PAID_Q] }; // unpaid + part-paid

const PAID_EXPR = {
  $or: [
    { $eq: ["$payment.status", "paid"] },
    {
      $and: [{ $eq: [{ $ifNull: ["$payment.status", null] }, null] }, { $eq: ["$status", "closed"] }],
    },
  ],
};

const POPULATE = [{ path: "payment.paidBy", select: "name username" }];

const totalOf = (inv) => round2(inv?.totalAmount);
const statusOf = (inv) => {
  const s = inv?.payment?.status;
  if (s === "paid" || s === "partial") return s;
  return inv?.status === "closed" && !s ? "paid" : "unpaid";
};
const receivedOf = (inv) =>
  statusOf(inv) === "paid"
    ? totalOf(inv)
    : round2(Math.min(Number(inv?.payment?.paidAmount) || 0, totalOf(inv) || Infinity));
const balanceOf = (inv) => Math.max(0, round2(totalOf(inv) - receivedOf(inv)));

const withMoney = (inv) => {
  const o = inv.toObject ? inv.toObject() : inv;
  return {
    ...o,
    payStatus: statusOf(inv),
    amount: totalOf(inv),
    gstTotal: round2(inv.taxAmount),
    paidAmount: receivedOf(inv),
    balance: balanceOf(inv),
  };
};

const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

/** Validates the method / reference / date fields shared by pay and edit. */
function readPaymentFields(body, invoice, { dateRequired }) {
  const method = String(body?.paymentMethod || "").trim();
  if (!RECEIPT_METHODS.includes(method)) return { error: "Choose how the payment was received." };

  // A reference (UTR / cheque no.) is mandatory except for cash, where it is stored as null.
  let utrNumber = null;
  if (method !== CASH_RECEIPT) {
    utrNumber = String(body?.utrNumber || "").trim().toUpperCase();
    if (!utrNumber) return { error: "Enter the UTR / reference number." };
    if (!/^[A-Z0-9][A-Z0-9\-/]{4,39}$/.test(utrNumber))
      return { error: "The reference should be 5–40 characters: letters, digits, - or / only." };
  }

  if (dateRequired && !body?.paymentDate) return { error: "Enter a valid payment date." };
  const paymentDate = body?.paymentDate ? new Date(body.paymentDate) : new Date();
  if (Number.isNaN(paymentDate.getTime())) return { error: "Enter a valid payment date." };
  if (paymentDate.getTime() > Date.now() + 24 * 60 * 60 * 1000)
    return { error: "Payment date cannot be in the future." };
  if (invoice?.invoiceDate && day(paymentDate) < day(invoice.invoiceDate))
    return { error: "Payment date cannot be earlier than the invoice date." };

  return { method, utrNumber, paymentDate, remarks: String(body?.remarks || "").trim() };
}

// GET /api/sales-billing?status=unpaid|partial|paid|all&search=
export const listInvoices = asyncHandler(async (req, res) => {
  const status = String(req.query.status || "unpaid");
  const and = [ISSUED];
  if (status === "paid") and.push(PAID_Q);
  else if (status === "partial") and.push(PARTIAL_Q);
  else if (status === "unpaid") and.push(STILL_OWED_Q); // part-paid invoices stay in this tab

  const q = String(req.query.search || "").trim();
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: "i" };
    and.push({
      $or: [
        { invoiceNo: rx },
        { "buyer.name": rx },
        { "consignee.name": rx },
        { buyersOrderNo: rx },
        { "payment.utrNumber": rx },
        { "payment.installments.utrNumber": rx },
      ],
    });
  }

  const [items, rows] = await Promise.all([
    TaxInvoiceGen.find({ $and: and })
      .select("-pdfUrl")
      .populate(POPULATE)
      .sort(status === "paid" ? { "payment.paidAt": -1, invoiceDate: -1 } : { invoiceDate: -1, createdAt: -1 })
      .limit(500)
      .lean(),
    // Counts and rupee totals per tab (whole collection, not just the 500 rows shown).
    TaxInvoiceGen.aggregate([
      { $match: ISSUED },
      {
        $group: {
          _id: {
            $switch: {
              branches: [
                { case: PAID_EXPR, then: "paid" },
                { case: { $eq: ["$payment.status", "partial"] }, then: "partial" },
              ],
              default: "unpaid",
            },
          },
          count: { $sum: 1 },
          total: { $sum: { $ifNull: ["$totalAmount", 0] } },
          received: { $sum: { $ifNull: ["$payment.paidAmount", 0] } },
        },
      },
    ]),
  ]);

  const by = Object.fromEntries(rows.map((r) => [r._id, r]));
  const g = (k) => by[k] || { count: 0, total: 0, received: 0 };
  const partialDue = Math.max(0, g("partial").total - g("partial").received);
  const counts = {
    unpaid: g("unpaid").count + g("partial").count,
    partial: g("partial").count,
    paid: g("paid").count,
    all: g("unpaid").count + g("partial").count + g("paid").count,
  };
  // Unpaid / Part-paid show what is still OWED; Paid / All show full invoice values.
  const amounts = {
    unpaid: round2(g("unpaid").total + partialDue),
    partial: round2(partialDue),
    paid: round2(g("paid").total),
    all: round2(g("unpaid").total + g("partial").total + g("paid").total),
  };

  const mapped = items.map(withMoney);
  res.json({
    items: mapped,
    counts,
    amounts,
    listedTotal: round2(mapped.reduce((s, r) => s + r.amount, 0)),
    paymentMethods: RECEIPT_METHODS,
  });
});

// GET /api/sales-billing/pending-count — invoices still owing money (for a badge).
export const pendingCount = asyncHandler(async (_req, res) => {
  res.json({ count: await TaxInvoiceGen.countDocuments({ $and: [ISSUED, STILL_OWED_Q] }) });
});

// PATCH /api/sales-billing/:id/pay   { paymentMethod, utrNumber, paymentDate, remarks, amount? }
//   no `amount`         -> the whole remaining balance (invoice closes as "paid")
//   `amount` < balance  -> an installment (invoice becomes / stays "partial")
//   `amount` == balance -> last installment (invoice closes as "paid")
export const markPaid = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Invalid invoice id" });

  const invoice = await TaxInvoiceGen.findOne({ _id: id, ...ISSUED }).select("-pdfUrl");
  if (!invoice) return res.status(404).json({ message: "Tax invoice not found" });
  if (statusOf(invoice) === "paid")
    return res.status(409).json({ message: "This invoice has already been marked as paid." });

  const f = readPaymentFields(req.body, invoice, { dateRequired: false });
  if (f.error) return res.status(400).json({ message: f.error });

  const total = totalOf(invoice);
  const before = round2(Math.max(0, Number(invoice.payment?.paidAmount) || 0));
  const balance = round2(Math.max(0, total - before));

  const raw = req.body?.amount;
  const given = raw !== undefined && raw !== null && String(raw).trim() !== "";
  let amount = balance;
  if (given) {
    amount = round2(Number(raw));
    if (!Number.isFinite(amount) || amount <= 0)
      return res.status(400).json({ message: "Enter an amount greater than 0." });
    if (amount > balance + 0.004)
      return res.status(400).json({
        message: `The amount is more than the balance due (₹${balance.toLocaleString("en-IN", {
          minimumFractionDigits: 2,
        })}).`,
      });
  }

  const nowPaid = round2(before + amount);
  const closes = total <= 0 || nowPaid >= total - 0.004;
  const now = new Date();
  const byName = req.user.name || req.user.username || "";

  const update = {
    $set: {
      "payment.status": closes ? "paid" : "partial",
      "payment.method": f.method,
      "payment.utrNumber": f.utrNumber,
      "payment.paymentDate": f.paymentDate,
      "payment.paidAt": now,
      "payment.paidBy": req.user._id,
      "payment.paidByName": byName,
      "payment.remarks": f.remarks,
      "payment.paidAmount": closes && total > 0 ? total : nowPaid,
      // Keep the older open/closed flag (Tax invoice page) in step.
      status: closes ? "closed" : "open",
      closedAt: closes ? now : null,
    },
  };
  if (amount > 0)
    update.$push = {
      "payment.installments": {
        amount,
        method: f.method,
        utrNumber: f.utrNumber,
        paymentDate: f.paymentDate,
        paidAt: now,
        paidBy: req.user._id,
        paidByName: byName,
        remarks: f.remarks,
      },
    };

  // Applies only if the invoice is still exactly as read above, so two people
  // recording at the same moment can never overwrite each other or over-receive.
  const updated = await TaxInvoiceGen.findOneAndUpdate(
    {
      _id: id,
      $nor: [PAID_Q],
      "payment.paidAmount": before === 0 ? { $in: [0, null] } : before,
    },
    update,
    { new: true }
  )
    .select("-pdfUrl")
    .populate(POPULATE);

  if (!updated)
    return res.status(409).json({
      message: "This invoice was just updated by someone else. Refresh the page and check the balance.",
    });
  res.json(withMoney(updated));
});

// PATCH /api/sales-billing/:id/payment   { paymentMethod, utrNumber, paymentDate, remarks }
// Corrects the LATEST payment of a paid / part-paid invoice. Every change is
// appended to payment.editHistory (from -> to, who, when).
export const updatePayment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Invalid invoice id" });

  const invoice = await TaxInvoiceGen.findOne({ _id: id, ...ISSUED }).select("-pdfUrl");
  if (!invoice) return res.status(404).json({ message: "Tax invoice not found" });
  if (!["paid", "partial"].includes(invoice.payment?.status))
    return res.status(409).json({ message: "No payment has been recorded for this invoice yet." });

  const f = readPaymentFields(req.body, invoice, { dateRequired: true });
  if (f.error) return res.status(400).json({ message: f.error });

  const old = invoice.payment;
  const changes = [];
  const track = (field, from, to) => {
    if (String(from ?? "") !== String(to ?? "")) changes.push({ field, from: String(from ?? ""), to: String(to ?? "") });
  };
  track("Payment method", old.method, f.method);
  track("UTR / reference", old.utrNumber, f.utrNumber);
  track("Payment date", day(old.paymentDate), day(f.paymentDate));
  track("Remarks", old.remarks, f.remarks);

  if (changes.length === 0) {
    await invoice.populate(POPULATE);
    return res.json(withMoney(invoice));
  }

  const byName = req.user.name || req.user.username || "";
  const now = new Date();
  const set = {
    "payment.method": f.method,
    "payment.utrNumber": f.utrNumber,
    "payment.paymentDate": f.paymentDate,
    "payment.remarks": f.remarks,
    "payment.editedAt": now,
    "payment.editedByName": byName,
  };
  const lastIdx = (invoice.payment?.installments?.length || 0) - 1;
  if (lastIdx >= 0) {
    set[`payment.installments.${lastIdx}.method`] = f.method;
    set[`payment.installments.${lastIdx}.utrNumber`] = f.utrNumber;
    set[`payment.installments.${lastIdx}.paymentDate`] = f.paymentDate;
    set[`payment.installments.${lastIdx}.remarks`] = f.remarks;
  }

  const updated = await TaxInvoiceGen.findOneAndUpdate(
    { _id: id, "payment.status": { $in: ["paid", "partial"] } },
    { $set: set, $push: { "payment.editHistory": { at: now, by: req.user._id, byName, changes } } },
    { new: true }
  )
    .select("-pdfUrl")
    .populate(POPULATE);

  if (!updated) return res.status(409).json({ message: "No payment is recorded for this invoice any more." });
  res.json(withMoney(updated));
});

// DELETE /api/sales-billing/:id/payment   { installmentId?, reason }
// Removes a payment entered by mistake. Status is recalculated
// (Paid -> Part-paid -> Unpaid) and the removed entry is kept in
// payment.deletedPayments with who / when / why.
export const deletePayment = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: "Invalid invoice id" });

  const reason = String(req.body?.reason || "").trim();
  if (!reason) return res.status(400).json({ message: "Write a reason for deleting this payment." });

  const invoice = await TaxInvoiceGen.findOne({ _id: id, ...ISSUED }).select("-pdfUrl");
  if (!invoice) return res.status(404).json({ message: "Tax invoice not found" });
  if (!["paid", "partial"].includes(statusOf(invoice)))
    return res.status(409).json({ message: "No payment is recorded for this invoice." });

  const p = invoice.payment || {};
  const all = (p.installments || []).map((i) => (i.toObject ? i.toObject() : i));
  const installmentId = String(req.body?.installmentId || "").trim();

  let removed;
  let remaining;
  if (installmentId) {
    const idx = all.findIndex((i) => String(i._id) === installmentId);
    if (idx < 0) return res.status(404).json({ message: "That payment was not found (it may already be deleted)." });
    removed = all[idx];
    remaining = all.filter((_, i) => i !== idx);
  } else {
    if (all.length) return res.status(400).json({ message: "Choose which payment to delete." });
    // Closed by hand on the Tax invoice page: there is no payment record, only the closed flag.
    removed = {
      amount: totalOf(invoice),
      method: p.method,
      utrNumber: p.utrNumber,
      paymentDate: p.paymentDate,
      paidByName: p.paidByName,
    };
    remaining = [];
  }

  const total = totalOf(invoice);
  const paidAmount = round2(remaining.reduce((s, i) => s + (Number(i.amount) || 0), 0));
  const status = remaining.length === 0 ? "unpaid" : total > 0 && paidAmount >= total - 0.004 ? "paid" : "partial";
  const last = remaining[remaining.length - 1];
  const byName = req.user.name || req.user.username || "";
  const now = new Date();

  const set = {
    "payment.status": status,
    "payment.installments": remaining,
    "payment.paidAmount": paidAmount,
    "payment.method": last?.method || "",
    "payment.utrNumber": last ? last.utrNumber ?? null : null,
    "payment.paymentDate": last?.paymentDate || null,
    "payment.paidAt": last?.paidAt || null,
    "payment.paidBy": last?.paidBy || null,
    "payment.paidByName": last?.paidByName || "",
    "payment.remarks": last?.remarks || "",
    status: status === "paid" ? "closed" : "open",
    closedAt: status === "paid" ? invoice.closedAt || now : null,
  };
  if (!last) {
    set["payment.editedAt"] = null;
    set["payment.editedByName"] = "";
  }

  const sizeGuard = all.length
    ? { "payment.installments": { $size: all.length } }
    : { "payment.installments.0": { $exists: false } };
  const updated = await TaxInvoiceGen.findOneAndUpdate(
    // Either a real payment record, or an invoice closed by hand (no payment.status).
    { _id: id, $or: [{ "payment.status": { $in: ["paid", "partial"] } }, PAID_Q], ...sizeGuard },
    {
      $set: set,
      $push: {
        "payment.deletedPayments": {
          at: now,
          by: req.user._id,
          byName,
          reason,
          amount: round2(removed.amount),
          method: removed.method || "",
          utrNumber: removed.utrNumber ?? null,
          paymentDate: removed.paymentDate || null,
          paidByName: removed.paidByName || "",
        },
      },
    },
    { new: true }
  )
    .select("-pdfUrl")
    .populate(POPULATE);

  if (!updated)
    return res.status(409).json({ message: "This invoice's payments just changed. Refresh the page and try again." });
  res.json(withMoney(updated));
});