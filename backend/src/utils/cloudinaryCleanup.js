import cloudinary from "../config/cloudinary.js";
import Vendor from "../models/Vendor.js";
import Buyer from "../models/Buyer.js";
import InwardChallan from "../models/InwardChallan.js";
import TaxInvoice from "../models/TaxInvoice.js";
import IqcTemplate from "../models/IqcTemplate.js";
import Part from "../models/Part.js";
import PartApprovalRequest from "../models/PartApprovalRequest.js";
import PaymentBill from "../models/PaymentBill.js";
import ProformaInvoiceGen from "../models/ProformaInvoiceGen.js";
import PurchaseOrderGen from "../models/PurchaseOrderGen.js";
import TaxInvoiceGen from "../models/TaxInvoiceGen.js";
import PurchaseOrder from "../models/PurchaseOrder.js";
import SampleIssue from "../models/SampleIssue.js";

/*
  Removes files from Cloudinary when the record that owned them is deleted.

  Records only keep the final https URL of an upload (never Cloudinary's
  public_id), so the public_id and resource type are worked out from the URL —
  see parseCloudinaryUrl.

  Rules this follows:
    - Always call it AFTER the database record has been deleted, so the record
      being deleted no longer counts as a reference to its own file.
    - A file that some other record still points at is NEVER removed (the same
      URL can legitimately be copied onto more than one record).
    - It never throws. A Cloudinary hiccup is logged and the delete the person
      asked for still goes through — an orphaned file is better than a record
      that can't be deleted.
*/

// Every place in the database that can hold a Cloudinary URL.
const FILE_FIELDS = [
  [Vendor, ["registrationDocumentUrl", "gstDocumentUrl", "panDocumentUrl", "bankRecordDocumentUrl", "msmeDocumentUrl"]],
  [Buyer, ["registrationDocumentUrl", "gstDocumentUrl", "panDocumentUrl", "bankRecordDocumentUrl", "msmeDocumentUrl"]],
  [InwardChallan, ["documentUrl"]],
  [TaxInvoice, ["documentUrl"]],
  [IqcTemplate, ["referenceFileUrl"]],
  [Part, ["photoUrl", "datasheetUrl", "documentHistory.url", "documentHistory.previousUrl"]],
  [PartApprovalRequest, ["newPart.photoUrl", "newPart.datasheetUrl"]],
  [PaymentBill, ["documentUrl"]],
  [PurchaseOrder, ["documentUrl"]],
  [ProformaInvoiceGen, ["pdfUrl"]],
  [PurchaseOrderGen, ["pdfUrl"]],
  [TaxInvoiceGen, ["pdfUrl"]],
  [SampleIssue, ["challans.url", "returns.documents.url"]],
];

/*
  https://res.cloudinary.com/<cloud>/<image|raw>/upload/[v123/]<public_id>[.ext]
    - images and PDFs (uploaded as "image"): the URL adds an extension that is
      NOT part of the public_id, so it is stripped.
    - raw files (Word, Excel…): the extension IS part of the public_id.
  Returns { publicId, resourceType }, or null for anything that is not one of
  this app's own Cloudinary uploads.
*/
export const parseCloudinaryUrl = (url) => {
  if (typeof url !== "string" || !url.trim()) return null;
  let u;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  if (u.hostname !== "res.cloudinary.com") return null;

  const [cloud, resourceType, deliveryType, ...rest] = u.pathname.split("/").filter(Boolean);
  if (!cloud || !["image", "raw", "video"].includes(resourceType) || deliveryType !== "upload") return null;

  // Only ever delete from our own Cloudinary account.
  const ownCloud = cloudinary.config().cloud_name;
  if (ownCloud && cloud !== ownCloud) return null;

  // Skip the version segment (v1712345678) if present.
  const idSegments = /^v\d+$/.test(rest[0] || "") ? rest.slice(1) : rest;
  if (idSegments.length === 0) return null;

  let publicId;
  try {
    publicId = idSegments.map((s) => decodeURIComponent(s)).join("/");
  } catch {
    return null;
  }
  if (resourceType !== "raw") publicId = publicId.replace(/\.[^./]+$/, "");
  return publicId ? { publicId, resourceType } : null;
};

// Which of these URLs is some record still using?
const stillInUse = async (urls) => {
  const used = new Set();
  await Promise.all(
    FILE_FIELDS.flatMap(([Model, paths]) =>
      paths.map(async (path) => {
        const found = await Model.distinct(path, { [path]: { $in: urls } });
        for (const v of found) used.add(v);
      })
    )
  );
  return used;
};

/*
  Deletes the given file URLs from Cloudinary (a single URL, an array, with
  blanks / duplicates / non-Cloudinary links ignored). Returns
  { deleted, kept, failed } counts; never throws.
*/
export async function deleteCloudinaryFiles(input) {
  const summary = { deleted: 0, kept: 0, failed: 0 };
  try {
    const urls = [...new Set((Array.isArray(input) ? input : [input]).filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim()))];
    const targets = urls.filter((u) => parseCloudinaryUrl(u));
    if (targets.length === 0) return summary;

    // If we can't tell whether a file is still needed, leave it alone.
    let inUse;
    try {
      inUse = await stillInUse(targets);
    } catch (err) {
      console.error("[cloudinary-cleanup] could not check references, nothing deleted:", err.message);
      summary.failed = targets.length;
      return summary;
    }

    for (const url of targets) {
      if (inUse.has(url)) {
        summary.kept += 1;
        continue;
      }
      const { publicId, resourceType } = parseCloudinaryUrl(url);
      try {
        const result = await cloudinary.uploader.destroy(publicId, {
          resource_type: resourceType,
          type: "upload",
          invalidate: true,
        });
        // "ok" = removed, "not found" = already gone — either way it's gone now.
        if (result?.result === "ok" || result?.result === "not found") summary.deleted += 1;
        else {
          summary.failed += 1;
          console.error(`[cloudinary-cleanup] unexpected response for ${publicId}:`, result);
        }
      } catch (err) {
        summary.failed += 1;
        console.error(`[cloudinary-cleanup] could not delete ${publicId}:`, err.message || err);
      }
    }
  } catch (err) {
    console.error("[cloudinary-cleanup] unexpected error:", err.message || err);
  }
  return summary;
}

/*
  Every file a part owns: its current photo and datasheet, plus every file
  kept in its document history (replaced / removed ones are still on
  Cloudinary). Call BEFORE the part is deleted, then pass the result to
  deletePartFiles AFTER it is gone.
*/
export const partFileUrls = (part) =>
  [
    part?.photoUrl,
    part?.datasheetUrl,
    ...(part?.documentHistory || []).flatMap((h) => [h.url, h.previousUrl]),
  ].filter(Boolean);

/*
  Cleans up after a deleted part. The approval request that created the part
  points at the same photo / datasheet, so those links are cleared (they would
  only be dead links once the files are gone) before the files are removed.
*/
export async function deletePartFiles(partId, urls) {
  if (!urls || urls.length === 0) return;
  try {
    await PartApprovalRequest.updateMany(
      { createdPart: partId, "newPart.photoUrl": { $in: urls } },
      { $set: { "newPart.photoUrl": "" } }
    );
    await PartApprovalRequest.updateMany(
      { createdPart: partId, "newPart.datasheetUrl": { $in: urls } },
      { $set: { "newPart.datasheetUrl": "" } }
    );
  } catch (err) {
    console.error("[cloudinary-cleanup] could not clear approval-request links:", err.message);
  }
  await deleteCloudinaryFiles(urls);
}