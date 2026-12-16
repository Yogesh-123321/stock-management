import express from "express";
import { listInvoices, pendingCount, markPaid, updatePayment, deletePayment } from "../controllers/salesBillingController.js";
import { protect, requirePermission } from "../middleware/auth.js";

const router = express.Router();

router.use(protect);

// Same right as the existing Payments page (payment.pay): whoever works the
// vendor bills can also track what buyers owe.
router.use(requirePermission("payment.pay"));
router.get("/", listInvoices);
router.get("/pending-count", pendingCount);
router.patch("/:id/pay", markPaid);
router.patch("/:id/payment", updatePayment);
router.delete("/:id/payment", deletePayment);

export default router;