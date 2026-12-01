// backend/src/models/TaxInvoiceGen.js
import mongoose from "mongoose";

/*
  A GST Tax Invoice issued by TISPL to a buyer (domestic sale) — built from the
  "TAX INVOICE" template. Distinct from the TaxInvoice model, which stores
  invoices a *vendor* sends TISPL while receiving material.
*/
const partySchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, default: "" },
    address: { type: String, trim: true, default: "" },
    gstin: { type: String, trim: true, default: "" },
    stateName: { type: String, trim: true, default: "" },
    stateCode: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

const itemSchema = new mongoose.Schema(
  {
    description: { type: String, required: true, trim: true },
    hsnSac: { type: String, trim: true, default: "" },
    quantity: { type: Number, required: true, min: 0 },
    unit: { type: String, trim: true, default: "NOS" },
    rate: { type: Number, min: 0, default: 0 },
    amount: { type: Number, min: 0, default: 0 }, // quantity * rate, computed server-side
  },
  { _id: false }
);

const taxInvoiceGenSchema = new mongoose.Schema(
  {
    invoiceNo: { type: String, required: true, trim: true, unique: true },
    invoiceDate: { type: Date, required: true },

    // e-Invoice (IRP) details — optional, printed above the invoice when present
    irn: { type: String, trim: true },
    ackNo: { type: String, trim: true },
    ackDate: { type: Date },
    eWayBillNo: { type: String, trim: true },

    // "Consignee (Ship to)" and "Buyer (Bill to)" are independent blocks
    consignee: { type: partySchema, default: () => ({}) },
    buyer: { type: partySchema, default: () => ({}) },

    deliveryNote: { type: String, trim: true },
    deliveryNoteDate: { type: Date },
    modeTermsOfPayment: { type: String, trim: true },
    referenceNoDate: { type: String, trim: true },
    otherReferences: { type: String, trim: true },
    buyersOrderNo: { type: String, trim: true },
    buyersOrderDate: { type: Date },
    dispatchDocNo: { type: String, trim: true },
    dispatchedThrough: { type: String, trim: true },
    destination: { type: String, trim: true },
    billOfLadingNo: { type: String, trim: true },
    motorVehicleNo: { type: String, trim: true },
    termsOfDelivery: { type: String, trim: true },

    bankDetails: { type: String, trim: true },
    declaration: { type: String, trim: true },

    items: { type: [itemSchema], required: true, validate: (v) => Array.isArray(v) && v.length > 0 },

    taxType: { type: String, enum: ["IGST", "CGST_SGST", "NONE"], default: "IGST" },
    taxRate: { type: Number, default: 18, min: 0, max: 100 },

    subTotal: { type: Number, required: true, min: 0 },
    taxAmount: { type: Number, required: true, min: 0, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    amountInWords: { type: String, required: true },
    taxAmountInWords: { type: String, default: "" },

    // "open" = payment still awaited; "closed" = settled.
    status: { type: String, enum: ["open", "closed"], default: "open" },
    // Archived copy of the generated PDF (Cloudinary, buyer's folder).
    pdfUrl: { type: String, trim: true },
    // Admin sign-off gate — an invoice can only be downloaded once approved.
    approvalStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    closedAt: { type: Date, default: null },
    createdByUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export default mongoose.model("TaxInvoiceGen", taxInvoiceGenSchema);