// Save as backend/src/routes/backupRoutes.js
// Admin-only: lists every Cloudinary file so the laptop backup tool can download them.
// Cloudinary keys never leave the server.
import express from "express";
import cloudinary from "../config/cloudinary.js";
import { protect, requireAdmin } from "../middleware/auth.js";

const router = express.Router();
const ROOT = process.env.CLOUDINARY_FOLDER || "inventory-platform";

router.get("/cloudinary-manifest", protect, requireAdmin, async (req, res) => {
  try {
    const files = [];
    for (const type of ["image", "raw", "video"]) {
      let next_cursor;
      do {
        const r = await cloudinary.api.resources({
          resource_type: type, type: "upload", prefix: ROOT, max_results: 500, next_cursor,
        });
        for (const f of r.resources) {
          files.push({
            path: f.resource_type === "raw" || !f.format ? f.public_id : `${f.public_id}.${f.format}`,
            url: f.secure_url,
            bytes: f.bytes,
          });
        }
        next_cursor = r.next_cursor;
      } while (next_cursor);
    }
    res.json({ count: files.length, files });
  } catch (err) {
    res.status(500).json({ message: err.message || "Could not list files" });
  }
});

export default router;