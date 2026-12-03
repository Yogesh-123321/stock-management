// backend/src/models/InwardChallan.js
import mongoose from "mongoose";

/*
  A delivery challan RECEIVED from a vendor.

  It is the alternative to a tax invoice at the last step of the "Receive
  material" wizard: when the vendor sends the goods against a challan instead
  of a tax invoice, the stock entered for the delivery is booked against this
  challan. Uploading it moves that stock into IQC, exactly like a tax invoice
  does — but it is stored here (Documents -> Challans) and never shows up in
  Billing / Payments, because a challan carries no bill.

  (Not to be confused with DeliveryChallan.js, which is a challan TISPL itself
  generates for goods it sends out.)
*/
const inwardChallanSchema = new mongoose.Schema(
  {
    vendor: { type: mongoose.Schema.Types.ObjectId, ref: "Vendor", required: true },
    // Optional: the PO/PI that anchors the delivery, when there is one.
    purchaseOrder: { type: mongoose.Schema.Types.ObjectId, ref: "PurchaseOrder", default: null },
    // The "Receive material" delivery this challan closed.
    receivingSession: { type: mongoose.Schema.Types.ObjectId, ref: "ReceivingSession", default: null },

    challanNumber: { type: String, required: true, trim: true },
    challanDate: { type: Date },
    // Total quantity printed on the challan (used for the PO/PI reconciliation).
    quantity: { type: Number, min: 0, default: null },

    documentUrl: { type: String, required: true },
    originalFileName: { type: String },
    notes: { type: String, trim: true },
    enteredBy: { type: String, trim: true, default: "" },
  },
  { timestamps: true }
);

inwardChallanSchema.index({ vendor: 1, challanNumber: 1 });

export default mongoose.model("InwardChallan", inwardChallanSchema);