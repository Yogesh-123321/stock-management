import mongoose from "mongoose";

/*
  One entry per time a part's photo or datasheet was added, replaced, or
  removed — a lightweight audit trail separate from the stock ledger
  (StockEntry / KitIssue). Appended by updatePart (partAdminController.js)
  whenever photoUrl/datasheetUrl actually change value; read back by
  GET /api/parts/:id/document-history (partController.js).
*/
/*
  One entry per tax invoice that was deleted while this part had stock booked
  against it. The stock lines themselves are removed with the invoice, so
  this is the only trace left — shown in the part's "Stock movements" history
  (see getPartHistory in partController.js) so the removal is never silent.
*/
const invoiceDeletionSchema = new mongoose.Schema(
  {
    invoiceNumber: { type: String, trim: true, default: "" },
    invoiceDate: { type: Date, default: null },
    vendorName: { type: String, trim: true, default: "" },
    quantity: { type: Number, default: 0 },
    unit: { type: String, trim: true, default: "" },
    price: { type: Number, default: null },
    batchCode: { type: String, trim: true, default: "" },
    // Where the line stood when it was removed (in_iqc_stock | accepted |
    // rejected). Only "accepted" lines had been credited to main stock, so
    // only those reduced quantityInStock on deletion.
    iqcStatus: { type: String, trim: true, default: "" },
    removedFromStock: { type: Boolean, default: false },
    deletedBy: { type: String, trim: true, default: "" },
    deletedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const documentHistoryEntrySchema = new mongoose.Schema(
  {
    field: { type: String, enum: ["photo", "datasheet"], required: true },
    action: { type: String, enum: ["added", "replaced", "removed"], required: true },
    // The file in place after this change (null if the action was "removed").
    url: { type: String, default: null },
    // The file that was in place before this change (null if "added").
    previousUrl: { type: String, default: null },
    changedBy: { type: String, trim: true, default: "" },
  },
  { timestamps: { createdAt: "date", updatedAt: false } }
);

/*
  One entry per time stock was issued out to R&D — appended by
  issueRndStock (partController.js) whenever an admin pulls quantity out
  of quantityInStock and into rndStock from the part-edit popup. Read back
  by the Parts master table (hover on the "R&D stock" column) and the part
  details popup to show who has what. `person` links back to the User the
  stock was issued to (picked from a dropdown of users, not free text) —
  `personName` is a snapshot of their name at issue time, so the ledger
  still reads correctly even if that user is later renamed or deactivated.
*/
// One entry per time (part of) an R&D issue is handed back. Returned units
// leave rndStock and go back into the main stock (quantityInStock).
const rndReturnEntrySchema = new mongoose.Schema(
  {
    quantity: { type: Number, required: true, min: 0 },
    returnedBy: { type: String, trim: true, default: "" }, // who marked it returned
    remarks: { type: String, trim: true, default: "" },
  },
  { timestamps: { createdAt: "date", updatedAt: false } }
);

// One entry per time (part of) an R&D issue is CONSUMED — used up in the
// work, so it leaves rndStock and does NOT go back to main stock. Remarks are
// mandatory (enforced in issuedStockRequestController.js#consumeIssuedStock).
const rndConsumeEntrySchema = new mongoose.Schema(
  {
    quantity: { type: Number, required: true, min: 0 },
    consumedBy: { type: String, trim: true, default: "" },
    remarks: { type: String, trim: true, required: true },
  },
  { timestamps: { createdAt: "date", updatedAt: false } }
);

const rndIssueEntrySchema = new mongoose.Schema(
  {
    person: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    personName: { type: String, trim: true, required: true },
    quantity: { type: Number, required: true, min: 1 },
    issuedBy: { type: String, trim: true, default: "" },
    remarks: { type: String, trim: true, default: "" },
    // Total handed back so far (sum of `returns`). Still held by the person
    // = quantity - returnedQuantity - consumedQuantity.
    returnedQuantity: { type: Number, default: 0, min: 0 },
    returns: { type: [rndReturnEntrySchema], default: [] },
    // Total used up so far (sum of `consumptions`). Still held by the person
    // = quantity - returnedQuantity - consumedQuantity.
    consumedQuantity: { type: Number, default: 0, min: 0 },
    consumptions: { type: [rndConsumeEntrySchema], default: [] },
  },
  { timestamps: { createdAt: "date", updatedAt: false } }
);

/*
  Mirrors the structure of the Master Part Database workbook:
  TT UNIQUE PART NUMBER = COMPANY CODE + CATEGORY + PART TYPE/BATCH NO.
  e.g. TT + AY + FAN => TTAYFAN
*/
const partSchema = new mongoose.Schema(
  {
    ttUniquePartNumber: { type: String, required: true, unique: true, trim: true, uppercase: true },
    typeOfPart: { type: String, trim: true }, // e.g. PCB, MECHANICAL
    manufacturerPartNumber: { type: String, trim: true },
    itemDescription: { type: String, required: true, trim: true },
    companyCode: { type: String, required: true, trim: true, uppercase: true }, // PART 1 - fixed (e.g. TT)
    category: { type: String, required: true, trim: true, uppercase: true }, // PART 2 - predefined list
    partTypeBatchNo: { type: String, required: true, trim: true, uppercase: true }, // PART 3 - predefined list
    // Historical field — the part number used to end in an auto-incrementing
    // serial (PART 4). It no longer does (see utils/generatePartNumber.js);
    // kept only so older rows imported before that change still show theirs.
    runningSerialNo: { type: String, trim: true, default: "" },

    hsnCode: { type: String, trim: true, default: "" },
    unit: { type: String, trim: true, default: "" },

    // Unit price / rate for this part — captured when the part is
    // registered (see PartApprovalRequest.newPart.price and
    // utils/stockBooking.js) and editable afterwards from the parts
    // master edit popup, same as hsnCode/unit above. Always a per-`unit`
    // rate (e.g. price per PCS / per KG / per MTR), not a total — a
    // line's total amount on a tax invoice is quantity * price. Matched
    // against the unitPrice AI-extracts from a vendor's tax invoice line
    // items using the same embeddings-based matching pipeline used for
    // description/quantity — see controllers/taxInvoiceController.js.
    price: { type: Number, min: 0, default: null },

    // Reference files kept alongside the part record — both optional,
    // uploaded to Cloudinary the same way vendor/buyer documents are (see
    // config/cloudinary.js). photoUrl is a JPEG image of the part;
    // datasheetUrl is its manufacturer/technical datasheet PDF.
    photoUrl: { type: String, trim: true, default: "" },
    datasheetUrl: { type: String, trim: true, default: "" },

    // Audit trail of every add/replace/remove of photoUrl or datasheetUrl —
    // see documentHistoryEntrySchema above. Populated by updatePart, read
    // by GET /api/parts/:id/document-history.
    documentHistory: { type: [documentHistoryEntrySchema], default: [] },

    // Stock lines removed because their tax invoice was deleted — see
    // invoiceDeletionSchema above. Read by GET /api/parts/:id/history.
    invoiceDeletions: { type: [invoiceDeletionSchema], default: [] },

    // Free-text notes about the part. Pre-filled from the "remarks for the
    // approver" the operator typed when raising the new-part / alternate-part
    // request (see PartApprovalRequest.requestRemarks and
    // utils/stockBooking.js), and editable afterwards from the parts master
    // edit popup (see controllers/partAdminController.js). Shown read-only
    // in the part details popup.
    remarks: { type: String, trim: true, default: "" },
    lastEditedBy: { type: String, trim: true, default: "" },
    lastEditedAt: { type: Date, default: null },

    // When true, only an admin / super admin may book stock IN for this part
    // (receiving, bulk import, kit-return inward lines, IQC add-line, manual
    // stock correction, editing / deleting its stock entries). Everyone else
    // is refused — see assertCanBookPart in utils/stockBooking.js. Toggled
    // from the Parts master edit popup (admin only).
    adminOnlyStockEntry: { type: Boolean, default: false },

    quantityInStock: { type: Number, default: 0, min: 0 },

    // Stock pulled out of quantityInStock and set aside for R&D use.
    // Issuing R&D stock subtracts from quantityInStock and adds here — see
    // issueRndStock (controllers/partController.js) — so the two always
    // account for all physical stock between them. rndIssues is the
    // running log of who each chunk of it was handed to.
    rndStock: { type: Number, default: 0, min: 0 },
    rndIssues: { type: [rndIssueEntrySchema], default: [] },

    // Stock currently OUT with buyers as samples. Issuing samples subtracts
    // from quantityInStock and adds here (see controllers/sampleController.js);
    // receiving them back reverses it. Because kits only ever draw on
    // quantityInStock, sample stock can never be issued in a kit. Who holds
    // what is read back from the SampleIssue ledger (utils/sampleHolders.js).
    sampleStock: { type: Number, default: 0, min: 0 },

    // Every vendor this part has ever been received from. Populated with
    // companyName and rendered as "VendorA / VendorB" wherever the part is
    // displayed. New vendors are appended (deduped) each time stock for this
    // part is received from a vendor not already on the list.
    vendors: [{ type: mongoose.Schema.Types.ObjectId, ref: "Vendor" }],

    // Alternate-part linkage: if this part is an accepted substitute for another
    isAlternatePart: { type: Boolean, default: false },
    alternateOf: { type: mongoose.Schema.Types.ObjectId, ref: "Part", default: null },
    alternateParts: [{ type: mongoose.Schema.Types.ObjectId, ref: "Part" }],
  },
  { timestamps: true }
);

partSchema.index({ itemDescription: "text", manufacturerPartNumber: "text" });

// Requires `vendors` to be populated with companyName first.
// e.g. part.populate("vendors", "companyName") -> part.vendorNamesJoined
partSchema.virtual("vendorNamesJoined").get(function () {
  if (!Array.isArray(this.vendors)) return "";
  return this.vendors
    .map((v) => (v && v.companyName ? v.companyName : null))
    .filter(Boolean)
    .join(" / ");
});
partSchema.set("toJSON", { virtuals: true });

export default mongoose.model("Part", partSchema);