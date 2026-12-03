// backend/src/routes/inwardChallanRoutes.js
import express from "express";
import {
  getInwardChallans,
  getInwardChallanById,
  uploadInwardChallan,
  getInwardChallanStockEntries,
  checkInwardChallanDuplicate,
  deleteInwardChallan,
} from "../controllers/inwardChallanController.js";
import { uploadInwardChallanDoc } from "../middleware/upload.js";
import { protect, requirePermission } from "../middleware/auth.js";

const router = express.Router();

router.use(protect);

router
  .route("/")
  .get(getInwardChallans)
  .post(uploadInwardChallanDoc.single("document"), uploadInwardChallan);

// Must come before "/:id" so "check-duplicate" isn't swallowed as an :id.
router.get("/check-duplicate", checkInwardChallanDuplicate);

router.get("/:id/stock-entries", getInwardChallanStockEntries);
router.get("/:id", getInwardChallanById);

// Deleting a challan also deletes the stock booked against it — ADMIN ONLY.
router.delete("/:id", requirePermission("part.approve"), deleteInwardChallan);

export default router;