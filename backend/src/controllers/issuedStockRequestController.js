import asyncHandler from "express-async-handler";
import mongoose from "mongoose";
import Part from "../models/Part.js";
import User from "../models/User.js";
import ApprovalRequest from "../models/ApprovalRequest.js";
import { notifyApprovers } from "../utils/notify.js";
import { STOCK_REQUEST_TYPES, outstandingOf, pendingQtyForIssue, r3 } from "../utils/issuedStockRequests.js";

/*
  POST /api/parts/my-issued-stock/requests
  Body: { partId, issueId, type: "return" | "transfer", quantity, toUserId?, remarks? }

  A signed-in user asks to hand back (return) or give to someone else
  (transfer) stock that was issued to THEM. Nothing moves here — the request
  goes to the admins' Approvals queue and the stock only moves when an admin
  approves it (see utils/issuedStockRequests.js#applyStockRequest).
*/
export const createIssuedStockRequest = asyncHandler(async (req, res) => {
  const { partId, issueId, type, quantity, toUserId, remarks } = req.body || {};

  if (!["return", "transfer"].includes(type)) {
    res.status(400);
    throw new Error("Choose whether you are returning the stock or giving it to someone else");
  }
  if (!mongoose.isValidObjectId(partId) || !mongoose.isValidObjectId(issueId)) {
    res.status(400);
    throw new Error("A valid part and issue are required");
  }

  const part = await Part.findById(partId);
  const issue = part?.rndIssues.id(issueId);
  if (!part || !issue) {
    res.status(404);
    throw new Error("That issued stock was not found");
  }
  // Only the person it was issued to may raise a request for it.
  if (!issue.person || String(issue.person) !== String(req.user._id)) {
    res.status(403);
    throw new Error("This stock is not issued to you");
  }

  const qty = r3(Number(quantity));
  if (!qty || Number.isNaN(qty) || qty <= 0) {
    res.status(400);
    throw new Error("Quantity must be a positive number");
  }
  const outstanding = outstandingOf(issue);
  const pending = await pendingQtyForIssue(issue._id);
  const available = r3(outstanding - pending);
  if (qty > available) {
    res.status(400);
    throw new Error(
      available <= 0
        ? "All the stock you hold from this issue is already waiting for approval"
        : `You can request at most ${available} unit(s) from this issue${
            pending > 0 ? ` (${pending} already waiting for approval)` : ""
          }`
    );
  }

  let to = null;
  if (type === "transfer") {
    if (!mongoose.isValidObjectId(toUserId)) {
      res.status(400);
      throw new Error("Select the person you want to give this stock to");
    }
    if (String(toUserId) === String(req.user._id)) {
      res.status(400);
      throw new Error("You cannot give stock to yourself");
    }
    to = await User.findById(toUserId).select("name isActive");
    if (!to || !to.isActive) {
      res.status(400);
      throw new Error("Selected person is not a valid, active user");
    }
    if (qty < 1) {
      res.status(400);
      throw new Error("Only whole units (1 or more) can be given to someone else");
    }
  }

  const unit = part.unit ? ` ${part.unit}` : "";
  const entityType = type === "return" ? "stockreturn" : "stocktransfer";
  const title =
    type === "return"
      ? `Return ${qty}${unit} of ${part.ttUniquePartNumber} to main stock`
      : `Give ${qty}${unit} of ${part.ttUniquePartNumber} to ${to.name}`;

  const doc = await ApprovalRequest.create({
    entityType,
    entityId: issue._id,
    entityModel: "Part",
    title,
    summary:
      type === "return"
        ? `${req.user.name} returns ${qty}${unit} — ${part.itemDescription}`
        : `${req.user.name} → ${to.name}: ${qty}${unit} — ${part.itemDescription}`,
    payload: {
      type,
      partId: String(part._id),
      issueId: String(issue._id),
      quantity: qty,
      ttUniquePartNumber: part.ttUniquePartNumber,
      itemDescription: part.itemDescription,
      unit: part.unit || "",
      fromUserId: String(req.user._id),
      fromUserName: req.user.name,
      toUserId: to ? String(to._id) : null,
      toUserName: to ? to.name : "",
      destination: type === "return" ? "main_stock" : "rnd_holding",
      destinationLabel: type === "return" ? "Main stock" : `${to.name}'s issued (R&D) stock`,
    },
    requestRemarks: remarks ? String(remarks).trim() : "",
    requestedBy: req.user._id,
  });

  try {
    await notifyApprovers({
      permission: "part.approve",
      actorId: req.user._id,
      title: type === "return" ? "Stock return awaiting approval" : "Stock transfer awaiting approval",
      message: `${req.user.name} sent "${title}" for your approval.`,
      link: "/approvals",
      entityType: "part",
      entityId: part._id,
      approvalRequest: doc._id,
    });
  } catch (e) {
    console.error("issued stock request notification failed:", e.message);
  }

  res.status(201).json(doc);
});

/*
  GET /api/parts/my-issued-stock/requests
  The signed-in user's own return / transfer requests (newest first), with
  their status, so My issued stock can show what is still waiting.
*/
export const listMyIssuedStockRequests = asyncHandler(async (req, res) => {
  const rows = await ApprovalRequest.find({
    entityType: { $in: STOCK_REQUEST_TYPES },
    requestedBy: req.user._id,
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(200)
    .populate("reviewedBy", "name")
    .lean();
  res.json({ items: rows });
});

/*
  GET /api/parts/my-issued-stock/recipients
  Active users the signed-in user can give stock to (everyone but themselves).
  /api/users is admin-only, so the dropdown gets its own minimal list.
*/
export const listTransferRecipients = asyncHandler(async (req, res) => {
  const users = await User.find({ isActive: true, _id: { $ne: req.user._id } })
    .select("name role")
    .sort({ name: 1 })
    .lean();
  res.json({ users: users.map((u) => ({ _id: u._id, name: u.name, role: u.role })) });
});

/*
  POST /api/parts/my-issued-stock/consume
  Body: { partId, issueId, quantity, remarks }

  The holder marks some (or all) of the stock issued to them as CONSUMED —
  used up in the work. The quantity leaves R&D stock for good (it does not go
  back to main stock) and is logged on the issue line with the remarks, which
  are mandatory. It then shows in the part's stock history as "R&D consumed".
  Units already waiting in a pending return / transfer request cannot be
  consumed until that request is decided.
*/
export const consumeIssuedStock = asyncHandler(async (req, res) => {
  const { partId, issueId, quantity, remarks } = req.body || {};

  if (!mongoose.isValidObjectId(partId) || !mongoose.isValidObjectId(issueId)) {
    res.status(400);
    throw new Error("A valid part and issue are required");
  }
  const note = String(remarks || "").trim();
  if (note.length < 3) {
    res.status(400);
    throw new Error("Remarks are required — say what the stock was consumed in");
  }

  const part = await Part.findById(partId);
  const issue = part?.rndIssues.id(issueId);
  if (!part || !issue) {
    res.status(404);
    throw new Error("That issued stock was not found");
  }
  if (!issue.person || String(issue.person) !== String(req.user._id)) {
    res.status(403);
    throw new Error("This stock is not issued to you");
  }

  const qty = r3(Number(quantity));
  if (!qty || Number.isNaN(qty) || qty <= 0) {
    res.status(400);
    throw new Error("Quantity must be a positive number");
  }
  const outstanding = outstandingOf(issue);
  const pending = await pendingQtyForIssue(issue._id);
  const available = r3(outstanding - pending);
  if (qty > available) {
    res.status(400);
    throw new Error(
      available <= 0
        ? "Nothing is available to consume from this issue (the rest is waiting for approval)"
        : `You can consume at most ${available} unit(s) from this issue${
            pending > 0 ? ` (${pending} waiting for approval)` : ""
          }`
    );
  }
  if (qty > (Number(part.rndStock) || 0)) {
    res.status(400);
    throw new Error(
      `R&D stock for this part is only ${part.rndStock} — cannot consume ${qty}. Please check the part's stock figures.`
    );
  }

  part.rndStock = r3(part.rndStock - qty);
  issue.consumedQuantity = r3((Number(issue.consumedQuantity) || 0) + qty);
  issue.consumptions.push({
    quantity: qty,
    consumedBy: req.user.name || req.user.username || "",
    remarks: note,
  });
  await part.save();

  res.status(201).json({ ok: true, outstandingQuantity: outstandingOf(issue) });
});