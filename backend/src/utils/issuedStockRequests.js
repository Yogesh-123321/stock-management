import Part from "../models/Part.js";
import User from "../models/User.js";
import ApprovalRequest from "../models/ApprovalRequest.js";

/*
  Shared rules for "return my issued stock" / "give my issued stock to
  someone else" requests.

  A request is NEVER applied when it is raised. It is saved as an
  ApprovalRequest (entityType "stockreturn" | "stocktransfer", entityId = the
  R&D issue line on the part) and only moves stock when an admin approves it
  — see applyStockRequest(), called from approvalController.decide().

    stockreturn    -> units leave the person's R&D holding (Part.rndStock)
                      and go back into main stock (Part.quantityInStock)
    stocktransfer  -> units stay in R&D stock but move from this person's
                      issue line to a NEW issue line for the receiver
*/

export const STOCK_REQUEST_TYPES = ["stockreturn", "stocktransfer"];

export const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export class StockRequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Units of an issue line that are still with the person (not returned, given away or consumed). */
export const outstandingOf = (issue) =>
  r3(
    (Number(issue.quantity) || 0) -
      (Number(issue.returnedQuantity) || 0) -
      (Number(issue.consumedQuantity) || 0)
  );

/** Units of one issue line already promised in other PENDING requests. */
export async function pendingQtyForIssue(issueId, excludeRequestId = null) {
  const filter = {
    entityType: { $in: STOCK_REQUEST_TYPES },
    entityId: issueId,
    status: "pending",
  };
  if (excludeRequestId) filter._id = { $ne: excludeRequestId };
  const rows = await ApprovalRequest.find(filter).select("payload.quantity").lean();
  return r3(rows.reduce((n, r) => n + (Number(r.payload?.quantity) || 0), 0));
}

/**
 * Called when an admin APPROVES a request. Re-checks everything against the
 * live part (stock may have changed since the request was raised), then moves
 * the stock. Throws StockRequestError (nothing is changed) if it can't be done,
 * so the request simply stays pending and the admin can reject it instead.
 */
export async function applyStockRequest(doc, admin) {
  const p = doc.payload || {};
  const part = await Part.findById(p.partId);
  if (!part) throw new StockRequestError("This part no longer exists");

  const issue = part.rndIssues.id(doc.entityId);
  if (!issue) throw new StockRequestError("The original R&D issue line was not found on this part");
  if (!issue.person || String(issue.person) !== String(doc.requestedBy)) {
    throw new StockRequestError("This stock is no longer issued to the person who raised the request");
  }

  const qty = r3(p.quantity);
  if (!qty || qty <= 0) throw new StockRequestError("Quantity on this request is not valid");

  const outstanding = outstandingOf(issue);
  if (qty > outstanding) {
    throw new StockRequestError(
      `Only ${outstanding} unit(s) are still with ${issue.personName} from this issue — cannot move ${qty}`
    );
  }
  if (qty > (Number(part.rndStock) || 0)) {
    throw new StockRequestError(
      `R&D stock for this part is only ${part.rndStock} — cannot move ${qty}. Please check the part's stock figures.`
    );
  }

  const adminName = admin?.name || admin?.username || "Admin";
  const note = doc.requestRemarks ? ` · ${doc.requestRemarks}` : "";

  if (doc.entityType === "stockreturn") {
    part.rndStock = r3(part.rndStock - qty);
    part.quantityInStock = r3((Number(part.quantityInStock) || 0) + qty);
    issue.returnedQuantity = r3((Number(issue.returnedQuantity) || 0) + qty);
    issue.returns.push({
      quantity: qty,
      returnedBy: issue.personName,
      remarks: `Return approved by ${adminName}${note}`,
    });
    await part.save();
    return { part, destination: "main_stock" };
  }

  // ---- transfer to another person ----
  const to = await User.findById(p.toUserId);
  if (!to || !to.isActive) throw new StockRequestError("The person this stock is being given to is not an active user");
  if (String(to._id) === String(doc.requestedBy)) {
    throw new StockRequestError("Stock cannot be given to the same person");
  }
  if (qty < 1) throw new StockRequestError("Only whole units (1 or more) can be given to someone else");

  // Out of the giver's line (kept in the same `returns` log; the remark starts
  // with "Transferred to" so My issued stock words it as "given to …") …
  issue.returnedQuantity = r3((Number(issue.returnedQuantity) || 0) + qty);
  issue.returns.push({
    quantity: qty,
    returnedBy: issue.personName,
    remarks: `Transferred to ${to.name} (approved by ${adminName})${note}`,
  });
  // … and into a fresh line for the receiver. rndStock itself does not change.
  part.rndIssues.push({
    person: to._id,
    personName: to.name,
    quantity: qty,
    issuedBy: `${issue.personName} (transfer, approved by ${adminName})`,
    remarks: `Transferred from ${issue.personName}${note}`,
  });
  await part.save();
  return { part, destination: "rnd_holding", to };
}