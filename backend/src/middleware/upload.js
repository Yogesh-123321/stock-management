import multer from "multer";
import path from "path";

/**
 * Files are no longer written to the local `uploads/` folder — they are kept
 * in memory just long enough to be streamed up to Cloudinary by
 * `uploadFileToCloudinary()` inside the controllers.
 */
const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const allowed = [".pdf", ".doc", ".docx", ".jpg", ".jpeg", ".png", ".xlsx", ".xls"];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowed.includes(ext)) cb(null, true);
  else cb(new Error("Unsupported file type: " + ext));
};

const makeUploader = () =>
  multer({ storage, fileFilter, limits: { fileSize: 15 * 1024 * 1024 } });

export const uploadVendorDoc = makeUploader();

// Buyer registration documents (GST / PAN / bank record / MSME / other)
export const uploadBuyerDoc = makeUploader();

export const uploadPODoc = makeUploader();

// Challans uploaded when samples are issued to a buyer, and the optional
// return documents uploaded when they come back. Streamed to Cloudinary under
// the buyer's folder (sample-challans / sample-returns) by sampleController.js.
export const uploadSampleDoc = makeUploader();

// Bills uploaded to the payment approval flow (Payments page). The file is
// streamed to Cloudinary under misc/payment-bills by paymentBillController.js.
export const uploadPaymentBillDoc = makeUploader();

export const uploadTaxInvoiceDoc = makeUploader();

// Challan received from a vendor, uploaded as the last step of "Receive material"
// (alternative to the tax invoice). Streamed to Cloudinary by inwardChallanController.js.
export const uploadInwardChallanDoc = makeUploader();

// Part photo (JPEG) + datasheet (PDF) — used both when raising a new-part
// / alternate-part approval request and when editing an existing part
// from the parts master (see partApprovalRoutes.js and partRoutes.js).
export const uploadPartDoc = makeUploader();

// Vendor "inward stock" workbooks (e.g. the KKTRON sheet) used by the
// Stock Entry -> "Import from vendor sheet" utility. Kept in memory only
// long enough to be parsed — never written to disk or Cloudinary.
export const uploadStockSheet = makeUploader();

// Kit / BOM workbooks (e.g. the iMoniCAM BOM template) used by the
// Kits -> "Import from Excel" utility. Kept in memory only long enough to
// be parsed — never written to disk or Cloudinary.
export const uploadKitSheet = makeUploader();

// Whatever document a screen wants AI to read and suggest field values
// from (POST /api/ai/extract-document). Kept in memory only long enough to
// be sent to the AI provider — never written to disk or Cloudinary itself
// (a screen that also needs the file stored uploads it separately through
// its own existing endpoint, same as today).
export const uploadForAiExtract = makeUploader();

// IQC template's optional reference image/PDF (e.g. an approved-sample
// photo or drawing), attached when the template is created/edited and
// shown alongside the checklist at IQC approval/rejection time for a
// side-by-side visual comparison. See iqcTemplateController.js.
export const uploadIqcTemplateDoc = makeUploader();