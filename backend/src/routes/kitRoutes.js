import express from "express";
import {
  getKitTemplates,
  getKitTemplateById,
  createKitTemplate,
  updateKitTemplate,
  deleteKitTemplate,
  parseKitImport,
  getIssuesForTemplate,
  getKitIssues,
  exportKitIssueById,
  getKitIssueById,
  issueKit,
  editKitIssue,
  getKitIssueChainTotals,
  setKitBatchPrices,
  deleteKitIssueLine,
  getKitIssueRevertable,
  revertKitIssueStock,
  saveKitDraft,
  updateKitDraft,
  getKitDrafts,
  getKitDraftById,
  deleteKitDraft,
  issueKitDraft,
  getNextKitIssueCode,
  getNextEditIssueCode,
} from "../controllers/kitController.js";
import { getReturnableKits, bookKitReturn } from "../controllers/kitReturnController.js";
import { protect, requirePermission } from "../middleware/auth.js";
import { uploadKitSheet } from "../middleware/upload.js";

const router = express.Router();

// Declared before "/:id" so they're never swallowed by the id route.
router.get("/issues", getKitIssues);
// Receive material, "against an issued kit": the kits issued to a vendor with
// how much of each part can still come back, and booking the returned /
// newly-produced parts as inward lines. Needs the same right as receiving.
router.get("/returnable", protect, requirePermission("receive.manage"), getReturnableKits);
router.post("/return-lines", protect, requirePermission("receive.manage"), bookKitReturn);
// Excel download of ONE issued kit (who it went to, who issued it, every
// material) — a per-kit slip, never a dump of all kits.
router.get("/issues/:id/export", protect, exportKitIssueById);
// Cumulative per-part totals across every earlier version of this kit's
// edit chain — see getKitIssueChainTotals. Declared before "/issues/:id"
// for the same reason as "/export" above.
router.get("/issues/:id/previous-quantities", getKitIssueChainTotals);
router.get("/issues/:id", getKitIssueById);
// Suggested (editable) code an edit of this entry / saved edit would get when
// issued: KIT_05-A, KIT_05-B ...
router.get("/issues/:issueId/next-edit-code", getNextEditIssueCode);
// Never touches the original entry — always creates a new KitIssue in
// that entry's edit series (see editKitIssue). Same permission as issuing
// a kit in the first place.
router.post(
  "/issues/:issueId/edit",
  protect,
  requirePermission("kit.issue", "kit.manage"),
  editKitIssue
);
// Revert stock from an issued kit: pick parts (or all) and put them back into main stock.
router.get("/issues/:issueId/revertable", protect, getKitIssueRevertable);
// Optional: fill in the rate of a batch this kit drew from that has no price,
// written onto that batch's stock entries (see setKitBatchPrices).
router.patch(
  "/issues/:issueId/batch-prices",
  protect,
  requirePermission("kit.issue", "kit.manage"),
  setKitBatchPrices
);
router.post(
  "/issues/:issueId/revert",
  protect,
  requirePermission("kit.issue", "kit.manage"),
  revertKitIssueStock
);
router.delete(
  "/issues/:issueId/lines/:lineId",
  protect,
  requirePermission("kit.issue", "kit.manage"),
  deleteKitIssueLine
);

// Saved (draft) kit issues — declared before "/:id" for the same reason
// as "/issues" above. Saving / updating / discarding a draft needs
// "kit.issue" OR "kit.save" (save-only users); actually issuing a draft
// still needs "kit.issue". Reading the list is open to anyone signed in,
// same as the issued-kits history.
router.get("/drafts", getKitDrafts);
router.get("/drafts/:draftId", getKitDraftById);
router.post("/:id/draft", protect, requirePermission("kit.issue", "kit.save"), saveKitDraft);
router.patch(
  "/drafts/:draftId",
  protect,
  requirePermission("kit.issue", "kit.save", "kit.manage"),
  updateKitDraft
);
router.delete(
  "/drafts/:draftId",
  protect,
  requirePermission("kit.issue", "kit.save", "kit.manage"),
  deleteKitDraft
);
router.post("/drafts/:draftId/issue", protect, requirePermission("kit.issue"), issueKitDraft);

// Reading templates / checking stock is open to anyone signed into the
// app, same as parts and stock entries — only creating/editing a template
// or issuing a kit needs a specific permission.
router.get("/", getKitTemplates);
router.get("/:id", getKitTemplateById);
router.get("/:id/issues", getIssuesForTemplate);
// Suggested (editable) code for a fresh issue of this template: its kit code.
router.get("/:id/next-code", getNextKitIssueCode);

router.post("/", protect, requirePermission("kit.manage"), createKitTemplate);
router.patch("/:id", protect, requirePermission("kit.manage"), updateKitTemplate);
router.delete("/:id", protect, requirePermission("kit.manage"), deleteKitTemplate);

// Import a kit / BOM workbook. Parsing is read-only; the admin reviews and
// edits the rows client-side, then submits them to POST "/" like any other
// new template — there is no separate "commit" endpoint to keep in sync.
router.post(
  "/import/parse",
  protect,
  requirePermission("kit.manage"),
  uploadKitSheet.single("file"),
  parseKitImport
);

router.post("/:id/issue", protect, requirePermission("kit.issue"), issueKit);

export default router;