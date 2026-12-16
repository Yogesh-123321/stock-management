import { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RefreshCw, Banknote, Search, Pencil, Trash2, ArrowDownToLine } from "lucide-react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { SortableHead, useSort } from "@/components/SortableHead";

/*
  Payments > Sales invoices
  The GST tax invoices WE issue (Tax invoice generator). Each approved invoice
  shows up here as Unpaid; record what the buyer pays — in full or in
  installments — with a UTR / reference. Backend: /api/sales-billing.
*/

// Keep in step with RECEIPT_METHODS in backend/src/models/TaxInvoiceGen.js.
const METHODS = ["NEFT", "RTGS", "IMPS", "UPI", "Cheque", "Card", "Other", "Cash"];
const CASH = "Cash";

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
const dayInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : todayInput());
const errMsg = (err, fallback) => err?.response?.data?.message || fallback;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const STATUS_LABEL = { paid: "Paid", partial: "Part-paid", unpaid: "Unpaid" };
const STATUS_STYLE = {
  paid: "bg-emerald-100 text-emerald-800",
  partial: "bg-sky-100 text-sky-800",
  unpaid: "bg-amber-100 text-amber-800",
};
const selectClass =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

const buyerName = (r) => r?.buyer?.name || r?.consignee?.name || "—";
const daysOld = (r) => {
  const d = new Date(r?.invoiceDate);
  return Number.isNaN(d.getTime()) ? null : Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
};

/* ---------------- Record a payment (full or one installment) ---------------- */

function ReceiveDialog({ invoice, onClose, onDone }) {
  const total = round2(invoice?.amount);
  const already = round2(invoice?.paidAmount);
  const balance = Math.max(0, round2(total - already));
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

  const isCash = method === CASH;
  const entered = round2(amount);
  const isPart = canSplit && entered > 0 && entered < balance - 0.004;

  const submit = async (e) => {
    e.preventDefault();
    if (canSplit) {
      if (!(entered > 0)) return toast.error("Enter the amount received");
      if (entered > balance + 0.004) return toast.error(`The amount cannot be more than the balance (${inr(balance)})`);
    }
    if (!isCash && !utr.trim()) return toast.error("Enter the UTR / reference number");
    if (!date) return toast.error("Choose the payment date");
    setSaving(true);
    try {
      await api.patch(`/sales-billing/${invoice._id}/pay`, {
        paymentMethod: method,
        utrNumber: isCash ? null : utr.trim(),
        paymentDate: date,
        remarks,
        ...(canSplit ? { amount: entered } : {}),
      });
      toast.success(isPart ? `Part payment of ${inr(entered)} recorded` : "Invoice marked as paid");
      onDone?.();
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
          <DialogTitle>{isPart ? "Record part payment" : already > 0 ? "Receive the balance" : "Mark invoice as paid"}</DialogTitle>
          <DialogDescription>
            {buyerName(invoice)} · invoice {invoice?.invoiceNo || "—"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Invoice amount</span>
            <span className="tabular-nums">{inr(total)}</span>
          </div>
          {already > 0 && (
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Already received</span>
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
                <Label htmlFor="sr-amount">Amount received now (₹) *</Label>
                {entered !== balance && (
                  <button type="button" className="text-[11px] font-medium text-primary hover:underline" onClick={() => setAmount(String(balance))}>
                    Full balance
                  </button>
                )}
              </div>
              <Input id="sr-amount" type="number" inputMode="decimal" min="0.01" step="0.01" max={balance} value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
              <p className="text-[11px] text-muted-foreground">
                {isPart
                  ? `Part payment — ${inr(round2(balance - entered))} will remain due and the invoice stays open as part-paid.`
                  : "Receiving the full balance closes this invoice as paid. Enter a smaller amount for an installment."}
              </p>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="sr-method">Payment method *</Label>
            <select id="sr-method" className={selectClass} value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="sr-utr">UTR / reference number {isCash ? "" : "*"}</Label>
            <Input
              id="sr-utr"
              value={isCash ? "" : utr}
              onChange={(e) => setUtr(e.target.value)}
              disabled={isCash}
              placeholder={isCash ? "Not needed for a cash payment" : method === "Cheque" ? "Cheque number" : "Bank UTR / reference number"}
              autoComplete="off"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="sr-date">Payment date *</Label>
            <Input id="sr-date" type="date" max={todayInput()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>

          <div className="space-y-1">
            <Label htmlFor="sr-remarks">Remarks</Label>
            <Textarea id="sr-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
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

/* ---------------- Edit the latest payment ---------------- */

function EditDialog({ invoice, onClose, onDone }) {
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

  const isCash = method === CASH;

  const submit = async (e) => {
    e.preventDefault();
    if (!isCash && !utr.trim()) return toast.error("Enter the UTR / reference number");
    if (!date) return toast.error("Choose the payment date");
    setSaving(true);
    try {
      await api.patch(`/sales-billing/${invoice._id}/payment`, {
        paymentMethod: method,
        utrNumber: isCash ? null : utr.trim(),
        paymentDate: date,
        remarks,
      });
      toast.success("Payment details updated");
      onDone?.();
      onClose();
    } catch (err) {
      toast.error(errMsg(err, "Could not update the payment details"));
    } finally {
      setSaving(false);
    }
  };

  const many = (invoice?.payment?.installments || []).length > 1 || invoice?.payStatus === "partial";

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(v) => !v && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Edit payment details</DialogTitle>
          <DialogDescription>
            {buyerName(invoice)} · invoice {invoice?.invoiceNo || "—"}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="se-method">Payment method *</Label>
            <select id="se-method" className={selectClass} value={method} onChange={(e) => setMethod(e.target.value)}>
              {METHODS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="se-utr">UTR / reference number {isCash ? "" : "*"}</Label>
            <Input id="se-utr" value={isCash ? "" : utr} onChange={(e) => setUtr(e.target.value)} disabled={isCash} autoComplete="off" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="se-date">Payment date *</Label>
            <Input id="se-date" type="date" max={todayInput()} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="se-remarks">Remarks</Label>
            <Textarea id="se-remarks" rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Optional" />
          </div>
          <p className="text-[11px] text-muted-foreground">
            {many ? "This changes the most recent payment only; the invoice keeps its status. " : "The invoice stays marked as paid. "}
            Changes are recorded in the invoice's edit history.
          </p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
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

/* ---------------- Delete a payment entered by mistake ---------------- */

function DeleteDialog({ target, onClose, onDone }) {
  const invoice = target?.invoice;
  const inst = target?.installment || null;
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
      await api.delete(`/sales-billing/${invoice._id}/payment`, { data: { installmentId: inst?._id, reason: reason.trim() } });
      toast.success("Payment deleted");
      onDone?.();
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
            {buyerName(invoice)} · invoice {invoice?.invoiceNo || "—"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Payment being deleted</span>
            <span className="text-base font-semibold tabular-nums">{inr(amount)}</span>
          </div>
          <p className="border-t border-border/60 pt-1 text-[11px]">
            The invoice will go back to <span className="font-semibold">{after}</span>
            {after !== "Unpaid" && ` (${inr(paidAfter)} received, ${inr(Math.max(0, round2(invoice?.amount) - paidAfter))} due)`}.
          </p>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="sd-reason">Reason *</Label>
            <Textarea id="sd-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Entered twice / wrong invoice / cheque bounced" />
          </div>
          <p className="text-[11px] text-muted-foreground">The deleted payment stays in the invoice's history with your name and this reason.</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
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

/* ---------------- Payment details ---------------- */

function DetailsDialog({ invoice, onClose, onPay, onEdit, onDelete }) {
  const p = invoice?.payment || {};
  const installments = p.installments || [];
  const partial = invoice?.payStatus === "partial";
  const handClosed = invoice?.payStatus === "paid" && installments.length === 0 && !p.method;

  return (
    <Dialog open={Boolean(invoice)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Payment details</DialogTitle>
          <DialogDescription>
            {buyerName(invoice)} · invoice {invoice?.invoiceNo || "—"}
          </DialogDescription>
        </DialogHeader>

        {invoice && (
          <div className="space-y-1 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Status</span>
              <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_STYLE[invoice.payStatus])}>
                {STATUS_LABEL[invoice.payStatus]}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Invoice amount</span>
              <span className="font-semibold tabular-nums">{inr(invoice.amount)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Received</span>
              <span className="tabular-nums text-emerald-700">{inr(invoice.paidAmount)}</span>
            </div>
            {invoice.balance > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Balance due</span>
                <span className="font-semibold tabular-nums text-amber-700">{inr(invoice.balance)}</span>
              </div>
            )}
          </div>
        )}

        {handClosed && (
          <p className="rounded-md border border-border bg-secondary/40 p-2.5 text-[11px] text-muted-foreground">
            This invoice was marked closed on the Tax invoice page, so no payment details (method, UTR) were recorded.
            Use “Delete payment” to reopen it and record the receipt properly.
          </p>
        )}

        {installments.length > 0 && (
          <div className="max-h-52 overflow-y-auto rounded-md border border-border">
            <p className="border-b border-border bg-secondary/50 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {installments.length === 1 ? "Payment" : `Payments (${installments.length})`}
            </p>
            {installments.map((x, i) => (
              <div key={x._id || i} className="flex items-start justify-between gap-3 border-b border-border/60 px-2.5 py-2 text-[11px] last:border-b-0">
                <div className="min-w-0">
                  <p className="font-medium">
                    {installments.length > 1 ? `#${i + 1} · ` : ""}
                    {fmtDate(x.paymentDate)} · {x.method}
                  </p>
                  <p className="text-muted-foreground">
                    {x.method === CASH ? "No UTR (cash)" : `UTR ${x.utrNumber || "—"}`}
                    {x.paidByName ? ` · ${x.paidByName}` : ""}
                  </p>
                  {x.remarks && <p className="whitespace-pre-wrap text-muted-foreground">{x.remarks}</p>}
                </div>
                <div className="flex shrink-0 items-start gap-1.5">
                  <span className="text-xs font-semibold tabular-nums">{inr(x.amount)}</span>
                  <button
                    type="button"
                    onClick={() => onDelete(invoice, x)}
                    title="Delete this payment"
                    aria-label="Delete this payment"
                    className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {(p.deletedPayments || []).length > 0 && (
          <div className="max-h-32 space-y-2 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Deleted payments</p>
            {[...p.deletedPayments].reverse().map((d, i) => (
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

        {(p.editHistory || []).length > 0 && (
          <div className="max-h-40 space-y-2 overflow-y-auto rounded-md border border-border bg-secondary/40 p-2.5">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Edit history</p>
            {[...p.editHistory].reverse().map((h, i) => (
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
          {invoice && partial && (
            <Button type="button" onClick={() => onPay(invoice)}>
              <Banknote className="mr-1.5 h-4 w-4" /> Add payment
            </Button>
          )}
          {invoice && handClosed && (
            <Button type="button" variant="outline" onClick={() => onDelete(invoice, null)}>
              <Trash2 className="mr-1.5 h-4 w-4" /> Delete payment
            </Button>
          )}
          {invoice && !handClosed && (
            <Button type="button" variant="outline" onClick={() => onEdit(invoice)}>
              <Pencil className="mr-1.5 h-4 w-4" /> {installments.length > 1 || partial ? "Edit latest payment" : "Edit details"}
            </Button>
          )}
          <Button type="button" variant={partial ? "outline" : "default"} onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ---------------- Section ---------------- */

export default function SalesInvoicePayments() {
  const { sort, toggle, apply } = useSort();
  const [tab, setTab] = useState("unpaid");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ unpaid: 0, partial: 0, paid: 0, all: 0 });
  const [amounts, setAmounts] = useState({ unpaid: 0, partial: 0, paid: 0, all: 0 });
  const [listedTotal, setListedTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [payInvoice, setPayInvoice] = useState(null);
  const [detailsInvoice, setDetailsInvoice] = useState(null);
  const [editInvoice, setEditInvoice] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/sales-billing", { params: { status: tab, search: search.trim() } });
      setItems(data.items || []);
      setCounts(data.counts || { unpaid: 0, partial: 0, paid: 0, all: 0 });
      setAmounts(data.amounts || { unpaid: 0, partial: 0, paid: 0, all: 0 });
      setListedTotal(data.listedTotal || 0);
    } catch (err) {
      toast.error(errMsg(err, "Could not load the sales invoices"));
    } finally {
      setLoading(false);
    }
  }, [tab, search]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [load]);

  const sortedItems = apply(items, {
    buyer: (r) => buyerName(r),
    invoiceDate: (r) => {
      const d = new Date(r.invoiceDate || r.createdAt);
      return Number.isNaN(d.getTime()) ? null : d.getTime();
    },
    status: (r) => STATUS_LABEL[r.payStatus],
    amount: (r) => Number(r.amount) || 0,
    paymentDate: (r) => (r.payment?.paymentDate ? new Date(r.payment.paymentDate).getTime() : null),
  });

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="flex items-center gap-2">
            <ArrowDownToLine className="h-5 w-5" /> Sales invoices
          </CardTitle>
          <CardDescription>
            Tax invoices we have issued to buyers (approved ones) appear here as unpaid until the money comes in. Mark each
            one paid with its UTR / reference (not needed for cash), or record an installment when the buyer pays in parts —
            it stays open as part-paid until the full amount is received. Click a paid or part-paid invoice to see its
            payments. Unpaid and Part-paid figures show the balance still due.
          </CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} disabled={loading}>
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} /> Refresh
        </Button>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1 rounded-md bg-secondary p-0.5">
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn(
                  "rounded px-3 py-1 text-xs font-medium transition-colors",
                  tab === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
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
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search buyer, invoice no., order no., UTR" className="h-8 pl-8 text-xs" />
          </div>
        </div>

        <Table>
          <TableHeader>
            <TableRow>
              <SortableHead label="Buyer" sortKey="buyer" sort={sort} onSort={toggle} />
              <SortableHead label="Invoice" sortKey="invoiceDate" sort={sort} onSort={toggle} className="w-[170px]" />
              <SortableHead label="Status" sortKey="status" sort={sort} onSort={toggle} className="w-[110px]" />
              <SortableHead label="Amount" sortKey="amount" sort={sort} onSort={toggle} align="right" className="w-[150px]" />
              <SortableHead label="Payment details" sortKey="paymentDate" sort={sort} onSort={toggle} className="w-[230px]" />
              <TableHead className="w-[150px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.length === 0 && (
              <TableEmpty colSpan={6}>
                {loading ? "Loading…" : tab === "unpaid" ? "No unpaid sales invoices." : tab === "partial" ? "No part-paid sales invoices." : "No sales invoices here."}
              </TableEmpty>
            )}
            {sortedItems.map((row) => {
              const st = row.payStatus;
              const paid = st === "paid";
              const partial = st === "partial";
              const hasPayments = paid || partial;
              const nInst = (row.payment?.installments || []).length;
              const age = !paid ? daysOld(row) : null;
              return (
                <TableRow
                  key={row._id}
                  onClick={hasPayments ? () => setDetailsInvoice(row) : undefined}
                  onKeyDown={
                    hasPayments
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setDetailsInvoice(row);
                          }
                        }
                      : undefined
                  }
                  tabIndex={hasPayments ? 0 : undefined}
                  role={hasPayments ? "button" : undefined}
                  aria-label={hasPayments ? "View payment details" : undefined}
                  className={cn(hasPayments && "cursor-pointer hover:bg-secondary/50")}
                >
                  <TableCell>
                    <p className="font-medium">{buyerName(row)}</p>
                    {row.buyer?.gstin && <p className="text-[11px] text-muted-foreground">GSTIN {row.buyer.gstin}</p>}
                  </TableCell>
                  <TableCell className="text-xs">
                    <p className="font-medium">{row.invoiceNo || "—"}</p>
                    <p className="text-[11px] text-muted-foreground">{fmtDate(row.invoiceDate || row.createdAt)}</p>
                    {age !== null && age > 0 && <p className="text-[10px] text-muted-foreground">{age} day{age === 1 ? "" : "s"} old</p>}
                  </TableCell>
                  <TableCell>
                    <span className={cn("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium", STATUS_STYLE[st])}>
                      {STATUS_LABEL[st]}
                    </span>
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    <p className="font-semibold">{inr(row.amount)}</p>
                    {row.gstTotal > 0 && <p className="text-[10px] text-muted-foreground">incl. GST {inr(row.gstTotal)}</p>}
                    {partial && (
                      <>
                        <p className="text-[10px] font-medium text-emerald-700">Received {inr(row.paidAmount)}</p>
                        <p className="text-[10px] font-medium text-amber-700">Due {inr(row.balance)}</p>
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {hasPayments && row.payment?.method ? (
                      <>
                        <p className="font-medium">
                          {row.payment.method}
                          {nInst > 1 && <span className="ml-1 text-[10px] font-normal text-muted-foreground">(latest of {nInst} payments)</span>}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {row.payment.method === CASH ? "No UTR (cash)" : `UTR ${row.payment.utrNumber}`}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {fmtDate(row.payment.paymentDate)}
                          {row.payment.paidBy?.name || row.payment.paidByName ? ` · ${row.payment.paidBy?.name || row.payment.paidByName}` : ""}
                        </p>
                      </>
                    ) : paid ? (
                      <span className="text-[11px] text-muted-foreground">Closed — no details recorded</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {!paid && (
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
                      {hasPayments && row.payment?.method && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditInvoice(row);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={partial || nInst > 1 ? "Edit the latest payment" : "Edit the payment details"}
                          aria-label="Edit the payment details"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      )}
                      {hasPayments && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget({ invoice: row, installment: row.payment?.installments?.at(-1) || null });
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          title={partial || nInst > 1 ? "Delete the latest payment" : "Delete the payment"}
                          aria-label="Delete the payment"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            {items.length > 0 && (
              <TableRow className="bg-secondary/60 font-semibold hover:bg-secondary/60">
                <TableCell colSpan={3} className="text-right text-xs">Total ({items.length} shown)</TableCell>
                <TableCell className="text-right text-xs tabular-nums">{inr(listedTotal)}</TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>

      <DetailsDialog
        invoice={detailsInvoice}
        onClose={() => setDetailsInvoice(null)}
        onPay={(inv) => {
          setDetailsInvoice(null);
          setPayInvoice(inv);
        }}
        onEdit={(inv) => {
          setDetailsInvoice(null);
          setEditInvoice(inv);
        }}
        onDelete={(inv, installment) => {
          setDetailsInvoice(null);
          setDeleteTarget({ invoice: inv, installment });
        }}
      />
      <ReceiveDialog invoice={payInvoice} onClose={() => setPayInvoice(null)} onDone={load} />
      <EditDialog invoice={editInvoice} onClose={() => setEditInvoice(null)} onDone={load} />
      <DeleteDialog target={deleteTarget} onClose={() => setDeleteTarget(null)} onDone={load} />
    </Card>
  );
}