import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useNavigate, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import api from "@/lib/api";
import { fileKind } from "@/lib/filePreview";
import WordPreview from "@/components/WordPreview";
import { useAuth } from "@/lib/auth";
import { SortableHead, useSort } from "@/components/SortableHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import FamilySelect from "@/components/ui/FamilySelect";
import FamilyNumberCell from "@/components/FamilyNumberCell";
import FamilyDocumentViewer from "@/components/FamilyDocumentViewer";
import { useFamilyRows } from "@/lib/useFamilyRows";
import {
  FileText,
  FileSpreadsheet,
  Receipt,
  Truck,
  Download,
  Lock,
  LockOpen,
  Upload,
  Search,
  Boxes,
  Sparkles,
  RefreshCw,
  Trash2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

const API_ORIGIN = (api?.defaults?.baseURL || "").replace(/\/api\/?$/, "");
const fileUrl = (u) => (!u ? "#" : /^https?:\/\//i.test(u) ? u : `${API_ORIGIN}${u}`);

// Parts have evolved: older records carry ttUniquePartNumber /
// manufacturerPartNumber / itemDescription, newer UI used partNumber /
// description. Read every known alias so old entries never render blank.
const partNumberOf = (part) =>
  part?.ttUniquePartNumber ||
  part?.partNumber ||
  part?.manufacturerPartNumber ||
  "—";

const partDescriptionOf = (part) =>
  part?.itemDescription || part?.description || part?.name || "—";

// Whether a file can be shown in an <iframe> preview — practically just
// PDFs (Cloudinary can also hold the odd image/doc, which fall back to a
// plain "open in a new tab" link instead of an inline preview).
const isPdfFile = (invoice) =>
  /\.pdf(\?|$)/i.test(invoice?.documentUrl || "") ||
  /\.pdf$/i.test(invoice?.originalFileName || "");

// Word (.docx) invoices are read too (their text is sent to the AI). Older
// uploads have no extension in the stored URL, so the file name is checked.
const isDocxFile = (invoice) =>
  /\.docx(\?|$)/i.test(invoice?.documentUrl || "") || /\.docx$/i.test(invoice?.originalFileName || "");

const fmtDate = (d) => {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return "—";
  }
};

const fmtAmount = (n) =>
  Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const TABS = [
  { key: "po", label: "Purchase orders", icon: FileText },
  { key: "pi", label: "Proforma invoices", icon: FileSpreadsheet },
  { key: "tax", label: "Tax invoices", icon: Receipt },
  { key: "challan", label: "Challans", icon: Truck },
];

function StatusPill({ status }) {
  const closed = status === "closed";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
        closed ? "bg-slate-200 text-slate-700" : "bg-emerald-100 text-emerald-700"
      }`}
    >
      {closed ? "Closed" : "Open"}
    </span>
  );
}

function StatusFilter({ value, onChange }) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-9 rounded-md border border-input bg-white px-3 text-sm"
    >
      <option value="">All statuses</option>
      <option value="open">Open</option>
      <option value="closed">Closed</option>
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* PO / vendor-PI table (both come from the PurchaseOrder collection)  */
/* ------------------------------------------------------------------ */
function DocumentTable({ documentType, emptyLabel, defaultStatus = "" }) {
  const [rows, setRows] = useState([]);
  const sort = useSort();
  const sortedRows = sort.apply(rows, {
    documentNumber: (r) => r.documentNumber,
    vendor: (r) => r.vendor?.companyName || r.vendor?.name,
    received: (r) => {
      const d = r.receivedDate || r.createdAt;
      return d ? new Date(d).getTime() : null;
    },
    status: (r) => r.lifecycleStatus,
  });
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(defaultStatus);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);
  const fam = useFamilyRows(sortedRows, (r) => r.documentNumber, { expandAll: !!search.trim() });
  const [viewing, setViewing] = useState(null); // { id, members }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/purchase-orders", {
        params: {
          documentType,
          lifecycleStatus: status || undefined,
          search: search.trim() || undefined,
        },
      });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [documentType, status, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const toggle = async (row) => {
    const next = row.lifecycleStatus === "closed" ? "open" : "closed";
    setBusyId(row._id);
    try {
      await api.patch(`/purchase-orders/${row._id}/lifecycle`, { lifecycleStatus: next });
      toast.success(next === "closed" ? "Marked as closed" : "Re-opened");
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not update status");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search by document number, vendor or GSTIN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <StatusFilter value={status} onChange={setStatus} />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
<SortableHead label="Document no." sortKey="documentNumber" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Vendor" sortKey="vendor" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Received" sortKey="received" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  {status === "open"
                    ? `No open ${documentType === "Purchase Order" ? "purchase orders" : "documents"} — pick "All statuses" or "Closed" in the filter to see the rest.`
                    : emptyLabel}
                </td>
              </tr>
            ) : (
              fam.rows.map(({ row, ...entry }) => (
                <tr key={row._id} className={`cursor-pointer hover:bg-accent/40 ${entry.depth ? "border-t bg-muted/20" : "border-t"}`} onClick={() => setViewing({ id: row._id, members: entry.members })} title="Click to view this document here">
                  <td className="px-3 py-2 font-medium"><FamilyNumberCell entry={entry} onToggle={fam.toggle}>{row.documentNumber || "—"}</FamilyNumberCell></td>
                  <td className="px-3 py-2">{row.vendor?.companyName || row.vendor?.name || "—"}</td>
                  <td className="px-3 py-2">{fmtDate(row.receivedDate || row.createdAt)}</td>
                  <td className="px-3 py-2">
                    <StatusPill status={row.lifecycleStatus} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm" asChild>
                        <a href={fileUrl(row.documentUrl)} target="_blank" rel="noreferrer">
                          <Download className="mr-1 h-4 w-4" /> File
                        </a>
                      </Button>
                      <Button
                        variant={row.lifecycleStatus === "closed" ? "secondary" : "default"}
                        size="sm"
                        disabled={busyId === row._id}
                        onClick={() => toggle(row)}
                      >
                        {row.lifecycleStatus === "closed" ? (
                          <>
                            <LockOpen className="mr-1 h-4 w-4" /> Re-open
                          </>
                        ) : (
                          <>
                            <Lock className="mr-1 h-4 w-4" /> Close
                          </>
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {viewing && (
        <FamilyDocumentViewer
          open
          onClose={() => setViewing(null)}
          kind="upload"
          describe={(r) => `${r.vendor?.companyName || r.vendor?.name || "Vendor"} · ${fmtDate(r.receivedDate || r.createdAt)}${r.lifecycleStatus ? ` · ${r.lifecycleStatus === "closed" ? "Closed" : "Open"}` : ""}`}
          members={viewing.members}
          startId={viewing.id}
          numberOf={(r) => r.documentNumber}
          title="Document"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Generated POs (raised by TISPL in the PO Generator)                 */
/* ------------------------------------------------------------------ */
function GeneratedPoTable({ defaultStatus = "open" }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(defaultStatus);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/po-generator", {
        params: { status: status || undefined },
      });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    load();
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        String(r.voucherNo || "").toLowerCase().includes(q) ||
        String(r.supplierName || "").toLowerCase().includes(q) ||
        String(r.supplierGSTIN || "").toLowerCase().includes(q),
    );
  }, [rows, search]);

  const sort = useSort();
  const sortedVisible = sort.apply(visible, {
    voucherNo: (r) => r.voucherNo,
    supplier: (r) => r.supplierName,
    date: (r) => (r.voucherDate ? new Date(r.voucherDate).getTime() : null),
    total: (r) => Number(r.totalAmount),
    status: (r) => r.status,
  });
  const fam = useFamilyRows(sortedVisible, (r) => r.voucherNo, { expandAll: !!search.trim() });
  const [viewing, setViewing] = useState(null); // { id, members }

  const toggle = async (row) => {
    const next = row.status === "closed" ? "open" : "closed";
    setBusyId(row._id);
    try {
      await api.patch(`/po-generator/${row._id}/status`, { status: next });
      toast.success(next === "closed" ? "PO closed" : "PO re-opened");
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not update status");
    } finally {
      setBusyId(null);
    }
  };

  const download = async (row) => {
    try {
      const res = await api.get(`/po-generator/${row._id}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(row.voucherNo || "PO").replace(/[^a-z0-9]+/gi, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not download the PO");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search by PO number, supplier or GSTIN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <StatusFilter value={status} onChange={setStatus} />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
<SortableHead label="PO no." sortKey="voucherNo" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Supplier" sortKey="supplier" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Date" sortKey="date" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Total" sortKey="total" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" align="right" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : visible.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  {status === "open"
                    ? 'No open purchase orders — pick "All statuses" or "Closed" in the filter to see the rest.'
                    : "No purchase orders generated yet."}
                </td>
              </tr>
            ) : (
              fam.rows.map(({ row, ...entry }, i) => (
                <tr key={row._id} className={`cursor-pointer hover:bg-accent/40 ${entry.depth ? "border-t bg-muted/20" : i % 2 ? "border-t bg-muted/30" : "border-t"}`} onClick={() => setViewing({ id: row._id, members: entry.members })} title="Click to view this document here">
                  <td className="px-3 py-1.5 font-medium"><FamilyNumberCell entry={entry} onToggle={fam.toggle}>{row.voucherNo}</FamilyNumberCell></td>
                  <td className="px-3 py-1.5">{row.supplierName || "—"}</td>
                  <td className="px-3 py-1.5">{fmtDate(row.voucherDate)}</td>
                  <td className="px-3 py-1.5 text-right">₹ {fmtAmount(row.totalAmount)}</td>
                  <td className="px-3 py-1.5">
                    <StatusPill status={row.status} />
                  </td>
                  <td className="px-3 py-1.5">
                    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm" onClick={() => download(row)}>
                        <Download className="mr-1 h-4 w-4" /> PDF
                      </Button>
                      <Button
                        variant={row.status === "closed" ? "secondary" : "default"}
                        size="sm"
                        disabled={busyId === row._id}
                        onClick={() => toggle(row)}
                      >
                        {row.status === "closed" ? (
                          <>
                            <LockOpen className="mr-1 h-4 w-4" /> Re-open
                          </>
                        ) : (
                          <>
                            <Lock className="mr-1 h-4 w-4" /> Close
                          </>
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {viewing && (
        <FamilyDocumentViewer
          open
          onClose={() => setViewing(null)}
          kind="po"
          describe={(r) => `${r.supplierName || "Supplier"} · ${fmtDate(r.voucherDate)}${r.status ? ` · ${r.status === "closed" ? "Closed" : "Open"}` : ""}`}
          members={viewing.members}
          startId={viewing.id}
          numberOf={(r) => r.voucherNo}
          title="Purchase order"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Generated PIs (issued by TISPL)                                     */
/* ------------------------------------------------------------------ */
function GeneratedPiTable() {
  const [rows, setRows] = useState([]);
  const sort = useSort();
  const sortedRows = sort.apply(rows, {
    invoiceNo: (r) => r.invoiceNo,
    buyer: (r) => r.buyerName,
    date: (r) => (r.invoiceDate ? new Date(r.invoiceDate).getTime() : null),
    total: (r) => Number(r.totalAmount),
    status: (r) => r.status,
  });
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);
  const fam = useFamilyRows(sortedRows, (r) => r.invoiceNo, { expandAll: !!search.trim() });
  const [viewing, setViewing] = useState(null); // { id, members }

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/pi-generator", {
        params: { status: status || undefined, search: search.trim() || undefined },
      });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const toggle = async (row) => {
    const next = row.status === "closed" ? "open" : "closed";
    setBusyId(row._id);
    try {
      await api.patch(`/pi-generator/${row._id}/status`, { status: next });
      toast.success(next === "closed" ? "PI closed" : "PI re-opened");
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not update status");
    } finally {
      setBusyId(null);
    }
  };

  const download = async (row) => {
    try {
      const res = await api.get(`/pi-generator/${row._id}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(row.invoiceNo || "PI").replace(/[^a-z0-9]+/gi, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Could not download the PI");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search by PI number, buyer or GSTIN"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <StatusFilter value={status} onChange={setStatus} />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
<SortableHead label="PI no." sortKey="invoiceNo" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Buyer" sortKey="buyer" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Date" sortKey="date" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Total" sortKey="total" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" align="right" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  No proforma invoices generated yet.
                </td>
              </tr>
            ) : (
              fam.rows.map(({ row, ...entry }) => (
                <tr key={row._id} className={`cursor-pointer hover:bg-accent/40 ${entry.depth ? "border-t bg-muted/20" : "border-t"}`} onClick={() => setViewing({ id: row._id, members: entry.members })} title="Click to view this document here">
                  <td className="px-3 py-2 font-medium"><FamilyNumberCell entry={entry} onToggle={fam.toggle}>{row.invoiceNo}</FamilyNumberCell></td>
                  <td className="px-3 py-2">{row.buyerName}</td>
                  <td className="px-3 py-2">{fmtDate(row.invoiceDate)}</td>
                  <td className="px-3 py-2 text-right">₹ {fmtAmount(row.totalAmount)}</td>
                  <td className="px-3 py-2">
                    <StatusPill status={row.status} />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm" onClick={() => download(row)}>
                        <Download className="mr-1 h-4 w-4" /> PDF
                      </Button>
                      <Button
                        variant={row.status === "closed" ? "secondary" : "default"}
                        size="sm"
                        disabled={busyId === row._id}
                        onClick={() => toggle(row)}
                      >
                        {row.status === "closed" ? (
                          <>
                            <LockOpen className="mr-1 h-4 w-4" /> Re-open
                          </>
                        ) : (
                          <>
                            <Lock className="mr-1 h-4 w-4" /> Close
                          </>
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {viewing && (
        <FamilyDocumentViewer
          open
          onClose={() => setViewing(null)}
          kind="pi"
          describe={(r) => `${r.buyerName || "Buyer"} · ${fmtDate(r.invoiceDate)}${r.status ? ` · ${r.status === "closed" ? "Closed" : "Open"}` : ""}`}
          members={viewing.members}
          startId={viewing.id}
          numberOf={(r) => r.invoiceNo}
          title="Proforma invoice"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tax invoices generated by us (Tax invoice generator) for buyers      */
function GeneratedTaxInvoiceTable({ openId, onOpened, returnTo, onReturn }) {
  const [rows, setRows] = useState([]);
  const sort = useSort();
  const sortedRows = sort.apply(rows, {
    invoiceNo: (r) => r.invoiceNo,
    buyer: (r) => r.buyer?.name || r.consignee?.name,
    date: (r) => (r.invoiceDate ? new Date(r.invoiceDate).getTime() : null),
    total: (r) => Number(r.totalAmount),
    status: (r) => r.status,
  });
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [viewing, setViewing] = useState(null); // { id, members }
  // True when the viewer was opened by a deep link (e.g. Part history) —
  // closing it then goes back to where the user came from.
  const deepLinkedRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/tax-invoice-generator", {
        params: { status: status || undefined, q: search.trim() || undefined },
      });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // Deep link: /documents?tab=tax&generatedId=<id> opens that invoice straight away.
  useEffect(() => {
    if (!openId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data } = await api.get(`/tax-invoice-generator/${openId}`);
        if (cancelled) return;
        deepLinkedRef.current = true;
        setViewing({ id: data._id, members: [data] });
      } catch {
        if (!cancelled) toast.error("Could not open that tax invoice");
      } finally {
        if (!cancelled) onOpened?.();
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const toggle = async (row) => {
    const next = row.status === "closed" ? "open" : "closed";
    setBusyId(row._id);
    try {
      await api.patch(`/tax-invoice-generator/${row._id}/status`, { status: next });
      toast.success(next === "closed" ? "Tax invoice closed" : "Tax invoice re-opened");
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not update status");
    } finally {
      setBusyId(null);
    }
  };

  const download = async (row) => {
    try {
      const res = await api.get(`/tax-invoice-generator/${row._id}/download`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(row.invoiceNo || "TAX_INVOICE").replace(/[^a-z0-9]+/gi, "_")}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not download the tax invoice");
    }
  };

  const approvalLabel = (s) =>
    s === "rejected" ? "Rejected" : s && s !== "approved" ? "Awaiting approval" : "";

  const headCls =
    "h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search by invoice number, buyer or order number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <StatusFilter value={status} onChange={setStatus} />
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <SortableHead label="Invoice no." sortKey="invoiceNo" sort={sort.sort} onSort={sort.toggle} className={headCls} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Buyer" sortKey="buyer" sort={sort.sort} onSort={sort.toggle} className={headCls} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Date" sortKey="date" sort={sort.sort} onSort={sort.toggle} className={headCls} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Total" sortKey="total" sort={sort.sort} onSort={sort.toggle} className={headCls} buttonClassName="normal-case tracking-normal" align="right" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className={headCls} buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  No tax invoices generated yet.
                </td>
              </tr>
            ) : (
              sortedRows.map((row) => (
                <tr
                  key={row._id}
                  className="cursor-pointer border-t hover:bg-accent/40"
                  onClick={() => setViewing({ id: row._id, members: [row] })}
                  title="Click to view this document here"
                >
                  <td className="px-3 py-2 font-medium">{row.invoiceNo}</td>
                  <td className="px-3 py-2">{row.buyer?.name || row.consignee?.name || "—"}</td>
                  <td className="px-3 py-2">{fmtDate(row.invoiceDate)}</td>
                  <td className="px-3 py-2 text-right">₹ {fmtAmount(row.totalAmount)}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusPill status={row.status} />
                      {approvalLabel(row.approvalStatus) && (
                        <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                          {approvalLabel(row.approvalStatus)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                      <Button variant="outline" size="sm" onClick={() => download(row)}>
                        <Download className="mr-1 h-4 w-4" /> PDF
                      </Button>
                      <Button
                        variant={row.status === "closed" ? "secondary" : "default"}
                        size="sm"
                        disabled={busyId === row._id}
                        onClick={() => toggle(row)}
                      >
                        {row.status === "closed" ? (
                          <>
                            <LockOpen className="mr-1 h-4 w-4" /> Re-open
                          </>
                        ) : (
                          <>
                            <Lock className="mr-1 h-4 w-4" /> Close
                          </>
                        )}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {viewing && (
        <FamilyDocumentViewer
          open
          onClose={() => {
            setViewing(null);
            if (deepLinkedRef.current && returnTo) {
              deepLinkedRef.current = false;
              onReturn?.();
            }
          }}
          kind="taxinv"
          describe={(r) =>
            `${r.buyer?.name || r.consignee?.name || "Buyer"} · ${fmtDate(r.invoiceDate)}${
              r.status ? ` · ${r.status === "closed" ? "Closed" : "Open"}` : ""
            }`
          }
          members={viewing.members}
          startId={viewing.id}
          numberOf={(r) => r.invoiceNo}
          title="Tax invoice"
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tax invoices — uploaded against an OPEN PO / PI picked from a list  */
/* ------------------------------------------------------------------ */
/* Side-by-side comparison for one tax invoice: the invoice file itself
   (as uploaded, previewed inline for PDFs) on the left, and every stock
   entry actually booked against it on the right — so what the paperwork
   says and what was physically entered can be checked against each other
   without switching screens. */
// Score → badge color. >=85 clean match, 60-84 worth a glance, <60 flagged.
function ScoreBadge({ score }) {
  const cls =
    score >= 85
      ? "bg-emerald-100 text-emerald-700"
      : score >= 60
      ? "bg-amber-100 text-amber-800"
      : "bg-red-100 text-red-700";
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{score}%</span>;
}

// Group rows by the invoice page they were read from. Pages ascending, rows
// without a recorded page (extractions cached before page tracking) last;
// inside a page, rows keep the invoice's own S.N. order.
const groupRowsByPage = (rows, pageOf, orderOf) => {
  const map = new Map();
  for (const r of rows) {
    const pg = pageOf(r) ?? null;
    if (!map.has(pg)) map.set(pg, []);
    map.get(pg).push(r);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a == null) - (b == null) || a - b)
    .map(([page, items]) => ({ page, items: items.sort((x, y) => orderOf(x) - orderOf(y)) }));
};

// Banner row that starts each page's block of lines.
function PageGroupRow({ page, label, stats, colSpan }) {
  const title = label || (page == null ? "Page not recorded" : `Page ${page}`);
  return (
    <TableRow className="!bg-secondary hover:!bg-secondary">
      <TableCell colSpan={colSpan} className="py-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <span className="font-display font-semibold uppercase tracking-wide">{title}</span>
          {stats && (
            <span className="text-muted-foreground">
              {stats.total} invoice line{stats.total === 1 ? "" : "s"} · {stats.matched} matched
            </span>
          )}
          {stats?.differ > 0 && <span className="font-medium text-amber-700">{stats.differ} differ</span>}
          {stats?.notEntered > 0 && <span className="font-medium text-red-700">{stats.notEntered} not entered</span>}
        </div>
      </TableCell>
    </TableRow>
  );
}

const pageChipCls = (active) =>
  `inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-secondary"
  }`;

// Price of the material as entered for this delivery. Falls back to the part
// master's registered price for older entries that have no price of their own.
const entryPriceOf = (e) => {
  const v = e?.price ?? e?.part?.price;
  return v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
};
const fmtEntryMoney = (n) =>
  n == null ? "—" : Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function InvoiceStockDialog({ invoice, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const [matchData, setMatchData] = useState(null);
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState(null);
  const [activeTab, setActiveTab] = useState("matched");
  const [pageFilter, setPageFilter] = useState("all");
  const matchedSort = useSort();
  const diffSort = useSort();
  const entriesSort = useSort();

  useEffect(() => {
    if (!invoice?._id) return;
    let cancelled = false;
    setLoading(true);
    setData(null);
    api
      .get(`/tax-invoices/${invoice._id}/stock-entries`)
      .then((r) => !cancelled && setData(r.data))
      .catch(() => !cancelled && setData({ entries: [], totalQuantity: 0, linkedDocuments: [] }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [invoice?._id]);

  const entries = data?.entries || [];
  const fileHref = fileUrl(invoice?.documentUrl);
  // Whether the invoice file can be read by AI for the Matched / Differences tabs.
  const canPreview = isPdfFile(invoice) || isDocxFile(invoice);
  const isWord = fileKind(invoice) === "word";

  // "Imply" the match automatically as soon as the dialog opens for a PDF
  // invoice — no button to click first. runMatch(true) re-reads the PDF
  // and re-runs matching from scratch (the "Re-analyze" action); the
  // initial call lets the backend reuse its cached line-item read.
  const runMatch = useCallback(
    (refresh = false) => {
      if (!invoice?._id || !canPreview) return;
      setMatchLoading(true);
      setMatchError(null);
      api
        .get(`/tax-invoices/${invoice._id}/line-match`, { params: refresh ? { refresh: true } : {} })
        .then((r) => {
          setMatchData(r.data);
          if (refresh) toast.success("Extraction regenerated from the invoice file");
        })
        .catch((err) => {
          setMatchData(null);
          const msg = err.response?.data?.message || "Couldn't match the invoice's line items";
          setMatchError(msg);
          if (refresh) toast.error(msg);
        })
        .finally(() => setMatchLoading(false));
    },
    [invoice?._id, canPreview]
  );

  useEffect(() => {
    setMatchData(null);
    setMatchError(null);
    setPageFilter("all");
    setActiveTab(canPreview ? "matched" : "entered");
    if (invoice?._id && canPreview) runMatch(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoice?._id]);

  const matches = matchData?.matches || [];
  const unmatchedInvoiceLines = matchData?.unmatchedInvoiceLines || [];
  const unmatchedStockEntries = matchData?.unmatchedStockEntries || [];
  const mismatchedMatches = matches.filter((m) => (m.differences || []).length > 0);
  const differenceCount = unmatchedInvoiceLines.length + unmatchedStockEntries.length + mismatchedMatches.length;
  const overallScore = matches.length
    ? Math.round(matches.reduce((sum, m) => sum + m.score, 0) / matches.length)
    : null;

  // ---- page-wise segregation --------------------------------------------
  const allLines = matchData?.lines || [];
  const lineOrder = new Map(allLines.map((l, i) => [l._id, i]));
  const orderOf = (line) => lineOrder.get(line?._id) ?? Number.MAX_SAFE_INTEGER;
  const pageNumbers = [...new Set(allLines.map((l) => l.page).filter((pg) => pg != null))].sort((a, b) => a - b);
  const hasPages = pageNumbers.length > 0;
  const activeFilter = pageNumbers.includes(pageFilter) ? pageFilter : "all";
  const showPage = (pg) => activeFilter === "all" || pg === activeFilter;

  const pageStats = {};
  const statsFor = (pg) => {
    const key = pg ?? "none";
    if (!pageStats[key]) pageStats[key] = { total: 0, matched: 0, differ: 0, notEntered: 0 };
    return pageStats[key];
  };
  allLines.forEach((l) => (statsFor(l.page).total += 1));
  matches.forEach((m) => {
    const st = statsFor(m.invoiceLine.page);
    st.matched += 1;
    if ((m.differences || []).length > 0) st.differ += 1;
  });
  unmatchedInvoiceLines.forEach((l) => (statsFor(l.page).notEntered += 1));

  const matchedGroups = groupRowsByPage(
    matches.filter((m) => showPage(m.invoiceLine.page ?? null)),
    (m) => m.invoiceLine.page,
    (m) => orderOf(m.invoiceLine)
  );
  const diffRows = [
    ...mismatchedMatches.map((m) => ({ kind: "mismatch", page: m.invoiceLine.page ?? null, line: m.invoiceLine, m })),
    ...unmatchedInvoiceLines.map((l) => ({ kind: "notEntered", page: l.page ?? null, line: l })),
  ];
  const diffGroups = groupRowsByPage(
    diffRows.filter((r) => showPage(r.page)),
    (r) => r.page,
    (r) => orderOf(r.line)
  );
  const showStockOnly = activeFilter === "all" && unmatchedStockEntries.length > 0;

  // Column sorting happens inside each page group, so the page order stays put.
  const matchedGetters = {
    invoiceItem: (m) => m.invoiceLine.description || m.invoiceLine.partNumber,
    entered: (m) => partDescriptionOf(m.stockEntry.part),
    invQty: (m) => (m.invoiceLine.quantity == null ? null : Number(m.invoiceLine.quantity)),
    entQty: (m) => Number(m.stockEntry.quantityReceived),
    invPrice: (m) => (m.invoiceLine.unitPrice == null ? null : Number(m.invoiceLine.unitPrice)),
    regPrice: (m) => entryPriceOf(m.stockEntry),
    score: (m) => (m.score == null ? null : Number(m.score)),
  };
  const diffGetters = {
    status: (r) => (r.kind === "notEntered" ? "Not entered" : "Doesn't fully agree"),
    item: (r) =>
      r.kind === "notEntered"
        ? r.line.description || r.line.partNumber
        : r.m.invoiceLine.description,
    invQty: (r) => {
      const q = r.kind === "notEntered" ? r.line.quantity : r.m.invoiceLine.quantity;
      return q == null ? null : Number(q);
    },
    entQty: (r) => (r.kind === "notEntered" ? null : Number(r.m.stockEntry.quantityReceived)),
    detail: (r) =>
      r.kind === "notEntered" ? "On the invoice, but nothing was entered" : (r.m.differences || []).map((d) => d.field).join(", "),
  };
  const entryGetters = {
    partNo: (e) => partNumberOf(e.part),
    description: (e) => partDescriptionOf(e.part),
    qty: (e) => Number(e.quantityReceived),
    price: (e) => entryPriceOf(e),
    amount: (e) => {
      const pr = entryPriceOf(e);
      return pr == null ? null : pr * (Number(e.quantityReceived) || 0);
    },
    type: (e) => e.matchType,
    batch: (e) => e.batchCode,
    bookedOn: (e) => (e.createdAt ? new Date(e.createdAt).getTime() : null),
  };

  const renderDiffRow = (r, idx) => {
    if (r.kind === "notEntered") {
      const l = r.line;
      return (
        <TableRow key={`inv-only-${idx}`}>
          <TableCell className="align-top">
            <Badge variant="destructive">Not entered</Badge>
          </TableCell>
          <TableCell className="align-top">
            <div className="font-medium">{l.description || l.partNumber || "Unnamed line"}</div>
            {l.partNumber && l.description && <div className="text-xs text-muted-foreground">{l.partNumber}</div>}
          </TableCell>
          <TableCell className="text-right align-top">{l.quantity ?? "—"}</TableCell>
          <TableCell className="text-right align-top text-muted-foreground">—</TableCell>
          <TableCell className="align-top text-xs text-muted-foreground">
            On the invoice, but nothing was entered for it
          </TableCell>
        </TableRow>
      );
    }
    const m = r.m;
    const qtyDiff = m.differences.find((d) => d.field === "quantity");
    const partDiff = m.differences.find((d) => d.field === "partNumber");
    const priceDiff = m.differences.find((d) => d.field === "price");
    const detailParts = [];
    if (partDiff) {
      detailParts.push(`Part no. — invoice: ${partDiff.invoiceValue || "—"}, registered: ${partDiff.enteredValue || "—"}`);
    }
    if (priceDiff) {
      detailParts.push(`Price — invoice: ${priceDiff.invoiceValue ?? "—"}, registered: ${priceDiff.enteredValue ?? "—"}`);
    }
    if (detailParts.length === 0 && qtyDiff) detailParts.push("Quantity doesn't match");
    return (
      <TableRow key={`mismatch-${idx}`}>
        <TableCell className="align-top">
          <Badge variant="warning">Doesn't fully agree</Badge>
        </TableCell>
        <TableCell className="align-top">
          <div className="font-medium">{m.invoiceLine.description || "—"}</div>
          {m.invoiceLine.partNumber && <div className="text-xs text-muted-foreground">{m.invoiceLine.partNumber}</div>}
        </TableCell>
        <TableCell className="text-right align-top font-semibold text-amber-700">
          {qtyDiff ? qtyDiff.invoiceValue ?? "—" : m.invoiceLine.quantity ?? "—"}
        </TableCell>
        <TableCell className="text-right align-top font-semibold text-amber-700">
          {qtyDiff ? qtyDiff.enteredValue ?? "—" : m.stockEntry.quantityReceived}
        </TableCell>
        <TableCell className="align-top text-xs text-muted-foreground">{detailParts.join("; ")}</TableCell>
      </TableRow>
    );
  };

  return (
    <Dialog open={!!invoice} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[99vh] w-[99vw] max-w-none flex-col overflow-hidden p-0">
        <DialogHeader className="shrink-0 border-b border-border px-6 py-4">
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-4 w-4" />
            {invoice?.invoiceNumber || "Tax invoice"} — invoice vs. material entered
          </DialogTitle>
          <DialogDescription>
            {invoice?.vendor?.companyName || invoice?.vendor?.name || "Vendor"} ·{" "}
            {fmtDate(invoice?.invoiceDate || invoice?.createdAt)}
            {invoice?.purchaseOrder
              ? ` · ${invoice.purchaseOrder.documentType} ${invoice.purchaseOrder.documentNumber || ""}`
              : " · no PO / PI linked"}
          </DialogDescription>
        </DialogHeader>

        <div className="grid flex-1 grid-cols-1 gap-0 overflow-hidden lg:grid-cols-[2fr_3fr]">
          {/* Left: the invoice PDF itself, as uploaded */}
          <div className="flex min-h-[45vh] flex-col overflow-hidden border-b border-border lg:min-h-0 lg:border-b-0 lg:border-r">
            <div className="flex shrink-0 items-center justify-between border-b border-border bg-muted/50 px-3 py-2">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <FileText className="h-3.5 w-3.5" />
                Invoice file{invoice?.originalFileName ? ` · ${invoice.originalFileName}` : ""}
              </span>
              <Button variant="outline" size="sm" asChild>
                <a href={fileHref} target="_blank" rel="noreferrer">
                  <Download className="mr-1.5 h-3.5 w-3.5" /> Open
                </a>
              </Button>
            </div>
            <div className="flex-1 overflow-hidden bg-muted/20">
              {isWord ? (
                <WordPreview key={invoice?._id} url={fileHref} name={invoice?.originalFileName} />
              ) : canPreview ? (
                <iframe title="Tax invoice PDF" src={fileHref} className="h-full w-full" />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                  <FileText className="h-8 w-8" />
                  <p>This file type can't be previewed inline.</p>
                  <Button variant="outline" size="sm" asChild>
                    <a href={fileHref} target="_blank" rel="noreferrer">
                      Open in a new tab
                    </a>
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Right: what was actually entered into stock, matched against what the invoice PDF itself says */}
          <div className="flex min-h-[45vh] flex-col overflow-hidden lg:min-h-0">
            <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-1 flex-col overflow-hidden">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/50 px-3 py-2">
                <TabsList>
                  <TabsTrigger value="matched" disabled={!canPreview}>
                    Matched{matches.length ? ` (${matches.length})` : ""}
                  </TabsTrigger>
                  <TabsTrigger value="differences" disabled={!canPreview}>
                    Differences{differenceCount ? ` (${differenceCount})` : ""}
                  </TabsTrigger>
                  <TabsTrigger value="entered">Entered{!loading ? ` (${entries.length})` : ""}</TabsTrigger>
                </TabsList>
                <div className="flex items-center gap-2">
                  {overallScore != null && !matchLoading && <ScoreBadge score={overallScore} />}
                  {!loading && <span className="text-xs font-medium">Total qty: {data?.totalQuantity || 0}</span>}
                  {canPreview && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 px-2"
                      disabled={matchLoading}
                      onClick={() => runMatch(true)}
                      title="Re-read the invoice file with AI and re-run the line-item matching"
                    >
                      <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${matchLoading ? "animate-spin" : ""}`} />
                      {matchLoading ? "Reading…" : "Regenerate extraction"}
                    </Button>
                  )}
                </div>
              </div>

              {/* Page filter — only for the two invoice-based tabs. */}
              {canPreview && !matchLoading && !matchError && (activeTab === "matched" || activeTab === "differences") && (
                hasPages ? (
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1.5">
                    <span className="text-xs text-muted-foreground">Page:</span>
                    <button type="button" className={pageChipCls(activeFilter === "all")} onClick={() => setPageFilter("all")}>
                      All ({allLines.length})
                    </button>
                    {pageNumbers.map((pg) => {
                      const st = pageStats[pg] || { total: 0, differ: 0, notEntered: 0 };
                      const issues = st.differ + st.notEntered;
                      return (
                        <button
                          key={pg}
                          type="button"
                          className={pageChipCls(activeFilter === pg)}
                          onClick={() => setPageFilter(pg)}
                          title={`${st.total} invoice lines on page ${pg}${issues ? ` · ${issues} need attention` : ""}`}
                        >
                          Page {pg} ({st.total})
                          {issues > 0 && (
                            <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">
                              {issues}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : allLines.length > 0 ? (
                  <p className="shrink-0 border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
                    This extraction was saved before page tracking — press “Regenerate extraction” to group the lines
                    page-wise.
                  </p>
                ) : null
              )}

              {/* Matched: each invoice line item (as read from the PDF) paired with the
                  stock entry it best corresponds to, with a correctness score. */}
              <TabsContent value="matched" className="mt-0 flex-1 overflow-y-auto p-3">
                {matchLoading ? (
                  <p className="flex items-center justify-center gap-2 py-6 text-center text-sm text-muted-foreground">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse" /> Reading the invoice & matching line items…
                  </p>
                ) : matchError ? (
                  <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
                    <AlertCircle className="h-5 w-5 text-amber-600" />
                    <p>{matchError}</p>
                    <Button variant="outline" size="sm" onClick={() => runMatch(true)}>
                      Try again
                    </Button>
                  </div>
                ) : matches.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No line items could be matched between the invoice and what was entered.
                  </p>
                ) : (
                  <Table className="table-fixed">
                    <colgroup>
                      <col style={{ width: "26%" }} />
                      <col style={{ width: "26%" }} />
                      <col style={{ width: "9%" }} />
                      <col style={{ width: "9%" }} />
                      <col style={{ width: "10%" }} />
                      <col style={{ width: "10%" }} />
                      <col style={{ width: "10%" }} />
                    </colgroup>
                    <TableHeader className="[&_th]:[overflow-wrap:anywhere]">
                      <TableRow>
                        <SortableHead label="On the invoice" sortKey="invoiceItem" sort={matchedSort.sort} onSort={matchedSort.toggle} />
                        <SortableHead label="Entered as" sortKey="entered" sort={matchedSort.sort} onSort={matchedSort.toggle} />
                        <SortableHead label="Inv. qty" sortKey="invQty" sort={matchedSort.sort} onSort={matchedSort.toggle} align="right" />
                        <SortableHead label="Ent. qty" sortKey="entQty" sort={matchedSort.sort} onSort={matchedSort.toggle} align="right" />
                        <SortableHead label="Inv. price" sortKey="invPrice" sort={matchedSort.sort} onSort={matchedSort.toggle} align="right" />
                        <SortableHead label="Ent. price" sortKey="regPrice" sort={matchedSort.sort} onSort={matchedSort.toggle} align="right" />
                        <SortableHead label="Score" sortKey="score" sort={matchedSort.sort} onSort={matchedSort.toggle} align="right" />
                      </TableRow>
                    </TableHeader>
                    {matchedGroups.length === 0 ? (
                      <TableBody>
                        <TableRow>
                          <TableCell colSpan={7} className="py-4 text-center text-muted-foreground">
                            No matched lines on this page.
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    ) : (
                      matchedGroups.map(({ page, items }) => (
                        <TableBody key={page ?? "none"} className="[&_td]:[overflow-wrap:anywhere]">
                          {hasPages && <PageGroupRow page={page} stats={pageStats[page ?? "none"]} colSpan={7} />}
                          {matchedSort.apply(items, matchedGetters).map((m, idx) => {
                            const invQty = m.invoiceLine.quantity;
                            const entQty = m.stockEntry.quantityReceived;
                            const qtyMismatch = invQty != null && invQty !== entQty;
                            const invPrice = m.invoiceLine.unitPrice;
                            const partPrice = entryPriceOf(m.stockEntry);
                            const priceMismatch =
                              invPrice != null && partPrice != null && Number(invPrice) !== Number(partPrice);
                            return (
                              <TableRow key={`${page ?? "none"}-${idx}`}>
                                <TableCell className="align-top">
                                  <div className="font-medium">{m.invoiceLine.description || "—"}</div>
                                  {m.invoiceLine.partNumber && (
                                    <div className="text-xs text-muted-foreground">{m.invoiceLine.partNumber}</div>
                                  )}
                                </TableCell>
                                <TableCell className="align-top">
                                  <div className="font-medium">{partDescriptionOf(m.stockEntry.part)}</div>
                                  <div className="text-xs text-muted-foreground">{partNumberOf(m.stockEntry.part)}</div>
                                </TableCell>
                                <TableCell
                                  className={`text-right align-top ${qtyMismatch ? "font-semibold text-amber-700" : ""}`}
                                >
                                  {invQty ?? "—"}
                                </TableCell>
                                <TableCell
                                  className={`text-right align-top ${qtyMismatch ? "font-semibold text-amber-700" : ""}`}
                                >
                                  {entQty}
                                </TableCell>
                                <TableCell
                                  className={`text-right align-top ${priceMismatch ? "font-semibold text-amber-700" : ""}`}
                                >
                                  {invPrice ?? "—"}
                                </TableCell>
                                <TableCell
                                  className={`text-right align-top ${priceMismatch ? "font-semibold text-amber-700" : ""}`}
                                >
                                  {partPrice ?? "—"}
                                </TableCell>
                                <TableCell className="text-right align-top">
                                  <ScoreBadge score={m.score} />
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      ))
                    )}
                  </Table>
                )}
              </TabsContent>

              {/* Differences: anything the Matched tab doesn't cleanly reconcile —
                  invoice lines with no entry, entries with no invoice line, and
                  matched pairs whose quantity or part number still don't agree. */}
              <TabsContent value="differences" className="mt-0 flex-1 overflow-y-auto p-3">
                {matchLoading ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Checking for differences…</p>
                ) : matchError ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">{matchError}</p>
                ) : differenceCount === 0 ? (
                  <p className="flex items-center justify-center gap-1.5 py-6 text-center text-sm text-emerald-700">
                    <CheckCircle2 className="h-4 w-4" /> No differences — every line item and quantity agrees.
                  </p>
                ) : (
                  <Table className="table-fixed">
                    <colgroup>
                      <col style={{ width: "16%" }} />
                      <col style={{ width: "30%" }} />
                      <col style={{ width: "10%" }} />
                      <col style={{ width: "10%" }} />
                      <col style={{ width: "34%" }} />
                    </colgroup>
                    <TableHeader className="[&_th]:[overflow-wrap:anywhere]">
                      <TableRow>
                        <SortableHead label="Status" sortKey="status" sort={diffSort.sort} onSort={diffSort.toggle} />
                        <SortableHead label="Item" sortKey="item" sort={diffSort.sort} onSort={diffSort.toggle} />
                        <SortableHead label="Inv. qty" sortKey="invQty" sort={diffSort.sort} onSort={diffSort.toggle} align="right" />
                        <SortableHead label="Ent. qty" sortKey="entQty" sort={diffSort.sort} onSort={diffSort.toggle} align="right" />
                        <SortableHead label="Detail" sortKey="detail" sort={diffSort.sort} onSort={diffSort.toggle} />
                      </TableRow>
                    </TableHeader>
                    {diffGroups.length === 0 && !showStockOnly && (
                      <TableBody>
                        <TableRow>
                          <TableCell colSpan={5} className="py-4 text-center text-emerald-700">
                            No differences on this page.
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    )}
                    {diffGroups.map(({ page, items }) => (
                      <TableBody key={page ?? "none"} className="[&_td]:[overflow-wrap:anywhere]">
                        {hasPages && <PageGroupRow page={page} stats={pageStats[page ?? "none"]} colSpan={5} />}
                        {diffSort.apply(items, diffGetters).map((r, idx) => renderDiffRow(r, `${page ?? "none"}-${idx}`))}
                      </TableBody>
                    ))}
                    {showStockOnly && (
                      <TableBody className="[&_td]:[overflow-wrap:anywhere]">
                        {hasPages && <PageGroupRow label="Entered, but not on the invoice" colSpan={5} />}
                        {unmatchedStockEntries.map((e) => (
                          <TableRow key={e._id}>
                            <TableCell className="align-top">
                              <Badge variant="destructive">Not on invoice</Badge>
                            </TableCell>
                            <TableCell className="align-top">
                              <div className="font-medium">{partDescriptionOf(e.part)}</div>
                              <div className="text-xs text-muted-foreground">{partNumberOf(e.part)}</div>
                            </TableCell>
                            <TableCell className="text-right align-top text-muted-foreground">—</TableCell>
                            <TableCell className="text-right align-top">{e.quantityReceived}</TableCell>
                            <TableCell className="align-top text-xs text-muted-foreground">
                              Entered into stock, but not found on the invoice
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    )}
                  </Table>
                )}
              </TabsContent>

              {/* Entered: the original raw list of every stock entry booked against this
                  invoice, unaffected by whether AI matching succeeds. */}
              <TabsContent value="entered" className="mt-0 flex-1 overflow-y-auto p-3">
                {loading ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">Loading stock entries…</p>
                ) : entries.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No stock was booked against this invoice yet.
                  </p>
                ) : (
                  <Table className="table-fixed">
                    <colgroup>
                      <col style={{ width: "14%" }} />
                      <col style={{ width: "22%" }} />
                      <col style={{ width: "7%" }} />
                      <col style={{ width: "11%" }} />
                      <col style={{ width: "12%" }} />
                      <col style={{ width: "11%" }} />
                      <col style={{ width: "11%" }} />
                      <col style={{ width: "12%" }} />
                    </colgroup>
                    <TableHeader className="[&_th]:[overflow-wrap:anywhere]">
                      <TableRow>
                        <SortableHead label="Part no." sortKey="partNo" sort={entriesSort.sort} onSort={entriesSort.toggle} />
                        <SortableHead label="Description" sortKey="description" sort={entriesSort.sort} onSort={entriesSort.toggle} />
                        <SortableHead label="Qty" sortKey="qty" sort={entriesSort.sort} onSort={entriesSort.toggle} align="right" />
                        <SortableHead label="Price" sortKey="price" sort={entriesSort.sort} onSort={entriesSort.toggle} align="right" />
                        <SortableHead label="Amount" sortKey="amount" sort={entriesSort.sort} onSort={entriesSort.toggle} align="right" />
                        <SortableHead label="Type" sortKey="type" sort={entriesSort.sort} onSort={entriesSort.toggle} />
                        <SortableHead label="Batch" sortKey="batch" sort={entriesSort.sort} onSort={entriesSort.toggle} />
                        <SortableHead label="Booked on" sortKey="bookedOn" sort={entriesSort.sort} onSort={entriesSort.toggle} />
                      </TableRow>
                    </TableHeader>
                    <TableBody className="[&_td]:[overflow-wrap:anywhere]">
                      {entriesSort.apply(entries, entryGetters).map((e) => (
                        <TableRow key={e._id}>
                          <TableCell className="font-medium">
                            {partNumberOf(e.part)}
                            {e.alternateOfPart && (
                              <span className="ml-1 text-xs text-muted-foreground">
                                (alt of {partNumberOf(e.alternateOfPart)})
                              </span>
                            )}
                          </TableCell>
                          <TableCell>{partDescriptionOf(e.part)}</TableCell>
                          <TableCell className="text-right">{e.quantityReceived}</TableCell>
                          <TableCell className="text-right">
                            {entryPriceOf(e) == null ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <>
                                ₹{fmtEntryMoney(entryPriceOf(e))}
                                {e.unit ? <span className="text-xs text-muted-foreground"> /{e.unit}</span> : null}
                              </>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {entryPriceOf(e) == null
                              ? "—"
                              : `₹${fmtEntryMoney(entryPriceOf(e) * (Number(e.quantityReceived) || 0))}`}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {String(e.matchType || "").replace(/_/g, " ")}
                          </TableCell>
                          <TableCell className="text-xs font-mono-tech text-muted-foreground">
                            {e.batchCode || "—"}
                          </TableCell>
                          <TableCell>{fmtDate(e.createdAt)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </TabsContent>
            </Tabs>

            {!loading && (data?.linkedDocuments || []).length > 0 && (
              <div className="flex shrink-0 flex-wrap gap-2 border-t border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                {data.linkedDocuments.map((d) => (
                  <span key={d._id} className="rounded-full border px-2 py-0.5">
                    {d.documentType} {d.documentNumber}
                    {d.totalQuantity != null ? ` · declared ${d.totalQuantity}` : ""} ·{" "}
                    {d.lifecycleStatus}
                  </span>
                ))}
              </div>
            )}
            {!loading && data?.matchedBy === "vendor_without_document" && (
              <p className="shrink-0 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
                Matched by vendor — no PO / PI on record for this invoice.
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const fmtInr = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Grand total cell: the total on top, then the breakdown it was built from
// (payment + CGST + SGST | IGST), then freight on its own line — freight is
// shown but not part of the total. Invoices saved before bill amounts were
// captured have no total, so they show a dash.
function BillCell({ row }) {
  // Grand total is the invoice's own final figure; older rows saved before it
  // existed fall back to the calculated total bill.
  const headline = row.grandTotal ?? row.totalBill;
  const freight = Number(row.freightCharges) > 0 ? Number(row.freightCharges) : 0;
  if (headline == null && !freight) return <span className="text-muted-foreground">—</span>;
  const parts = [];
  if (row.paymentAmount != null) parts.push(`Payment ${fmtInr(row.paymentAmount)}`);
  if (row.gstType === "cgst_sgst") {
    parts.push(`CGST ${fmtInr(row.cgstAmount)}`, `SGST ${fmtInr(row.sgstAmount)}`);
  } else if (row.gstType === "igst") {
    parts.push(`IGST ${fmtInr(row.igstAmount)}`);
  }
  return (
    <div className="leading-tight">
      <div className="font-medium">{headline == null ? "—" : fmtInr(headline)}</div>
      {parts.length > 0 && <div className="mt-0.5 text-xs text-muted-foreground">{parts.join(" + ")}</div>}
      {freight > 0 && <div className="mt-0.5 text-xs text-muted-foreground">Freight {fmtInr(freight)} (not in total)</div>}
    </div>
  );
}

function TaxInvoiceTab({ openInvoiceId, onOpenedInvoice, returnTo, onReturn }) {
  const { can } = useAuth();
  // True when the invoice dialog was opened via a deep link from another page
  // (e.g. Part history); closing it should then go back there.
  const openedViaDeepLinkRef = useRef(false);
  const canDelete = can?.("part.approve");
  const [deletingId, setDeletingId] = useState(null);
  const [rows, setRows] = useState([]);
  const sort = useSort();
  const sortedRows = sort.apply(rows, {
    invoiceNumber: (r) => r.invoiceNumber,
    vendor: (r) => r.vendor?.companyName || r.vendor?.name,
    against: (r) =>
      r.purchaseOrder ? `${r.purchaseOrder.documentType} ${r.purchaseOrder.documentNumber || ""}`.trim() : "",
    date: (r) => {
      const d = r.invoiceDate || r.createdAt;
      return d ? new Date(d).getTime() : null;
    },
    grandTotal: (r) => {
      const v = r.grandTotal ?? r.totalBill;
      return v == null ? null : Number(v);
    },
  });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const fam = useFamilyRows(sortedRows, (r) => r.invoiceNumber, { expandAll: !!search.trim() });
  const [open, setOpen] = useState(false);
  const [openDocs, setOpenDocs] = useState([]);
  const [docType, setDocType] = useState("Proforma Invoice");
  const [selectedDoc, setSelectedDoc] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [stockFor, setStockFor] = useState(null);
  const [regenId, setRegenId] = useState(null);

  // Re-read one invoice's PDF with AI straight from the list (same backend
  // call as the dialog's "Regenerate extraction" button, refresh=true), so
  // a bad read can be redone without opening the invoice first.
  const regenerateRow = async (row) => {
    setRegenId(row._id);
    try {
      const { data } = await api.get(`/tax-invoices/${row._id}/line-match`, { params: { refresh: true } });
      const n = (data?.matches?.length || 0) + (data?.unmatchedInvoiceLines?.length || 0);
      toast.success(`Extraction regenerated for ${row.invoiceNumber || "invoice"}${n ? ` — ${n} line(s) read` : ""}`);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Could not regenerate the extraction");
    } finally {
      setRegenId(null);
    }
  };

  // Deleting an invoice also deletes every stock line booked against it
  // (and takes accepted quantity back out of main stock) — admin only.
  const deleteRow = async (row) => {
    const label = row.invoiceNumber || "this invoice";
    const ok = window.confirm(
      `Delete tax invoice ${label}?\n\nEvery stock entry booked against it will be deleted too. Quantity that was already accepted into main stock will be taken back out, and each part's history will note that the invoice was deleted.\n\nThis cannot be undone.`
    );
    if (!ok) return;
    setDeletingId(row._id);
    try {
      const { data } = await api.delete(`/tax-invoices/${row._id}`);
      toast.success(
        `Invoice deleted — ${data.stockLinesDeleted || 0} stock line${data.stockLinesDeleted === 1 ? "" : "s"} removed`
      );
      setRows((prev) => prev.filter((r) => r._id !== row._id));
      if (stockFor?._id === row._id) setStockFor(null);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete the invoice");
    } finally {
      setDeletingId(null);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/tax-invoices", {
        params: { search: search.trim() || undefined },
      });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  // Deep-link from Part history "Stock movements": jump straight into the
  // tax invoice a delivery was booked against, instead of making the user
  // hunt for it in the list below. Fetched by id directly (rather than
  // found in `rows`) so it still opens even if the row is filtered out by
  // the current search text or hasn't loaded yet.
  useEffect(() => {
    if (!openInvoiceId) return;
    let cancelled = false;
    api
      .get(`/tax-invoices/${openInvoiceId}`)
      .then(({ data }) => {
        if (!cancelled && data) {
          openedViaDeepLinkRef.current = true;
          setStockFor(data);
        }
      })
      .catch(() => {
        if (!cancelled) toast.error("Could not open that tax invoice");
      })
      .finally(() => {
        if (!cancelled) onOpenedInvoice?.();
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openInvoiceId]);

  // Only OPEN POs / PIs can receive a tax invoice — that's the dropdown source.
  useEffect(() => {
    if (!open) return;
    (async () => {
      try {
        const { data } = await api.get("/purchase-orders/open", { params: { documentType: docType } });
        setOpenDocs(Array.isArray(data) ? data : []);
      } catch {
        setOpenDocs([]);
      }
      setSelectedDoc("");
    })();
  }, [open, docType]);

  const chosen = useMemo(() => openDocs.find((d) => d._id === selectedDoc) || null, [openDocs, selectedDoc]);

  const submit = async (e) => {
    e.preventDefault();
    if (!chosen) return toast.error("Pick an open PO / PI first");
    if (!file) return toast.error("Attach the tax invoice file");

    const fd = new FormData();
    fd.append("vendor", chosen.vendor?._id || chosen.vendor);
    fd.append("purchaseOrder", chosen._id);
    if (invoiceNumber) fd.append("invoiceNumber", invoiceNumber);
    if (invoiceDate) fd.append("invoiceDate", invoiceDate);
    fd.append("document", file);

    setSaving(true);
    try {
      const { data } = await api.post("/tax-invoices", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Tax invoice uploaded");
      if (data?.stockApplied?.count > 0) {
        toast.success(
          `${data.stockApplied.totalQuantity} unit(s) across ${data.stockApplied.count} line(s) added to stock`
        );
      }
      setOpen(false);
      setInvoiceNumber("");
      setInvoiceDate("");
      setFile(null);
      load();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Upload failed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search by invoice number, vendor, GSTIN or PO/PI number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Button onClick={() => setOpen(true)}>
          <Upload className="mr-2 h-4 w-4" /> Upload tax invoice
        </Button>
      </div>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
<SortableHead label="Invoice no." sortKey="invoiceNumber" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Vendor" sortKey="vendor" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Against" sortKey="against" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Date" sortKey="date" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Grand total" sortKey="grandTotal" sort={sort.sort} onSort={sort.toggle} className="h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground" buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">File</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  {search.trim() ? "No tax invoices match that search." : "No tax invoices uploaded yet."}
                </td>
              </tr>
            ) : (
              fam.rows.map(({ row, ...entry }) => (
                <tr
                  key={row._id}
                  className={`cursor-pointer border-t odd:bg-muted/20 hover:bg-accent/40 ${entry.depth ? "bg-muted/20" : ""}`}
                  onClick={() => setStockFor(row)}
                  title="Click to see the material booked against this invoice"
                >
                  <td className="px-3 py-2 font-medium">
                    <FamilyNumberCell entry={entry} onToggle={fam.toggle}>
                      <span className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                        <Boxes className="h-3.5 w-3.5" />
                        {row.invoiceNumber || "—"}
                      </span>
                    </FamilyNumberCell>
                  </td>
                  <td className="px-3 py-2">{row.vendor?.companyName || row.vendor?.name || "—"}</td>
                  <td className="px-3 py-2">
                    {row.purchaseOrder
                      ? `${row.purchaseOrder.documentType} ${row.purchaseOrder.documentNumber || ""}`.trim()
                      : "—"}
                  </td>
                  <td className="px-3 py-2">{fmtDate(row.invoiceDate || row.createdAt)}</td>
                  <td className="px-3 py-2">
                    <BillCell row={row} />
                  </td>
                  <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      {(isPdfFile(row) || isDocxFile(row)) && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={regenId === row._id}
                          onClick={() => regenerateRow(row)}
                          title="Re-read this invoice's file with AI"
                        >
                          <RefreshCw className={`mr-1 h-4 w-4 ${regenId === row._id ? "animate-spin" : ""}`} />
                          {regenId === row._id ? "Reading…" : "Regenerate"}
                        </Button>
                      )}
                      <Button variant="outline" size="sm" asChild>
                        <a href={fileUrl(row.documentUrl)} target="_blank" rel="noreferrer">
                          <Download className="mr-1 h-4 w-4" /> Open
                        </a>
                      </Button>
                      {canDelete && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={deletingId === row._id}
                          onClick={() => deleteRow(row)}
                          title="Delete this invoice and the stock booked against it"
                        >
                          <Trash2 className="mr-1 h-4 w-4 text-destructive" />
                          {deletingId === row._id ? "Deleting…" : "Delete"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))

            )}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Upload tax invoice</DialogTitle>
            <DialogDescription>Pick the open PO / PI this invoice settles.</DialogDescription>
          </DialogHeader>

          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1">
              <label className="text-sm font-medium">Against</label>
              <select
                value={docType}
                onChange={(e) => setDocType(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-white px-3 text-sm"
              >
                <option value="Proforma Invoice">Open proforma invoices</option>
                <option value="Purchase Order">Open purchase orders</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">
                {docType === "Purchase Order" ? "Open PO" : "Open PI"}
              </label>
              <FamilySelect
                items={openDocs}
                getNumber={(d) => d.documentNumber || "(no number)"}
                getLabel={(d) =>
                  (d.documentNumber || "(no number)") +
                  " — " +
                  (d.vendor?.companyName || d.vendor?.name || "vendor") +
                  " — " +
                  fmtDate(d.receivedDate || d.createdAt)
                }
                value={selectedDoc}
                onChange={setSelectedDoc}
                placeholder="Select…"
              />
              {openDocs.length === 0 && (
                <p className="text-xs text-muted-foreground">Nothing open in this category right now.</p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-sm font-medium">Invoice number</label>
                <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-sm font-medium">Invoice date</label>
                <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-sm font-medium">Invoice file</label>
              <Input type="file" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Uploading…" : "Upload"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <InvoiceStockDialog
        invoice={stockFor}
        onClose={() => {
          setStockFor(null);
          // Opened from Part history? Go back to it rather than staying here.
          if (openedViaDeepLinkRef.current && returnTo) {
            openedViaDeepLinkRef.current = false;
            onReturn?.();
          }
        }}
      />
    </div>

  );
}

/* ------------------------------------------------------------------ */
/* Challans — received from vendors when stock is booked against a     */
/* challan (instead of a tax invoice) at the end of "Receive material" */
/* ------------------------------------------------------------------ */

// Material booked against one challan (same idea as InvoiceStockDialog, minus
// the AI invoice-vs-stock comparison, which only makes sense for invoices).
function ChallanStockDialog({ challan, onClose }) {
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!challan?._id) return undefined;
    let cancelled = false;
    setLoading(true);
    api
      .get(`/inward-challans/${challan._id}/stock-entries`)
      .then(({ data }) => {
        if (cancelled) return;
        setEntries(Array.isArray(data?.entries) ? data.entries : []);
        setTotal(Number(data?.totalQuantity) || 0);
      })
      .catch(() => {
        if (!cancelled) {
          setEntries([]);
          setTotal(0);
        }
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [challan?._id]);

  return (
    <Dialog open={!!challan} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Challan {challan?.challanNumber || ""} — material booked</DialogTitle>
          <DialogDescription>
            {[
              challan?.vendor?.companyName || challan?.vendor?.name,
              challan?.purchaseOrder
                ? `${challan.purchaseOrder.documentType} ${challan.purchaseOrder.documentNumber || ""}`.trim()
                : null,
              challan?.challanDate ? fmtDate(challan.challanDate) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] overflow-y-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[150px]">Part no.</TableHead>
                <TableHead>Description</TableHead>
                <TableHead className="w-[90px] text-right">Qty</TableHead>
                <TableHead className="w-[110px]">Batch</TableHead>
                <TableHead className="w-[130px]">IQC status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    Loading…
                  </TableCell>
                </TableRow>
              ) : entries.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No stock lines are linked to this challan.
                  </TableCell>
                </TableRow>
              ) : (
                entries.map((e) => (
                  <TableRow key={e._id}>
                    <TableCell className="font-mono text-xs">{partNumberOf(e.part)}</TableCell>
                    <TableCell>{partDescriptionOf(e.part)}</TableCell>
                    <TableCell className="text-right font-medium">{e.quantityReceived}</TableCell>
                    <TableCell className="text-xs">{e.batchCode || "—"}</TableCell>
                    <TableCell className="text-xs">
                      {{ in_iqc_stock: "In IQC stock", accepted: "Accepted", rejected: "Rejected" }[e.iqcStatus] ||
                        e.iqcStatus ||
                        "—"}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
        {!loading && entries.length > 0 && (
          <p className="text-sm text-muted-foreground">
            {entries.length} line{entries.length === 1 ? "" : "s"} · total quantity {total}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ChallanTab() {
  const { can } = useAuth();
  const canDelete = can?.("part.approve");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [stockFor, setStockFor] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const sort = useSort();
  const sortedRows = sort.apply(rows, {
    challanNumber: (r) => r.challanNumber,
    vendor: (r) => r.vendor?.companyName || r.vendor?.name,
    against: (r) =>
      r.purchaseOrder ? `${r.purchaseOrder.documentType} ${r.purchaseOrder.documentNumber || ""}`.trim() : "",
    date: (r) => {
      const d = r.challanDate || r.createdAt;
      return d ? new Date(d).getTime() : null;
    },
    quantity: (r) => (r.quantity == null ? null : Number(r.quantity)),
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/inward-challans", { params: { search: search.trim() || undefined } });
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const deleteRow = async (row) => {
    const label = row.challanNumber || "this challan";
    const ok = window.confirm(
      `Delete challan ${label}?\n\nEvery stock entry booked against it will be deleted too. Quantity that was already accepted into main stock will be taken back out, and each part's history will note that it was deleted.\n\nThis cannot be undone.`
    );
    if (!ok) return;
    setDeletingId(row._id);
    try {
      const { data } = await api.delete(`/inward-challans/${row._id}`);
      toast.success(
        `Challan deleted — ${data.stockLinesDeleted || 0} stock line${data.stockLinesDeleted === 1 ? "" : "s"} removed`
      );
      setRows((prev) => prev.filter((r) => r._id !== row._id));
      if (stockFor?._id === row._id) setStockFor(null);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete the challan");
    } finally {
      setDeletingId(null);
    }
  };

  const th =
    "h-auto px-3 py-2 text-sm font-medium normal-case tracking-normal text-foreground";
  return (
    <div className="space-y-4">
      <div className="relative min-w-[220px]">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Search by challan number, vendor, GSTIN or PO/PI number"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Challans are added from <strong>Receive material</strong> (last step → “Challan”), where the stock entered for
        a delivery is booked against the challan.
      </p>

      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <SortableHead label="Challan no." sortKey="challanNumber" sort={sort.sort} onSort={sort.toggle} className={th} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Vendor" sortKey="vendor" sort={sort.sort} onSort={sort.toggle} className={th} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Against" sortKey="against" sort={sort.sort} onSort={sort.toggle} className={th} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Date" sortKey="date" sort={sort.sort} onSort={sort.toggle} className={th} buttonClassName="normal-case tracking-normal" />
              <SortableHead label="Quantity" sortKey="quantity" sort={sort.sort} onSort={sort.toggle} className={th} buttonClassName="normal-case tracking-normal" />
              <th className="px-3 py-2 font-medium text-right">File</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  Loading…
                </td>
              </tr>
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                  {search.trim() ? "No challans match that search." : "No challans uploaded yet."}
                </td>
              </tr>
            ) : (
              sortedRows.map((row) => (
                <tr
                  key={row._id}
                  className="cursor-pointer border-t odd:bg-muted/20 hover:bg-accent/40"
                  onClick={() => setStockFor(row)}
                  title="Click to see the material booked against this challan"
                >
                  <td className="px-3 py-2 font-medium">
                    <span className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline">
                      <Boxes className="h-3.5 w-3.5" />
                      {row.challanNumber || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2">{row.vendor?.companyName || row.vendor?.name || "—"}</td>
                  <td className="px-3 py-2">
                    {row.purchaseOrder
                      ? `${row.purchaseOrder.documentType} ${row.purchaseOrder.documentNumber || ""}`.trim()
                      : "—"}
                  </td>
                  <td className="px-3 py-2">{fmtDate(row.challanDate || row.createdAt)}</td>
                  <td className="px-3 py-2">{row.quantity == null ? "—" : row.quantity}</td>
                  <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      <Button variant="outline" size="sm" asChild>
                        <a href={fileUrl(row.documentUrl)} target="_blank" rel="noreferrer">
                          <Download className="mr-1 h-4 w-4" /> Open
                        </a>
                      </Button>
                      {canDelete && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={deletingId === row._id}
                          onClick={() => deleteRow(row)}
                          title="Delete this challan and the stock booked against it"
                        >
                          <Trash2 className="mr-1 h-4 w-4 text-destructive" />
                          {deletingId === row._id ? "Deleting…" : "Delete"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ChallanStockDialog challan={stockFor} onClose={() => setStockFor(null)} />
    </div>
  );
}

export default function Documents() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  // Where to go back to when a deep-linked invoice is closed (set by Part
  // history). Captured once, since clearing the URL params drops router state.
  const [returnState] = useState(() => location.state?.returnTo ? location.state : null);
  // Supports a deep link from Part history's "Stock movements" ledger:
  // /documents?tab=tax&invoiceId=<id> lands here already on the Tax
  // invoices tab, with that specific invoice opened below.
  const [tab, setTab] = useState(() => searchParams.get("tab") || "po");
  const [poSource, setPoSource] = useState("received"); // received (from vendors) | generated (PO Generator)
  const [piSource, setPiSource] = useState("received"); // received (from vendors) | generated (issued by TISPL)
  const openInvoiceId = searchParams.get("invoiceId") || null;
  // /documents?tab=tax&generatedId=<id> opens one of OUR generated tax invoices.
  const openGeneratedId = searchParams.get("generatedId") || null;
  const [taxSource, setTaxSource] = useState(() =>
    searchParams.get("generatedId") ? "generated" : "received"
  ); // received (uploaded by vendors) | generated (Tax invoice generator)

  // Once the deep-linked invoice has been opened (or failed to), drop
  // invoiceId from the URL so a manual refresh/back doesn't reopen it, and
  // so switching tabs afterwards doesn't try to open it again.
  const clearOpenInvoiceParam = useCallback(() => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("invoiceId");
        next.delete("generatedId");
        next.delete("tab");
        return next;
      },
      { replace: true }
    );
  }, [setSearchParams]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">PO / Invoices</h1>
        <p className="text-sm text-muted-foreground">
          Purchase orders, proforma invoices, tax invoices and challans — each tracked separately.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map(({ key, label, icon: Icon }) => (
          <Button key={key} variant={tab === key ? "default" : "outline"} onClick={() => setTab(key)}>
            <Icon className="mr-2 h-4 w-4" />
            {label}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{TABS.find((t) => t.key === tab)?.label}</CardTitle>
          <CardDescription>
            {tab === "po" && "Purchase orders — received against deliveries, or raised by TISPL in the PO Generator."}
            {tab === "pi" && "Proforma invoices — received from vendors, or generated by TISPL for buyers."}
            {tab === "tax" && "Tax invoices — received against an open PO / PI, or generated by TISPL for buyers."}
            {tab === "challan" && "Challans received from vendors — stock booked against a challan instead of a tax invoice."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {tab === "po" && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={poSource === "received" ? "default" : "outline"}
                  onClick={() => setPoSource("received")}
                >
                  Received from vendors
                </Button>
                <Button
                  size="sm"
                  variant={poSource === "generated" ? "default" : "outline"}
                  onClick={() => setPoSource("generated")}
                >
                  Generated by us
                </Button>
              </div>

              {poSource === "received" ? (
                <DocumentTable documentType="Purchase Order" emptyLabel="No purchase orders yet." defaultStatus="open" />
              ) : (
                <GeneratedPoTable />
              )}
            </div>
          )}

          {tab === "pi" && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={piSource === "received" ? "default" : "outline"}
                  onClick={() => setPiSource("received")}
                >
                  Received from vendors
                </Button>
                <Button
                  size="sm"
                  variant={piSource === "generated" ? "default" : "outline"}
                  onClick={() => setPiSource("generated")}
                >
                  Generated for buyers
                </Button>
              </div>

              {piSource === "received" ? (
                <DocumentTable documentType="Proforma Invoice" emptyLabel="No proforma invoices yet." />
              ) : (
                <GeneratedPiTable />
              )}
            </div>
          )}

          {tab === "challan" && <ChallanTab />}

          {tab === "tax" && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={taxSource === "received" ? "default" : "outline"}
                  onClick={() => setTaxSource("received")}
                >
                  Received from vendors
                </Button>
                <Button
                  size="sm"
                  variant={taxSource === "generated" ? "default" : "outline"}
                  onClick={() => setTaxSource("generated")}
                >
                  Generated by us
                </Button>
              </div>

              {taxSource === "received" ? (
                <TaxInvoiceTab
                  openInvoiceId={openInvoiceId}
                  onOpenedInvoice={clearOpenInvoiceParam}
                  returnTo={returnState?.returnTo}
                  onReturn={() =>
                    navigate(returnState.returnTo, {
                      state: {
                        reopenPartId: returnState.reopenPartId,
                        reopenHistory: returnState.reopenHistory,
                      },
                    })
                  }
                />
              ) : (
                <GeneratedTaxInvoiceTable
                  openId={openGeneratedId}
                  onOpened={clearOpenInvoiceParam}
                  returnTo={returnState?.returnTo}
                  onReturn={() =>
                    navigate(returnState.returnTo, {
                      state: {
                        reopenPartId: returnState.reopenPartId,
                        reopenHistory: returnState.reopenHistory,
                      },
                    })
                  }
                />
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}