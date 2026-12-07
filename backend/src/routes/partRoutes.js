import express from "express";
import {
  getParts,
  getPartsCount,
  lookupPart,
  suggestParts,
  getPartById,
  getPartHistory,
  getPartDocumentHistory,
  getPartKitUsage,
  createPart,
  adjustPartStock,
  issueRndStock,
  returnRndStock,
  getRndIssuesByUser,
  getMyIssuedStock,
  getDuplicateParts,
  getDuplicateCriteria,
  deletePart,
  exportPartsCsv,
  exportPartVendorLinksCsv,
  exportStockSummaryXlsx,
  exportIssuedStockXlsx,
  exportStockMovementXlsx,
  getIssuedStockReportOptions,
  getPartsCsvFields,
} from "../controllers/partController.js";
import { updatePart } from "../controllers/partAdminController.js";
import {
  createIssuedStockRequest,
  consumeIssuedStock,
  listMyIssuedStockRequests,
  listTransferRecipients,
} from "../controllers/issuedStockRequestController.js";
import { protect, requirePermission } from "../middleware/auth.js";
import { uploadPartDoc } from "../middleware/upload.js";

const router = express.Router();

// A part's photo and datasheet are both optional, re-uploaded to
// Cloudinary only when a new file is actually chosen (see updatePart).
const partDocFields = uploadPartDoc.fields([
  { name: "photo", maxCount: 1 },
  { name: "datasheet", maxCount: 1 },
]);

// Declared before "/:id" so it is never swallowed by the id route.
router.get("/duplicates", getDuplicateParts);
router.get("/duplicate-criteria", getDuplicateCriteria);
router.get("/count", getPartsCount);
// Any signed-in user: only what has been issued to THEM (scoped to req.user).
router.get("/my-issued-stock", protect, getMyIssuedStock);
// Return my issued stock / give it to someone else — raised by the holder,
// moves nothing until an admin approves it on the Approvals page. Declared
// before "/:id" routes like the rest of this block.
router.get("/my-issued-stock/requests", protect, listMyIssuedStockRequests);
router.get("/my-issued-stock/recipients", protect, listTransferRecipients);
router.post("/my-issued-stock/requests", protect, createIssuedStockRequest);
// Mark issued stock as (partly) consumed — remarks mandatory, shows in stock history.
router.post("/my-issued-stock/consume", protect, consumeIssuedStock);
// The all-users R&D ledger is the admin's view — it used to be open to every
// signed-in user, which exposed everyone's holdings. Admin only now.
router.get("/rnd-issues-by-user", protect, requirePermission("part.approve"), getRndIssuesByUser);

// CSV export for the "Download parts" button on the Parts master —
// ADMIN ONLY, same as editing/deleting parts. Declared before "/:id" so
// "export" is never swallowed as an id.
router.get(
  "/export/parts-csv-fields",
  protect,
  requirePermission("part.approve"),
  getPartsCsvFields
);
router.get(
  "/export/parts-csv",
  protect,
  requirePermission("part.approve"),
  exportPartsCsv
);
router.get(
  "/export/vendor-links-csv",
  protect,
  requirePermission("part.approve"),
  exportPartVendorLinksCsv
);

router.get(
  "/export/stock-summary-xlsx",
  protect,
  requirePermission("part.approve"),
  exportStockSummaryXlsx
);

router.get(
  "/export/issued-stock-options",
  protect,
  requirePermission("part.approve"),
  getIssuedStockReportOptions
);

router.get(
  "/export/stock-movement-xlsx",
  protect,
  requirePermission("part.approve"),
  exportStockMovementXlsx
);

router.get(
  "/export/issued-stock-xlsx",
  protect,
  requirePermission("part.approve"),
  exportIssuedStockXlsx
);

router.get("/", getParts);
router.get("/lookup", lookupPart);
router.get("/suggest", suggestParts);
router.get("/:id", getPartById);
router.get("/:id/history", getPartHistory);
router.get("/:id/document-history", getPartDocumentHistory);
router.get("/:id/kits", getPartKitUsage);
router.post("/", protect, createPart);
router.patch("/:id/stock", protect, adjustPartStock);

// Issuing R&D stock is done from the (admin-only) part-edit popup, so it
// carries the same part.approve permission as editing/deleting the part.
router.patch(
  "/:id/rnd-stock",
  protect,
  requirePermission("part.approve"),
  issueRndStock
);

// Marking R&D stock as returned puts it back into main stock — admin only,
// same as issuing it.
router.patch(
  "/:id/rnd-stock/:issueId/return",
  protect,
  requirePermission("part.approve"),
  returnRndStock
);

// Editing and deleting the parts master is ADMIN ONLY — part.approve is
// flagged adminOnly in permissions.js.
router.patch("/:id", protect, requirePermission("part.approve"), partDocFields, updatePart);
router.delete("/:id", protect, requirePermission("part.approve"), deletePart);

export default router;