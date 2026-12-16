// backend/src/routes/taxInvoiceGeneratorRoutes.js
import express from "express";
import {
  searchParties,
  searchParts,
  nextNumber,
  generateTaxInvoice,
  listTaxInvoices,
  getTaxInvoice,
  copyTaxInvoice,
  setTaxInvoiceStatus,
  downloadTaxInvoice,
} from "../controllers/taxInvoiceGeneratorController.js";
import { protect, requirePermission } from "../middleware/auth.js";

const router = express.Router();

router.use(protect, requirePermission("taxinvoice.create"));

router.get("/parties", searchParties);
router.get("/parts", searchParts);
router.get("/next-no", nextNumber);
router.get("/", listTaxInvoices);
router.post("/", generateTaxInvoice);

// Parameter sub-routes must be registered before the generic /:id route.
router.get("/:id/copy", copyTaxInvoice);
router.get("/:id/download", downloadTaxInvoice);
router.patch("/:id/status", setTaxInvoiceStatus);
router.get("/:id", getTaxInvoice);

export default router;