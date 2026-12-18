/**
 * One-off clean-up: remove files that are still on Cloudinary but that no
 * record in the database points at any more (left behind by things that were
 * deleted before deletes started removing their files).
 *
 *   node scripts/cleanupCloudinaryOrphans.js                      # dry run — only reports
 *   node scripts/cleanupCloudinaryOrphans.js --apply              # deletes (asks you to confirm)
 *   node scripts/cleanupCloudinaryOrphans.js --min-age-days=30    # ignore files newer than 30 days
 *
 * Run from the backend folder, with the same .env the server uses.
 *
 * How it decides a file is a leftover:
 *   1. Lists every file under the CLOUDINARY_FOLDER (default "inventory-platform").
 *   2. Reads EVERY collection in the database and collects every Cloudinary link
 *      found anywhere in it (not just a fixed list of fields), except the
 *      activity log and notifications — those only remember links, they never
 *      own a file.
 *   3. A file nothing points at is a leftover. A part's approval request that
 *      points at a part which no longer exists does not count as pointing at it.
 *
 * Safety:
 *   - Dry run unless --apply is given, and --apply still asks you to type DELETE.
 *   - Files newer than --min-age-days (default 7) are never touched.
 *   - Refuses to delete if the database holds no Cloudinary links at all
 *     (that means this is almost certainly the wrong database).
 *   - Deleting is permanent. Cloudinary has no recycle bin for this.
 *   - If another environment (e.g. a test server with its own database) uploads
 *     into the SAME Cloudinary folder, its files look like leftovers from here.
 *     Only run --apply when this database is the only one using that folder.
 */
import "dotenv/config";
import fs from "fs";
import mongoose from "mongoose";
import readline from "node:readline/promises";
import cloudinary from "../src/config/cloudinary.js";
import { parseCloudinaryUrl } from "../src/utils/cloudinaryCleanup.js";

const APPLY = process.argv.includes("--apply");
const ageArg = process.argv.find((a) => a.startsWith("--min-age-days="));
const MIN_AGE_DAYS = ageArg ? Number(ageArg.split("=")[1]) : 7;
if (!Number.isFinite(MIN_AGE_DAYS) || MIN_AGE_DAYS < 0) {
  console.error("--min-age-days must be a number of 0 or more");
  process.exit(1);
}

const ROOT_FOLDER = process.env.CLOUDINARY_FOLDER || "inventory-platform";
const RESOURCE_TYPES = ["image", "raw"]; // images + PDFs are "image", Word/Excel are "raw"
// Collections that only remember links; they never own a file.
const IGNORED_COLLECTIONS = new Set(["activitylogs", "notifications"]);
const URL_PATTERN = /https:\/\/res\.cloudinary\.com\/[^\s"'\\<>)]+/g;

const keyOf = (resourceType, publicId) => `${resourceType}:${publicId}`;
const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} KB`);

const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGO_URI is not set");
  process.exit(1);
}
const cloudName = cloudinary.config().cloud_name;
if (!cloudName) {
  console.error("Cloudinary is not configured (CLOUDINARY_CLOUD_NAME / CLOUDINARY_URL).");
  process.exit(1);
}

await mongoose.connect(uri);
const db = mongoose.connection.db;
console.log(`Cloudinary account : ${cloudName}`);
console.log(`Cloudinary folder  : ${ROOT_FOLDER}/`);
console.log(`Database           : ${mongoose.connection.host}/${mongoose.connection.name}`);
console.log(`Mode               : ${APPLY ? "APPLY (will delete)" : "dry run (nothing is deleted)"}`);
console.log(`Ignoring files newer than ${MIN_AGE_DAYS} day(s)\n`);

/* ---------------------------- 1. what the database uses ---------------------------- */
const referenced = new Set(); // "image:inventory-platform/…"
// Approval requests whose part was deleted: their links don't keep a file alive.
const releasedRequests = []; // { _id, photoUrl, datasheetUrl }

const partIds = new Set((await db.collection("parts").find({}, { projection: { _id: 1 } }).toArray()).map((p) => String(p._id)));

const collections = (await db.listCollections().toArray())
  .map((c) => c.name)
  .filter((n) => !n.startsWith("system.") && !IGNORED_COLLECTIONS.has(n));

for (const name of collections) {
  const cursor = db.collection(name).find({}).batchSize(500);
  for await (const doc of cursor) {
    if (name === "partapprovalrequests" && doc.createdPart && !partIds.has(String(doc.createdPart))) {
      releasedRequests.push({
        _id: doc._id,
        photoUrl: doc.newPart?.photoUrl || "",
        datasheetUrl: doc.newPart?.datasheetUrl || "",
      });
      continue;
    }
    const found = JSON.stringify(doc).match(URL_PATTERN);
    if (!found) continue;
    for (const url of found) {
      const parsed = parseCloudinaryUrl(url);
      if (parsed) referenced.add(keyOf(parsed.resourceType, parsed.publicId));
    }
  }
}
console.log(`Database: scanned ${collections.length} collections, ${referenced.size} file(s) still in use.`);

/* ---------------------------- 2. what Cloudinary holds ---------------------------- */
const onCloudinary = [];
for (const resourceType of RESOURCE_TYPES) {
  let cursor;
  do {
    const page = await cloudinary.api.resources({
      type: "upload",
      resource_type: resourceType,
      prefix: `${ROOT_FOLDER}/`,
      max_results: 500,
      next_cursor: cursor,
    });
    for (const r of page.resources || []) {
      onCloudinary.push({
        resourceType,
        publicId: r.public_id,
        bytes: r.bytes || 0,
        createdAt: r.created_at,
        url: r.secure_url,
      });
    }
    cursor = page.next_cursor;
  } while (cursor);
}
console.log(`Cloudinary: ${onCloudinary.length} file(s) under ${ROOT_FOLDER}/.\n`);

if (onCloudinary.length > 0 && referenced.size === 0) {
  console.error(
    "The database holds no Cloudinary links at all, but Cloudinary has files. This looks like the wrong database — stopping without doing anything."
  );
  await mongoose.disconnect();
  process.exit(1);
}

/* ---------------------------- 3. the leftovers ---------------------------- */
const cutoff = Date.now() - MIN_AGE_DAYS * 24 * 60 * 60 * 1000;
const orphans = [];
let tooNew = 0;
for (const f of onCloudinary) {
  if (referenced.has(keyOf(f.resourceType, f.publicId))) continue;
  if (new Date(f.createdAt).getTime() > cutoff) {
    tooNew += 1;
    continue;
  }
  orphans.push(f);
}

const byFolder = new Map();
for (const f of orphans) {
  const folder = f.publicId.split("/").slice(0, -1).join("/") || "(root)";
  const row = byFolder.get(folder) || { count: 0, bytes: 0 };
  row.count += 1;
  row.bytes += f.bytes;
  byFolder.set(folder, row);
}
for (const [folder, row] of [...byFolder.entries()].sort()) {
  console.log(`  ${String(row.count).padStart(5)} file(s)  ${fmtBytes(row.bytes).padStart(10)}  ${folder}`);
}
const totalBytes = orphans.reduce((n, f) => n + f.bytes, 0);
console.log(`\nLeftover files: ${orphans.length} (${fmtBytes(totalBytes)})${tooNew ? ` — plus ${tooNew} unused but newer than ${MIN_AGE_DAYS} day(s), left alone` : ""}`);
if (releasedRequests.length) {
  console.log(`Approval requests pointing at deleted parts: ${releasedRequests.length} (their file links are cleared when files are deleted)`);
}

const reportPath = `cloudinary-orphans-${new Date().toISOString().slice(0, 10)}.csv`;
const csv = ["resource_type,public_id,bytes,created_at,url", ...orphans.map((f) => [f.resourceType, f.publicId, f.bytes, f.createdAt, f.url].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))];
fs.writeFileSync(reportPath, csv.join("\n"));
console.log(`Full list written to ${reportPath}`);

if (!APPLY || orphans.length === 0) {
  if (!APPLY && orphans.length) console.log("\nDry run — nothing deleted. Check the list, then run again with --apply.");
  await mongoose.disconnect();
  process.exit(0);
}

/* ---------------------------- 4. delete ---------------------------- */
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const answer = await rl.question(`\nPermanently delete ${orphans.length} file(s) from Cloudinary account "${cloudName}"? Type DELETE to confirm: `);
rl.close();
if (answer.trim() !== "DELETE") {
  console.log("Cancelled — nothing deleted.");
  await mongoose.disconnect();
  process.exit(0);
}

const deletedKeys = new Set();
let failed = 0;
for (const resourceType of RESOURCE_TYPES) {
  const ids = orphans.filter((f) => f.resourceType === resourceType).map((f) => f.publicId);
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    try {
      const res = await cloudinary.api.delete_resources(batch, { resource_type: resourceType, type: "upload", invalidate: true });
      for (const id of batch) {
        const state = res.deleted?.[id];
        if (state === "deleted" || state === "not_found") deletedKeys.add(keyOf(resourceType, id));
        else failed += 1;
      }
    } catch (err) {
      failed += batch.length;
      console.error(`Batch failed (${resourceType}): ${err.message || err}`);
    }
    console.log(`  ${resourceType}: ${Math.min(i + 100, ids.length)}/${ids.length}`);
  }
}

// Clear approval-request links to files that are now gone.
let cleared = 0;
const wasDeleted = (url) => {
  const p = parseCloudinaryUrl(url);
  return p && deletedKeys.has(keyOf(p.resourceType, p.publicId));
};
for (const r of releasedRequests) {
  const set = {};
  if (r.photoUrl && wasDeleted(r.photoUrl)) set["newPart.photoUrl"] = "";
  if (r.datasheetUrl && wasDeleted(r.datasheetUrl)) set["newPart.datasheetUrl"] = "";
  if (Object.keys(set).length) {
    await db.collection("partapprovalrequests").updateOne({ _id: r._id }, { $set: set });
    cleared += 1;
  }
}

console.log(`\nDone. Deleted ${deletedKeys.size} file(s)${failed ? `, ${failed} failed (run again to retry)` : ""}; cleared links on ${cleared} approval request(s).`);
await mongoose.disconnect();