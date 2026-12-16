import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RefreshCw, Banknote, Eye, Search, Wallet, FileBarChart, Pencil, Trash2 } from "lucide-react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import InvoicePreviewDialog from "@/components/InvoicePreviewDialog";
import BillingReport from "@/components/BillingReport";
import SalesInvoicePayments from "@/components/SalesInvoicePayments";
import { SortableHead, useSort } from "@/components/SortableHead";

// Keep in step with PAYMENT_METHODS in backend/src/models/TaxInvoice.js.
const PAYMENT_METHODS = ["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Card", "Other", "Cash purchase"];
const CASH_METHOD = "Cash purchase";

const TABS = [
  { key: "unpaid", label: "Unpaid" }, // still owes money (includes part-paid)
  { key: "partial", label: "Part-paid" },
  { key: "paid", label: "Paid" },
  { key: "all", label: "All" },
];

const inr = (n) =>
  `₹${(Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString("en-IN") : "—");
const todayInput = () => new Date().toISOString().slice(0, 10);
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;
const isPaid = (row) => row?.payment?.status === "paid";
const isPartial = (row) => row?.payment?.status === "partial";
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const statusLabel = (row) => (isPaid(row) ? "Paid" : isPartial(row) ? "Part-paid" : "Unpaid");
const STATUS_STYLE = {
  Paid: "bg-emerald-100 text-emerald-800",
  "Part-paid": "bg-sky-100 text-sky-800",
  Unpaid: "bg-amber-100 text-amber-800",
};

const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

/* ------------------------------------------------------------------ */
/* Record a payment — in full, or as one installment of several        */
/* ------------------------------------------------------------------ */

function PayDialog({ invoice, onClose, onPaid }) {
  const total = round2(invoice?.amount);
  const already = round2(invoice?.paidAmount);
  const balance = Math.max(0, round2(total - already));
  // Without a known invoice amount there is nothing to split, so it is paid in one go.
  const canSplit = total > 0 && balance > 0;

  const [method, setMethod] = useState("NEFT");
  const [utr, setUtr] = useState("");
  const [date, setDate] = useState(todayInput());
  const [amount, setAmount] = useState("");
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    setMethod("NEFT");
    setUtr("");
    setDate(todayInput());
    setAmount(balance > 0 ? String(balance) : "");
    setRemarks("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice]);

  const isCash = method === CASH_METHOD;
  const entered = round2(amount);
  const isPart = canSplit && entered > 0 && entered < balance - 0.004;
  const remaining = isPart ? round2(balance - entered) : 0;

  const submit = async (e) => {
    e.preventDefault();
    if (canSplit) {
      if (!(entered > 0)) return toast.error("Enter the amount you are paying now");
      if (entered > balance + 0.004) return toast.error(`The amount cannot be more than the balance (${inr(balance)})`);
    }
    if (!isCash && !utr.trim()) return toast.error("Enter the UTR number");
    if (!date) return toast.error("Choose the payment date");

    setSaving(true);
    try {
      await api.patch(`/billing/${invoice._id}/pay`, {
        paymentMethod: method,
        // A cash purchase never carries a UTR — the server stores null.
        utrNumber: isCash ? null : utr.trim(),
        paymentDate: date,
        remarks,
        // Left out when the invoice has no known amount: the server then pays it in full.
        ...(canSplit ? { amount: entered } : {}),
      });
      toast.success(isPart ? `Part payment of ${inr(entered)} recorded` : "Invoice marked as paid");
      onPaid?.();
      onClose();
    } catch (err) {
      toast.error(errMsg(err, "Could not record the payment"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isPart ? "Record part payment" : already > 0 ? "Pay the balance" : "Mark invoice as paid"}</DialogTitle>
          <DialogDescription>
            {invoice?.vendor?.companyName || "Vendor"} · invoice {invoice?.invoiceNumber || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Invoice amount</span>
            <span className="tabular-nums">{inr(total)}</span>
          </div>
          {already > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Already paid</span>
              <span className="tabular-nums text-emerald-700">{inr(already)}</span>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-border/60 pt-1">
            <span className="font-medium">Balance due</span>
            <span className="text-base font-semibold tabular-nums">{inr(balance)}</span>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-3">
          {canSplit && (
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <Label htmlFor="pay-amount">Amount paying now (₹) *</Label>
                {entered !== balance && (
                  <button
                    type="button"
                    className="text-[11px] font-medium text-primary hover:underline"
                    onClick={() => setAmount(String(balance))}
                  >
                    Pay full balance
                  </button>
                )}
              </div>
              <Input
                id="pay-amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                max={balance}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoComplete="off"
              />
              <p className="text-[11px] text-muted-foreground">
                {isPart
                  ? `Part payment — ${inr(remaining)} will remain due and the invoice stays open as part-paid.`
                  : "Paying the full balance closes this invoice as paid. Enter a smaller amount to pay in installments."}
              </p>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="pay-method">Payment method *</Label>
            <select
              id="pay-method"
              className={selectClass}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="pay-utr">UTR number {isCash ? "" : "*"}</Label>
            <Input
              id="pay-utr"
              value={isCash ? "" : utr}
              onChange={(e) => setUtr(e.target.value)}
              disabled={isCash}
              placeholder={isCash ? "Not needed for a cash purchase" : "Bank UTR / reference number"}
              autoComplete="off"
            />
            {isCash && (
              <p className="text-[11px] text-muted-foreground">
                Cash purchase — no UTR is recorded for this payment.
              </p>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="pay-date">Payment date *</Label>
            <Input
              id="pay-date"
              type="date"
              max={todayInput()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="pay-remarks">Remarks</Label>
            <Textarea
              id="pay-remarks"
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional"
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Banknote className="mr-1.5 h-4 w-4" />
              {saving ? "Saving…" : isPart ? "Record part payment" : "Mark as paid"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Edit the payment details of an already-paid invoice                 */
/* ------------------------------------------------------------------ */

const dayInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : todayInput());

function EditPaymentDialog({ invoice, onClose, onSaved }) {
  const [method, setMethod] = useState("NEFT");
  const [utr, setUtr] = useState("");
  const [date, setDate] = useState(todayInput());
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!invoice) return;
    const p = invoice.payment || {};
    setMethod(p.method || "NEFT");
    setUtr(p.utrNumber || "");
    setDate(dayInput(p.paymentDate));
    setRemarks(p.remarks || "");
  }, [invoice]);

  const isCash = method === CASH_METHOD;

  const submit = async (e) => {
    e.preventDefault();
    if (!isCash && !utr.trim()) return toast.error("Enter the UTR number");
    if (!date) return toast.error("Choose the payment date");

    setSaving(true);
    try {
      await api.patch(`/billing/${invoice._id}/payment`, {
        paymentMethod: method,
        utrNumber: isCash ? null : utr.trim(),
        paymentDate: date,
        remarks,
      });
      toast.success("Payment details updated");
      onSaved?.();
      onClose();
    } catch (err) {
      toast.error(errMsg(err, "Could not update the payment details"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit payment details</DialogTitle>
          <DialogDescription>
            {invoice?.vendor?.companyName || "Vendor"} · invoice {invoice?.invoiceNumber || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center justify-between rounded-md border border-border bg-secondary/50 px-3 py-2">
          <span className="text-xs text-muted-foreground">
            {isPartial(invoice) || (invoice?.payment?.installments || []).length > 1
              ? "Latest payment"
              : "Amount paid"}
          </span>
          <span className="text-base font-semibold tabular-nums">
            {inr(invoice?.payment?.installments?.at(-1)?.amount ?? invoice?.amount)}
          </span>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="edit-method">Payment method *</Label>
            <select
              id="edit-method"
              className={selectClass}
              value={method}
              onChange={(e) => setMethod(e.target.value)}
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="edit-utr">UTR number {isCash ? "" : "*"}</Label>
            <Input
              id="edit-utr"
              value={isCash ? "" : utr}
              onChange={(e) => setUtr(e.target.value)}
              disabled={isCash}
              placeholder={isCash ? "Not needed for a cash purchase" : "Bank UTR / reference number"}
              autoComplete="off"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="edit-date">Payment date *</Label>
            <Input
              id="edit-date"
              type="date"
              max={todayInput()}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="edit-remarks">Remarks</Label>
            <Textarea
              id="edit-remarks"
              rows={2}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional"
            />
          </div>

          <p className="text-[11px] text-muted-foreground">
            {(invoice?.payment?.installments || []).length > 1 || isPartial(invoice)
              ? "This changes the most recent payment only; the invoice keeps its status. "
              : "The invoice stays marked as paid. "}
            What you change here is recorded in the invoice's edit history.
          </p>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Pencil className="mr-1.5 h-4 w-4" />
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Delete a recorded payment (entered by mistake)                      */
/* ------------------------------------------------------------------ */

function DeletePaymentDialog({ target, onClose, onDeleted }) {
  const invoice = target?.invoice;
  const inst = target?.installment || null; // null = invoice paid in one go before installments existed
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (target) setReason("");
  }, [target]);

  const all = invoice?.payment?.installments || [];
  const amount = round2(inst ? inst.amount : invoice?.amount);
  const paidAfter = inst ? Math.max(0, round2(all.reduce((t, p) => t + (p.amount || 0), 0) - amount)) : 0;
  const after = paidAfter <= 0 ? "Unpaid" : paidAfter >= round2(invoice?.amount) - 0.004 ? "Paid" : "Part-paid";

  const submit = async (e) => {
    e.preventDefault();
    if (!reason.trim()) return toast.error("Write a reason for deleting this payment");
    setSaving(true);
    try {
      await api.delete(`/billing/${invoice._id}/payment`, {
        data: { installmentId: inst?._id, reason: reason.trim() },
      });
      toast.success("Payment deleted");
      onDeleted?.();
      onClose();
    } catch (err) {
      toast.error(errMsg(err, "Could not delete the payment"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Delete this payment?</DialogTitle>
          <DialogDescription>
            {invoice?.vendor?.companyName || "Vendor"} · invoice {invoice?.invoiceNumber || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Payment being deleted</span>
            <span className="text-base font-semibold tabular-nums">{inr(amount)}</span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {fmtDate(inst ? inst.paymentDate : invoice?.payment?.paymentDate)} ·{" "}
            {(inst ? inst.method : invoice?.payment?.method) || "—"}
            {(inst ? inst.utrNumber : invoice?.payment?.utrNumber)
              ? ` · UTR ${inst ? inst.utrNumber : invoice.payment.utrNumber}`
              : ""}
          </p>
          <p className="border-t border-border/60 pt-1 text-[11px]">
            The invoice will go back to <span className="font-semibold">{after}</span>
            {after !== "Unpaid" && ` (${inr(paidAfter)} paid, ${inr(Math.max(0, round2(invoice?.amount) - paidAfter))} due)`}.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="del-reason">Reason *</Label>
            <Textarea
              id="del-reason"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Entered twice / wrong invoice / payment bounced"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            The deleted payment stays in the invoice's history with your name and this reason.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={saving}>
              <Trash2 className="mr-1.5 h-4 w-4" />
              {saving ? "Deleting…" : "Delete payment"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Payment details of an already-paid invoice                          */
/* ------------------------------------------------------------------ */

function DetailRow({ label, children }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-2 border-b border-border/60 py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{children}</dd>
    </div>
  );
}

function PaymentDetailsDialog({ invoice, onClose, onPreview, onEdit, onPay, onDelete }) {
  const payment = invoice?.payment;
  const partial = isPartial(invoice);
  const cash = payment?.method === CASH_METHOD;
  const paidBy = payment?.paidBy?.name || payment?.paidByName;
  const installments = payment?.installments || [];
  const balance = Math.max(0, round2((invoice?.amount || 0) - (invoice?.paidAmount || 0)));

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Payment details</DialogTitle>
          <DialogDescription>
            {invoice?.vendor?.companyName || "Vendor"} · invoice {invoice?.invoiceNumber || "—"}
          </DialogDescription>
        </DialogHeader>

        {invoice && (
          <dl>
            <DetailRow label="Status">
              <span
                className={cn(
                  "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium",
                  STATUS_STYLE[statusLabel(invoice)]
                )}
              >
                {statusLabel(invoice)}
              </span>
            </DetailRow>
            <DetailRow label={partial ? "Invoice amount" : "Amount paid"}>
              <span className="font-semibold tabular-nums">{inr(invoice.amount)}</span>
              {invoice.gstTotal > 0 && (
                <span className="block text-[11px] text-muted-foreground">
                  Taxable {inr(invoice.paymentAmount)} + GST {inr(invoice.gstTotal)}
                </span>
              )}
            </DetailRow>
            {partial && (
              <>
                <DetailRow label="Paid so far">
                  <span className="font-semibold tabular-nums text-emerald-700">{inr(invoice.paidAmount)}</span>
                </DetailRow>
                <DetailRow label="Balance due">
                  <span className="font-semibold tabular-nums text-amber-700">{inr(balance)}</span>
                </DetailRow>
              </>
            )}
            {/* Invoices paid in one go before installments existed keep the old layout. */}
            {installments.length === 0 && (
              <>
                <DetailRow label="Payment method">{payment?.method || "—"}</DetailRow>
                <DetailRow label="UTR number">
                  {cash ? (
                    <span className="text-muted-foreground">Not applicable (cash purchase)</span>
                  ) : (
                    payment?.utrNumber || "—"
                  )}
                </DetailRow>
                <DetailRow label="Payment date">{fmtDate(payment?.paymentDate)}</DetailRow>
                <DetailRow label="Remarks">
                  {payment?.remarks ? (
                    <span className="whitespace-pre-wrap">{payment.remarks}</span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </DetailRow>
                <DetailRow label="Marked paid by">{paidBy || "—"}</DetailRow>
                {payment?.paidAt && <DetailRow label="Marked paid on">{fmtDate(payment.paidAt)}</DetailRow>}
              </>
            )}
            {payment?.editedAt && (
              <DetailRow label="Last edited">
                {fmtDate(payment.editedAt)}
                {payment.editedByName ? ` · ${payment.editedByName}` : ""}
              </DetailRow>
            )}
          </dl>
        )}

        {installments.length > 0 && (
          <div className="max-h-52 overflow-y-auto rounded-md border border-border">
            <p className="border-b border-border bg-secondary/50 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {installments.length === 1 ? "Payment" : `Payments (${installments.length})`}
            </p>
            {installments.map((p, i) => (
              <div
                key={i}
                className="flex items-start justify-between gap-3 border-b border-border/60 px-2.5 py-2 text-[11px] last:border-b-0"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {installments.length > 1 ? `#${i + 1} · ` : ""}
                    {fmtDate(p.paymentDate)} · {p.method}
                  </p>
                  <p className="text-muted-foreground">
                    {p.method === CASH_METHOD ? "No UTR (cash purchase)" : `UTR ${p.utrNumber || "—"}`}
                    {p.paidByName ? ` · ${p.paidByName}` : ""}
                  </p>
                  {p.remarks && <p className="whitespace-pre-wrap text-muted-foreground">{p.remarks}</p>}
                </div>
                <div className="flex shrink-0 items-start gap-1.5">
                  <span className="text-xs font-semibold tabular-nums">{inr(p.amount)}</span>
                  {onDelete && (
                    <button
                      type="button"
                      onClick={() => onDelete(invoice, p)}
                      title="Delete this payment"
                      aria-label="Delete this payment"
                      className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {(payment?.deletedPayments || []).length > 0 && (
          <div className="max-h-32 space-y-2 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Deleted payments
            </p>
            {[...payment.deletedPayments].reverse().map((d, i) => (
              <div key={i} className="text-[11px]">
                <p>
                  <span className="font-medium tabular-nums">{inr(d.amount)}</span> · {d.method || "—"}
                  {d.utrNumber ? ` · UTR ${d.utrNumber}` : ""}
                </p>
                <p className="text-muted-foreground">
                  Deleted {fmtDate(d.at)}
                  {d.byName ? ` by ${d.byName}` : ""} — {d.reason || "no reason"}
                </p>
              </div>
            ))}
          </div>
        )}

        {(payment?.editHistory || []).length > 0 && (
          <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Edit history
            </p>
            {[...payment.editHistory].reverse().map((h, i) => (
              <div key={i} className="text-[11px]">
                <p className="text-muted-foreground">
                  {fmtDate(h.at)}
                  {h.byName ? ` · ${h.byName}` : ""}
                </p>
                {(h.changes || []).map((c, j) => (
                  <p key={j}>
                    <span className="font-medium">{c.field}:</span> {c.from || "—"} → {c.to || "—"}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}

        <DialogFooter>
          {invoice && partial && onPay && (
            <Button type="button" onClick={() => onPay(invoice)}>
              <Banknote className="mr-1.5 h-4 w-4" /> Add payment
            </Button>
          )}
          {invoice && onDelete && installments.length === 0 && (
            <Button type="button" variant="outline" onClick={() => onDelete(invoice, null)}>
              <Trash2 className="mr-1.5 h-4 w-4" /> Delete payment
            </Button>
          )}
          {invoice && onEdit && (
            <Button type="button" variant="outline" onClick={() => onEdit(invoice)}>
              <Pencil className="mr-1.5 h-4 w-4" /> {installments.length > 1 || partial ? "Edit latest payment" : "Edit details"}
            </Button>
          )}
          {invoice?.documentUrl && (
            <Button type="button" variant="outline" onClick={() => onPreview(invoice)}>
              <Eye className="mr-1.5 h-4 w-4" /> View invoice
            </Button>
          )}
          <Button type="button" variant={partial && onPay ? "outline" : "default"} onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function PurchaseBilling() {
  const { can } = useAuth();
  const allowed = can("payment.pay");

  const { sort, toggle, apply } = useSort();
  const [view, setView] = useState("invoices"); // "invoices" | "report"
  const [tab, setTab] = useState("unpaid");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ unpaid: 0, partial: 0, paid: 0, all: 0 });
  const [amounts, setAmounts] = useState({ unpaid: 0, partial: 0, paid: 0, all: 0 });
  const [listedTotal, setListedTotal] = useState(0);
  const [amountsPending, setAmountsPending] = useState(0);
  const [backfill, setBackfill] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [payInvoice, setPayInvoice] = useState(null);
  const [previewInvoice, setPreviewInvoice] = useState(null);
  const [detailsInvoice, setDetailsInvoice] = useState(null);
  const [editInvoice, setEditInvoice] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null); // { invoice, installment | null }

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    try {
      const { data } = await api.get("/billing", { params: { status: tab, search: search.trim() } });
      setItems(data.items || []);
      setCounts(data.counts || { unpaid: 0, partial: 0, paid: 0, all: 0 });
      setAmounts(data.amounts || { unpaid: 0, partial: 0, paid: 0, all: 0 });
      setListedTotal(data.listedTotal || 0);
      setAmountsPending(data.amountsPending || 0);
      setBackfill(data.backfill || null);
    } catch (err) {
      toast.error(errMsg(err, "Could not load invoices"));
    } finally {
      setLoading(false);
    }
  }, [allowed, tab, search]);

  // Small debounce so typing in the search box doesn't fire a request per key.
  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  // While ₹0 invoices are being read from their PDFs in the background, quietly
  // re-load every 20s so the amounts appear without pressing Refresh.
  useEffect(() => {
    if (!allowed || view !== "invoices" || amountsPending <= 0) return undefined;
    const id = setTimeout(load, 20000);
    return () => clearTimeout(id);
  }, [allowed, view, amountsPending, load]);

  const retryBackfill = async () => {
    setRetrying(true);
    try {
      await api.post("/billing/backfill-amounts");
      toast.success("Reading started again");
      load();
    } catch (err) {
      toast.error(errMsg(err, "Could not restart the reading"));
    } finally {
      setRetrying(false);
    }
  };

  // Sorting is done on the rows already loaded (up to 500), so it is instant
  // and the same in the Unpaid, Paid and All tabs.
  const sortedItems = apply(items, {
    vendor: (r) => r.vendor?.companyName,
    invoiceDate: (r) => {
      const d = new Date(r.invoiceDate || r.createdAt);
      return Number.isNaN(d.getTime()) ? null : d.getTime();
    },
    po: (r) => r.purchaseOrder?.documentNumber,
    status: (r) => statusLabel(r),
    amount: (r) => Number(r.amount) || 0,
    paymentDate: (r) => (r.payment?.paymentDate ? new Date(r.payment.paymentDate).getTime() : null),
  });

  if (!allowed) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Billing</CardTitle>
          <CardDescription>
            You do not have access to billing. Ask an admin to enable it for your account.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5" /> Billing
            </CardTitle>
            <CardDescription>
              Tax invoices uploaded at stock entry appear here as unpaid. Mark each one paid with its
              UTR number (not needed for a cash purchase), or record an installment when a bill is paid
              in parts — it stays open as part-paid until the full amount is paid. Click a paid or
              part-paid invoice to see its payments. Tab figures for Unpaid and Part-paid show the
              balance still due.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={view === "report" ? "default" : "outline"}
              size="sm"
              onClick={() => setView(view === "report" ? "invoices" : "report")}
            >
              <FileBarChart className="mr-1.5 h-3.5 w-3.5" />
              {view === "report" ? "Back to invoices" : "Custom report"}
            </Button>
            {view === "invoices" && (
              <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
              </Button>
            )}
          </div>
        </CardHeader>

        {view === "invoices" && (
        <CardContent className="space-y-3">
          {amountsPending > 0 && (
            <div className="space-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <p>
                {amountsPending} invoice{amountsPending === 1 ? "" : "s"} still show ₹0.00. Their
                amount is read from the PDF once and saved.
                {backfill?.running && !backfill?.paused
                  ? ` Reading now… ${backfill.read} done so far (${backfill.saved} with an amount).`
                  : ""}
              </p>
              {(backfill?.paused || backfill?.lastError || backfill?.failedCount > 0) && (
                <p>
                  {backfill.paused ? "Reading is paused: " : "Last problem: "}
                  <span className="font-medium">{backfill.lastError || "see the server log"}</span>
                  {backfill.failedCount > 0 && ` · ${backfill.failedCount} file(s) could not be read`}
                </p>
              )}
              {!backfill?.running && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  onClick={retryBackfill}
                  disabled={retrying}
                >
                  {retrying ? "Starting…" : "Read amounts now"}
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 rounded-md bg-secondary p-0.5">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={cn(
                    "rounded px-3 py-1 text-xs font-medium transition-colors",
                    tab === t.key
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {t.label}
                  <span className="ml-1.5 tabular-nums text-[10px] text-muted-foreground">
                    {counts[t.key] ?? 0} · {inr(amounts[t.key])}
                  </span>
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search vendor, invoice no., PO/PI, UTR"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead label="Vendor" sortKey="vendor" sort={sort} onSort={toggle} />
                <SortableHead label="Invoice" sortKey="invoiceDate" sort={sort} onSort={toggle} className="w-[170px]" />
                <SortableHead label="PO / PI" sortKey="po" sort={sort} onSort={toggle} className="w-[150px]" />
                <SortableHead label="Status" sortKey="status" sort={sort} onSort={toggle} className="w-[110px]" />
                <SortableHead label="Amount" sortKey="amount" sort={sort} onSort={toggle} align="right" className="w-[150px]" />
                <SortableHead label="Payment details" sortKey="paymentDate" sort={sort} onSort={toggle} className="w-[230px]" />
                <TableHead className="w-[150px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.length === 0 && (
                <TableEmpty colSpan={7}>
                  {loading
                    ? "Loading…"
                    : tab === "unpaid"
                    ? "No unpaid invoices."
                    : tab === "partial"
                    ? "No part-paid invoices."
                    : "No invoices here."}
                </TableEmpty>
              )}
              {sortedItems.map((row) => {
                const partial = isPartial(row);
                // Paid and part-paid rows both have payments to show.
                const paid = isPaid(row) || partial;
                const cash = row.payment?.method === CASH_METHOD;
                const label = statusLabel(row);
                const nInst = (row.payment?.installments || []).length;
                return (
                  <TableRow
                    key={row._id}
                    // Paid / part-paid rows open a details popup; unpaid rows stay inert.
                    onClick={paid ? () => setDetailsInvoice(row) : undefined}
                    onKeyDown={
                      paid
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setDetailsInvoice(row);
                            }
                          }
                        : undefined
                    }
                    tabIndex={paid ? 0 : undefined}
                    role={paid ? "button" : undefined}
                    aria-label={paid ? "View payment details" : undefined}
                    className={cn(paid && "cursor-pointer hover:bg-secondary/50")}
                  >
                    <TableCell>
                      <p className="font-medium">{row.vendor?.companyName || "—"}</p>
                      {row.vendor?.taxRegistrationNo && (
                        <p className="text-[11px] text-muted-foreground">
                          GSTIN {row.vendor.taxRegistrationNo}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      <p className="font-medium">{row.invoiceNumber || "—"}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {fmtDate(row.invoiceDate || row.createdAt)}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs">
                      {row.purchaseOrder ? (
                        <>
                          {row.purchaseOrder.documentNumber}
                          <span className="block text-[10px] text-muted-foreground">
                            {row.purchaseOrder.documentType}
                          </span>
                        </>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                    <TableCell>
                      <span
                        className={cn(
                          "inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium",
                          STATUS_STYLE[label]
                        )}
                      >
                        {label}
                      </span>
                    </TableCell>
                    <TableCell className="text-right text-xs tabular-nums">
                      <p className="font-semibold">{inr(row.amount)}</p>
                      {row.gstTotal > 0 && (
                        <p className="text-[10px] text-muted-foreground">
                          incl. GST {inr(row.gstTotal)}
                        </p>
                      )}
                      {partial && (
                        <>
                          <p className="text-[10px] font-medium text-emerald-700">
                            Paid {inr(row.paidAmount)}
                          </p>
                          <p className="text-[10px] font-medium text-amber-700">
                            Due {inr(row.balance)}
                          </p>
                        </>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {paid ? (
                        <>
                          <p className="font-medium">
                            {row.payment.method}
                            {nInst > 1 && (
                              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                (latest of {nInst} payments)
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            {cash ? "No UTR (cash purchase)" : `UTR ${row.payment.utrNumber}`}
                          </p>
                          <p className="text-[10px] text-muted-foreground">
                            {fmtDate(row.payment.paymentDate)}
                            {row.payment.paidBy?.name || row.payment.paidByName
                              ? ` · ${row.payment.paidBy?.name || row.payment.paidByName}`
                              : ""}
                          </p>
                        </>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        {!isPaid(row) && (
                          <Button
                            size="sm"
                            className="h-8"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPayInvoice(row);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                          >
                            <Banknote className="mr-1.5 h-3.5 w-3.5" /> {partial ? "Add payment" : "Mark paid"}
                          </Button>
                        )}
                        {paid && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditInvoice(row);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            title={partial || nInst > 1 ? "Edit the latest payment" : "Edit the payment details"}
                            aria-label={partial || nInst > 1 ? "Edit the latest payment" : "Edit the payment details"}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {paid && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              // Deletes the most recent payment; older ones are deleted from the details popup.
                              setDeleteTarget({ invoice: row, installment: row.payment?.installments?.at(-1) || null });
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            title={nInst > 1 || partial ? "Delete the latest payment" : "Delete the payment"}
                            aria-label={nInst > 1 || partial ? "Delete the latest payment" : "Delete the payment"}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                        {row.documentUrl && (
                          <button
                            type="button"
                            onClick={(e) => {
                              // Don't also trigger the row's details popup.
                              e.stopPropagation();
                              setPreviewInvoice(row);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            title="Preview the invoice"
                            aria-label="Preview the invoice"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <Eye className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {items.length > 0 && (
                <TableRow className="bg-secondary/60 font-semibold hover:bg-secondary/60">
                  <TableCell colSpan={4} className="text-right text-xs">
                    Total ({items.length} shown)
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">{inr(listedTotal)}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
        )}
      </Card>

      {view === "report" && <BillingReport />}

      <InvoicePreviewDialog
        invoice={previewInvoice}
        onClose={() => setPreviewInvoice(null)}
        onMarkPaid={(inv) => {
          // Close the preview first so the two dialogs never stack.
          setPreviewInvoice(null);
          setPayInvoice(inv);
        }}
      />

      <PaymentDetailsDialog
        invoice={detailsInvoice}
        onClose={() => setDetailsInvoice(null)}
        onPreview={(inv) => {
          // Close the details popup first so the two dialogs never stack.
          setDetailsInvoice(null);
          setPreviewInvoice(inv);
        }}
        onEdit={(inv) => {
          setDetailsInvoice(null);
          setEditInvoice(inv);
        }}
        onPay={(inv) => {
          setDetailsInvoice(null);
          setPayInvoice(inv);
        }}
        onDelete={(inv, installment) => {
          setDetailsInvoice(null);
          setDeleteTarget({ invoice: inv, installment });
        }}
      />

      <DeletePaymentDialog
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={load}
      />

      <EditPaymentDialog invoice={editInvoice} onClose={() => setEditInvoice(null)} onSaved={load} />

      <PayDialog invoice={payInvoice} onClose={() => setPayInvoice(null)} onPaid={load} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Payments: bills we pay (vendors)  |  invoices we issue (buyers)     */
/* ------------------------------------------------------------------ */

const SECTIONS = [
  { key: "purchase", label: "Purchase bills", hint: "vendor invoices we pay" },
  { key: "sales", label: "Sales invoices", hint: "tax invoices we issued — payment awaited" },
];

export default function Payments() {
  const { can } = useAuth();
  const [section, setSection] = useState("purchase");

  // No billing right: PurchaseBilling shows the "no access" message.
  if (!can("payment.pay")) return <PurchaseBilling />;

  return (
    <div className="space-y-4">
      <div className="flex w-fit flex-wrap gap-1 rounded-md bg-secondary p-0.5">
        {SECTIONS.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setSection(t.key)}
            title={t.hint}
            className={cn(
              "rounded px-4 py-1.5 text-sm font-medium transition-colors",
              section === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {section === "purchase" ? <PurchaseBilling /> : <SalesInvoicePayments />}
    </div>
  );
}