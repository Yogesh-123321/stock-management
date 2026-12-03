import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import api from "@/lib/api";
import { SortableHead, useSort } from "@/components/SortableHead";
import { fetchReceivedTotal } from "@/lib/receivedTotal";
import FieldError from "@/components/FieldError";
import { useFormValidation } from "@/lib/useFormValidation";
import { ArrowLeft, AlertTriangle, CheckCircle2, Loader2, Pencil, Trash2, Check, X } from "lucide-react";

const CHALLAN_SCHEMA = {
  challanNumber: { required: true, regex: "docNumber" },
  challanQuantity: { regex: "decimal2", message: "Numbers only, up to 2 decimal places" },
};

// Last step of "Receive material" when the vendor sent a CHALLAN instead of a
// tax invoice. Same job as TaxInvoiceStep: the lines entered in step 4 move
// into IQC stock once the challan is uploaded — but no bill amounts / GST are
// captured, and the challan is stored under Documents -> Challans.
export default function ChallanStep({
  vendor,
  purchaseOrder,
  deliveryDocs = [],
  expectedQuantities = {},
  sessionId = null,
  onBack,
  onUploaded,
}) {
  const [challanNumber, setChallanNumber] = useState("");
  const [challanDate, setChallanDate] = useState("");
  const [challanQuantity, setChallanQuantity] = useState("");
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const v = useFormValidation(CHALLAN_SCHEMA);

  // Duplicate-challan-number check (same vendor, same number).
  const [duplicate, setDuplicate] = useState(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  useEffect(() => {
    const trimmed = challanNumber.trim();
    if (!trimmed || !vendor?._id) {
      setDuplicate(null);
      setCheckingDuplicate(false);
      return undefined;
    }
    setCheckingDuplicate(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get("/inward-challans/check-duplicate", {
          params: { vendor: vendor._id, challanNumber: trimmed },
        });
        setDuplicate(data?.duplicate ? data.challan : null);
      } catch {
        setDuplicate(null); // best-effort; the server repeats the check on upload
      } finally {
        setCheckingDuplicate(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [challanNumber, vendor?._id]);

  const { po: poQty = null, pi: piQty = null } = expectedQuantities;
  const docQtys = [
    { label: "Purchase order", qty: poQty },
    { label: "Proforma invoice", qty: piQty },
  ].filter((d) => d.qty != null);

  // Receipts booked against this PO/PI on earlier days.
  const [priorTotal, setPriorTotal] = useState(0);
  const docsKey = useMemo(
    () =>
      [...deliveryDocs, purchaseOrder]
        .map((d) => (typeof d === "string" ? d : d?._id))
        .filter(Boolean)
        .join(","),
    [deliveryDocs, purchaseOrder]
  );
  useEffect(() => {
    let cancelled = false;
    const ids = docsKey ? docsKey.split(",") : [];
    if (ids.length === 0) {
      setPriorTotal(0);
      return undefined;
    }
    fetchReceivedTotal(ids).then(({ entries }) => {
      if (cancelled) return;
      const prior = sessionId
        ? entries.filter((e) => String(e.receivingSession || "") !== String(sessionId))
        : entries;
      setPriorTotal(prior.reduce((sum, e) => sum + Number(e.quantityReceived || 0), 0));
    });
    return () => {
      cancelled = true;
    };
  }, [docsKey, sessionId]);

  // The lines logged in step 4 for THIS delivery — still editable until upload.
  const [sessionEntries, setSessionEntries] = useState([]);
  const { sort, toggle, apply } = useSort();
  const sortedEntries = apply(sessionEntries, {
    partNo: (e) => e.part?.ttUniquePartNumber,
    description: (e) => e.part?.itemDescription,
    qty: (e) => Number(e.quantityReceived),
  });
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [rowBusyId, setRowBusyId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    if (!sessionId) return undefined;
    let cancelled = false;
    setEntriesLoading(true);
    api
      .get("/stock-entries", { params: { receivingSession: sessionId } })
      .then(({ data }) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setSessionEntries([...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)));
      })
      .catch(() => !cancelled && setSessionEntries([]))
      .finally(() => !cancelled && setEntriesLoading(false));
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const enteredTotal = useMemo(
    () => sessionEntries.reduce((sum, e) => sum + Number(e.quantityReceived || 0), 0),
    [sessionEntries]
  );
  const receivedTotal = priorTotal + enteredTotal;

  const cancelEdit = () => {
    setEditingId(null);
    setEditValue("");
  };
  const handleEditEntryQty = async (entry, rawValue) => {
    const qty = Number(rawValue);
    if (!rawValue || Number.isNaN(qty) || qty <= 0) {
      toast.error("Enter a valid quantity greater than 0");
      return;
    }
    if (qty === Number(entry.quantityReceived)) return cancelEdit();
    setRowBusyId(entry._id);
    try {
      const { data } = await api.patch(`/stock-entries/${entry._id}`, { quantityReceived: qty });
      setSessionEntries((prev) => prev.map((e) => (e._id === entry._id ? { ...e, ...data } : e)));
      toast.success("Quantity updated");
      cancelEdit();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the quantity");
    } finally {
      setRowBusyId(null);
    }
  };
  const handleDeleteEntry = async (entry) => {
    if (!window.confirm(`Remove this line — ${entry.part?.ttUniquePartNumber || "part"}, qty ${entry.quantityReceived}?`)) return;
    setRowBusyId(entry._id);
    try {
      await api.delete(`/stock-entries/${entry._id}`);
      setSessionEntries((prev) => prev.filter((e) => e._id !== entry._id));
      toast.success("Entry removed");
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not remove the entry");
    } finally {
      setRowBusyId(null);
    }
  };

  const chQty = challanQuantity === "" ? null : Number(challanQuantity);
  const allQtys = [...docQtys.map((d) => d.qty), Number(receivedTotal)];
  if (chQty != null) allQtys.push(chQty);
  const willClose = docQtys.length > 0 && allQtys.every((q) => q === allQtys[0]);
  const expectedQty = docQtys.length > 0 ? docQtys[0].qty : null;
  const pendingQty = expectedQty == null ? null : expectedQty - receivedTotal;
  const poPiMismatch = poQty != null && piQty != null && poQty !== piQty;
  const stockMismatch = docQtys.length > 0 && docQtys.some((d) => d.qty !== receivedTotal);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (sessionEntries.length === 0) {
      toast.error("No stock lines to finish — go back and log at least one stock entry");
      return;
    }
    if (!file) {
      toast.error("Attach the challan file — stock only goes to IQC once the challan is uploaded");
      return;
    }
    if (!v.validateAll({ challanNumber, challanQuantity })) {
      toast.error("Fix the highlighted field before uploading");
      return;
    }
    if (duplicate) {
      toast.error("This challan number has already been uploaded — change it before continuing");
      return;
    }
    if (stockMismatch || poPiMismatch) {
      const ok = window.confirm(
        `Quantity check:\n${docQtys.map((d) => `${d.label}: ${d.qty}`).join("\n")}\n` +
          `Received earlier: ${priorTotal}\nEntered now: ${enteredTotal}\nTotal received: ${receivedTotal}\n` +
          (pendingQty != null && pendingQty > 0 ? `Still pending: ${pendingQty}\n` : "") +
          "\nFinish anyway? The PO/PI will be left OPEN until the full quantity is received."
      );
      if (!ok) return;
    }

    setSubmitting(true);
    try {
      if (stockMismatch || poPiMismatch) {
        api
          .post("/stock-entries/report-mismatch", {
            purchaseOrder: purchaseOrder?._id || null,
            poQty,
            piQty,
            previouslyReceived: priorTotal,
            enteredNow: enteredTotal,
            totalReceived: receivedTotal,
          })
          .catch(() => {});
      }

      const fd = new FormData();
      fd.append("vendor", vendor._id);
      if (sessionId) fd.append("receivingSession", sessionId);
      if (purchaseOrder?._id) fd.append("purchaseOrder", purchaseOrder._id);
      fd.append("challanNumber", challanNumber.trim());
      if (challanDate) fd.append("challanDate", challanDate);
      if (challanQuantity !== "") fd.append("quantity", challanQuantity);
      fd.append("notes", notes);
      fd.append("document", file);

      const { data } = await api.post("/inward-challans", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Challan uploaded");
      if (data?.iqcPending?.count > 0) {
        toast.success(
          `${data.iqcPending.totalQuantity} unit(s) across ${data.iqcPending.count} line(s) moved to IQC stock — awaiting inspection`
        );
      }
      const rec = data?.reconciliation;
      if (rec?.documentsClosed) toast.success("Quantities matched — PO/PI closed automatically");
      else if (purchaseOrder) toast(rec?.reason || "PO/PI left open", { icon: "⚠️" });

      onUploaded();
    } catch (err) {
      toast.error(err.response?.data?.message || "Upload failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Step 5 · Challan</CardTitle>
        <CardDescription>
          Upload the delivery challan for this delivery from <strong>{vendor.companyName}</strong> and finish the
          stock entry. The lines entered move into <strong>IQC stock</strong> once the challan is uploaded; they are
          then inspected from the Parts master (MISC stock → IQC stock) and reach main stock once accepted. The
          challan is filed under <strong>Documents → Challans</strong>. If it hasn't arrived yet, use{" "}
          <strong>Save &amp; exit</strong> below and come back later.
        </CardDescription>
      </CardHeader>

      {(entriesLoading || sessionEntries.length > 0) && (
        <CardContent className="pt-0 space-y-2">
          <Label className="text-xs text-muted-foreground">
            Stock entered for this delivery
            {sessionEntries.length > 0
              ? ` (${sessionEntries.length} ${sessionEntries.length === 1 ? "line" : "lines"})`
              : ""}
          </Label>
          {entriesLoading && sessionEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">Loading entered stock…</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Part no." sortKey="partNo" sort={sort} onSort={toggle} className="w-[150px]" />
                  <SortableHead label="Description" sortKey="description" sort={sort} onSort={toggle} />
                  <SortableHead label="Qty" sortKey="qty" sort={sort} onSort={toggle} className="w-[110px]" align="right" />
                  <TableHead className="w-[90px] text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sortedEntries.map((e) => {
                  const editable = !e.stockApplied && e._id;
                  const isEditing = editingId === e._id;
                  const isBusy = rowBusyId === e._id;
                  return (
                    <TableRow key={e._id}>
                      <TableCell className="font-mono text-xs">{e.part?.ttUniquePartNumber}</TableCell>
                      <TableCell className="truncate max-w-0" title={e.part?.itemDescription}>
                        {e.part?.itemDescription}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {isEditing ? (
                          <Input
                            autoFocus
                            type="number"
                            min="0.001"
                            step="any"
                            value={editValue}
                            onChange={(ev) => setEditValue(ev.target.value)}
                            className="h-7 w-20 ml-auto px-1.5 text-right text-xs"
                            disabled={isBusy}
                          />
                        ) : (
                          `+${e.quantityReceived}`
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {!editable ? null : isEditing ? (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleEditEntryQty(e, editValue)}
                              disabled={isBusy}
                              className="text-emerald-600 hover:text-emerald-700 disabled:opacity-50"
                              title="Save"
                            >
                              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              disabled={isBusy}
                              className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                              title="Cancel"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(e._id);
                                setEditValue(String(e.quantityReceived));
                              }}
                              className="text-muted-foreground hover:text-foreground"
                              title="Edit quantity"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEntry(e)}
                              disabled={isBusy}
                              className="text-destructive hover:text-destructive/80 disabled:opacity-50"
                              title="Remove entry"
                            >
                              {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      )}

      <form onSubmit={handleSubmit}>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label>Challan number</Label>
            <Input
              value={challanNumber}
              onChange={(e) => setChallanNumber(e.target.value)}
              onBlur={() => v.handleBlur("challanNumber", challanNumber, { challanNumber, challanQuantity })}
              placeholder="DC-2026-0142"
              className={duplicate ? "border-red-400 focus-visible:ring-red-400" : undefined}
            />
            <FieldError error={v.fieldError("challanNumber")} />
            {checkingDuplicate && !duplicate && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                Checking for a duplicate…
              </p>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Challan date</Label>
            <Input type="date" value={challanDate} onChange={(e) => setChallanDate(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Total quantity on the challan</Label>
            <Input
              type="number"
              min="0"
              value={challanQuantity}
              onChange={(e) => setChallanQuantity(e.target.value)}
              onBlur={() => v.handleBlur("challanQuantity", challanQuantity, { challanNumber, challanQuantity })}
              placeholder={String(receivedTotal || "")}
            />
            <FieldError error={v.fieldError("challanQuantity")} />
          </div>
          <div className="space-y-1.5">
            <Label>File</Label>
            <Input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label>Notes (optional)</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>

          {duplicate && (
            <div className="sm:col-span-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-red-600" />
                <div className="space-y-1">
                  <p className="font-medium">
                    Challan {duplicate.challanNumber} has already been uploaded for {vendor?.companyName || "this vendor"}
                    {duplicate.challanDate
                      ? ` on ${new Date(duplicate.challanDate).toLocaleDateString("en-IN")}`
                      : ""}
                    .
                  </p>
                  <p className="text-xs">Change the challan number above before continuing.</p>
                </div>
              </div>
            </div>
          )}

          {purchaseOrder && (
            <div
              className={
                "sm:col-span-2 rounded-md border p-3 text-sm " +
                (docQtys.length === 0
                  ? "border-border"
                  : willClose
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                  : "border-amber-300 bg-amber-50 text-amber-900")
              }
            >
              <div className="flex items-start gap-2">
                {docQtys.length > 0 &&
                  (willClose ? (
                    <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
                  ))}
                <div className="space-y-1">
                  <p className="font-medium">
                    Total received against this PO/PI: {receivedTotal}
                    {docQtys.map((d) => ` · ${d.label}: ${d.qty}`)}
                    {chQty != null ? ` · Challan: ${chQty}` : ""}
                  </p>
                  {priorTotal > 0 && <p className="text-xs">Includes receipts booked on earlier days for the same PO/PI.</p>}
                  <p className="text-xs">
                    {docQtys.length === 0
                      ? "No quantity recorded on the PO/PI — they will stay open."
                      : willClose
                      ? "All quantities match — the PO and PI will be closed when you upload."
                      : pendingQty != null && pendingQty > 0
                      ? `${pendingQty} still pending — the PO and PI stay open so the balance can be received later.`
                      : "Quantities don't match — the PO and PI will stay open so the difference can be settled."}
                  </p>
                </div>
              </div>
            </div>
          )}
        </CardContent>
        <CardFooter className="justify-between">
          <Button type="button" variant="outline" onClick={onBack} disabled={submitting}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to stock entry
          </Button>
          <Button
            type="submit"
            disabled={submitting || !file || !!duplicate}
            title={duplicate ? "Change the challan number to continue" : !file ? "Attach the challan file to finish" : undefined}
          >
            <CheckCircle2 className="h-4 w-4 mr-2" />
            {submitting ? "Uploading..." : "Finish stock entry"}
          </Button>
        </CardFooter>
      </form>
    </Card>
  );
}