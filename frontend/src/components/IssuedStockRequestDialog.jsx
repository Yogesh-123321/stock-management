import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Undo2, Users, Flame } from "lucide-react";
import api from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";

/*
  Raise a request about stock that was issued to the signed-in user:
    mode "return"   — hand it back (goes to main stock once approved)
    mode "transfer" — give it to another user (becomes theirs once approved)
    mode "consume"  — mark it as used up (no approval; remarks are mandatory,
                      and it is logged in the part's stock history)

  Nothing moves when this is submitted: the request lands in the admins'
  Approvals queue and the stock only moves when an admin approves it.
  `issue` is one row of GET /parts/my-issued-stock; `available` is how much
  of it is not already waiting in another pending request.
*/
export default function IssuedStockRequestDialog({ open, onOpenChange, mode, issue, available, onDone }) {
  const isReturn = mode === "return";
  const isConsume = mode === "consume";
  const [qty, setQty] = useState("");
  const [toUserId, setToUserId] = useState("");
  const [remarks, setRemarks] = useState("");
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [saving, setSaving] = useState(false);

  // Fresh form every time the dialog opens.
  useEffect(() => {
    if (!open) return;
    setQty(String(available ?? ""));
    setToUserId("");
    setRemarks("");
  }, [open, available, issue?._id, mode]);

  useEffect(() => {
    if (!open || isReturn || isConsume) return undefined;
    let cancelled = false;
    setLoadingUsers(true);
    api
      .get("/parts/my-issued-stock/recipients")
      .then(({ data }) => !cancelled && setUsers(data.users || []))
      .catch(() => !cancelled && setUsers([]))
      .finally(() => !cancelled && setLoadingUsers(false));
    return () => {
      cancelled = true;
    };
  }, [open, isReturn, isConsume]);

  if (!issue) return null;
  const unit = issue.unit ? ` ${issue.unit}` : "";
  const recipient = users.find((u) => u._id === toUserId);

  const submit = async () => {
    const n = Number(qty);
    if (!n || Number.isNaN(n) || n <= 0) return toast.error("Enter a quantity greater than zero");
    if (n > available) return toast.error(`You can request at most ${available}${unit}`);
    if (!isReturn && !isConsume && !toUserId) return toast.error("Select the person you want to give this stock to");
    if (isConsume && remarks.trim().length < 3) return toast.error("Remarks are required — say what it was consumed in");

    setSaving(true);
    try {
      if (isConsume) {
        await api.post("/parts/my-issued-stock/consume", {
          partId: issue.partId,
          issueId: issue._id,
          quantity: n,
          remarks: remarks.trim(),
        });
        toast.success("Marked as consumed");
      } else {
        await api.post("/parts/my-issued-stock/requests", {
          partId: issue.partId,
          issueId: issue._id,
          type: isReturn ? "return" : "transfer",
          quantity: n,
          toUserId: isReturn ? undefined : toUserId,
          remarks: remarks.trim() || undefined,
        });
        toast.success("Sent to the admin for approval");
      }
      onOpenChange(false);
      onDone?.();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not send the request");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isReturn ? <Undo2 className="h-4 w-4" /> : isConsume ? <Flame className="h-4 w-4" /> : <Users className="h-4 w-4" />}
            {isReturn ? "Return stock" : isConsume ? "Mark as consumed" : "Give stock to someone else"}
          </DialogTitle>
          <DialogDescription>
            <span className="font-mono-tech font-semibold">{issue.ttUniquePartNumber}</span> —{" "}
            {issue.itemDescription}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-md bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
            {isConsume
              ? "Use this when the stock has been used up. It leaves your issued stock for good (it does not go back to main stock) and is recorded in the part's stock history with your remarks."
              : isReturn
              ? "An admin has to approve this first. Once approved, the quantity goes back into main stock."
              : "An admin has to approve this first. Once approved, the quantity is moved from you to the person you pick, and shows as issued to them."}
          </div>

          <div>
            <label className={labelCls}>
              Quantity ({isConsume ? "partial is fine — up to" : "you can request up to"} {available}{unit})
            </label>
            <Input
              type="number"
              min="0"
              max={available}
              step="any"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </div>

          {!isReturn && !isConsume && (
            <div>
              <label className={labelCls}>Give to</label>
              <Select value={toUserId} onValueChange={setToUserId}>
                <SelectTrigger>
                  <SelectValue placeholder={loadingUsers ? "Loading users…" : "Select person"} />
                </SelectTrigger>
                <SelectContent>
                  {users.map((u) => (
                    <SelectItem key={u._id} value={u._id}>
                      {u.name} {u.role === "admin" || u.role === "super_admin" ? "(admin)" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div>
            <label className={labelCls}>
              {isConsume ? "Remarks (required)" : "Remarks for the admin (optional)"}
            </label>
            <Textarea
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder={
                isConsume
                  ? "e.g. Used 3 pcs in prototype board v2 build"
                  : isReturn
                  ? "e.g. Testing finished, not needed"
                  : "e.g. Continuing the test on Rahul's bench"
              }
            />
          </div>

          {!isReturn && !isConsume && recipient && (
            <p className="text-xs text-muted-foreground">
              {qty || 0}
              {unit} will move from you to <span className="font-medium text-foreground">{recipient.name}</span> after
              approval.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={saving}>
            {saving ? (isConsume ? "Saving…" : "Sending…") : isConsume ? "Mark consumed" : "Send for approval"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}