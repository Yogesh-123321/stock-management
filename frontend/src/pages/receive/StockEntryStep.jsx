import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import api from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { SortableHead, useSort } from "@/components/SortableHead";
import { fetchReceivedTotal } from "@/lib/receivedTotal";
import ExcelImportPanel from "@/pages/receive/ExcelImportPanel";
import PartDuplicateCheck from "@/components/PartDuplicateCheck";
import PartNumberPreview from "@/components/PartNumberPreview";
import CategorySelect from "@/components/CategorySelect";
import FieldError from "@/components/FieldError";
import { useFormValidation } from "@/lib/useFormValidation";
import {
  Lock,
  Search,
  PackageCheck,
  PackagePlus,
  GitBranchPlus,
  ArrowRight,
  RotateCcw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  LayoutGrid,
  Rows3,
  ShieldCheck,
  ShieldAlert,
  Clock,
  FileSpreadsheet,
  FileText,
  Sparkles,
  Pencil,
  Trash2,
  Check,
  ChevronDown,
  X,
  ImageOff,
} from "lucide-react";

// Part photo thumbnail. Click opens the full-size photo in a new tab (the
// stopPropagation keeps it from also triggering a parent row's click, e.g.
// the search-dropdown rows). Falls back to a placeholder when the part has no
// photo or the image fails to load.
const PHOTO_SIZES = {
  sm: "h-10 w-10",
  md: "h-14 w-14",
  lg: "h-24 w-24",
};

function PartPhoto({ url, alt, size = "md", className = "" }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [url]);

  const dim = PHOTO_SIZES[size] || PHOTO_SIZES.md;

  if (!url || failed) {
    return (
      <div
        className={
          "flex shrink-0 items-center justify-center rounded border border-dashed border-border bg-muted/40 text-muted-foreground " +
          dim +
          " " +
          className
        }
        title="No photo"
      >
        <ImageOff className="h-4 w-4" />
      </div>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={"block shrink-0 " + className}
      title="Open full-size photo"
    >
      <img
        src={url}
        alt={alt || "Part photo"}
        loading="lazy"
        onError={() => setFailed(true)}
        className={"rounded border border-border bg-white object-cover " + dim}
      />
    </a>
  );
}

// Debounced fetch of the lightweight "AI suggested checks" for the line
// currently being entered — see getStockEntrySuggestions in
// stockController.js. Purely advisory: it never blocks saving, it just
// surfaces things worth a second look (unusual quantity, unfamiliar
// vendor, a total that would overshoot the document quantity).
function useStockSuggestions({ partId, quantity, vendorId, purchaseOrderId }) {
  const [warnings, setWarnings] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const qty = Number(quantity);
    if (!partId || !qty || Number.isNaN(qty) || qty <= 0) {
      setWarnings([]);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get("/stock-entries/suggest-warnings", {
          params: {
            part: partId,
            quantity: qty,
            vendor: vendorId || undefined,
            purchaseOrder: purchaseOrderId || undefined,
          },
        });
        setWarnings(Array.isArray(data?.warnings) ? data.warnings : []);
      } catch {
        // Advisory only — a failed check should never block data entry.
        setWarnings([]);
      } finally {
        setLoading(false);
      }
    }, 400);
    return () => clearTimeout(t);
  }, [partId, quantity, vendorId, purchaseOrderId]);

  return { warnings, loading };
}

function AiSuggestedWarnings({ warnings, loading }) {
  if (!loading && warnings.length === 0) return null;
  return (
    <div className="rounded-md border border-sky-300 bg-sky-50 p-3 text-xs space-y-1.5">
      <p className="flex items-center gap-1.5 font-medium text-sky-900">
        <Sparkles className="h-3.5 w-3.5" />
        AI suggested checks
      </p>
      {loading && warnings.length === 0 && <p className="text-sky-700">Checking…</p>}
      {warnings.map((w, i) => (
        <p
          key={i}
          className={"flex items-start gap-1.5 " + (w.level === "warning" ? "text-amber-800" : "text-sky-800")}
        >
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{w.message}</span>
        </p>
      ))}
    </div>
  );
}

// Entries logged in this session, shown either as a compact list or as a
// grid of cards so the person can scan what has been entered so far. Any
// line still awaiting its tax invoice (i.e. not yet credited to stock) can
// be corrected here — its quantity edited or the whole line removed —
// before it moves on to the tax invoice / IQC stage.
function SessionLog({ entries, view, onEditQty, onDelete, busyId }) {
  const [editingId, setEditingId] = useState(null);
  const [editValue, setEditValue] = useState("");
  const { sort, toggle, apply } = useSort();

  if (entries.length === 0) return null;

  const sortedEntries = apply(entries, {
    partNo: (e) => e.part?.ttUniquePartNumber,
    description: (e) => e.part?.itemDescription,
    qty: (e) => Number(e.quantityReceived),
    status: (e) => (e.stockApplied ? Number(e.part?.quantityInStock ?? 0) : -1),
  });

  const startEdit = (e) => {
    setEditingId(e._id);
    setEditValue(String(e.quantityReceived));
  };
  const cancelEdit = () => {
    setEditingId(null);
    setEditValue("");
  };
  const saveEdit = async (e) => {
    const ok = await onEditQty(e, editValue);
    if (ok) cancelEdit();
  };

  if (view === "grid") {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
        {entries.map((e, i) => {
          const editable = !e.stockApplied && e._id;
          const isEditing = editingId === e._id;
          const isBusy = busyId === e._id;
          return (
            <div key={e._id || i} className="rounded-md border border-border bg-card p-2.5">
              <div className="mb-2 flex items-start gap-2.5">
                <PartPhoto url={e.part.photoUrl} alt={e.part.itemDescription} size="md" />
                <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] bg-muted rounded px-1.5 py-0.5">
                  {e.part.ttUniquePartNumber}
                  {e.kitLink?.kind && (
                    <span className="ml-1.5 rounded bg-sky-100 px-1 text-[10px] font-sans font-medium text-sky-800">
                      {e.kitLink.kind === "returned" ? "Kit return" : "From kit"}
                    </span>
                  )}
                </span>
                {isEditing ? (
                  <div className="flex items-center gap-1">
                    <Input
                      autoFocus
                      type="number"
                      min="0.001"
                      step="any"
                      value={editValue}
                      onChange={(ev) => setEditValue(ev.target.value)}
                      className="h-6 w-16 px-1.5 text-right text-xs"
                      disabled={isBusy}
                    />
                    <button
                      type="button"
                      onClick={() => saveEdit(e)}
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
                  <span className="text-sm font-semibold text-primary">+{e.quantityReceived}</span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground line-clamp-2" title={e.part.itemDescription}>
                {e.part.itemDescription}
              </p>
                </div>
              </div>
              {e.stockApplied ? (
                <p className="mt-1 text-[11px] text-muted-foreground">In stock now: {e.part.quantityInStock}</p>
              ) : (
                <p className="mt-1 flex items-center gap-1 text-[11px] text-amber-600">
                  <Clock className="h-3 w-3" />
                  Pending — goes to IQC stock once the tax invoice is uploaded
                </p>
              )}
              {editable && !isEditing && (
                <div className="mt-2 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => startEdit(e)}
                    className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    <Pencil className="h-3 w-3" />
                    Edit qty
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(e)}
                    disabled={isBusy}
                    className="flex items-center gap-1 text-[11px] text-destructive hover:text-destructive/80 disabled:opacity-50"
                  >
                    {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
                    Remove
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="w-[64px]">Photo</TableHead>
          <SortableHead label="Part no." sortKey="partNo" sort={sort} onSort={toggle} className="w-[150px]" />
          <SortableHead label="Description" sortKey="description" sort={sort} onSort={toggle} />
          <SortableHead label="Qty" sortKey="qty" sort={sort} onSort={toggle} className="w-[110px]" align="right" />
          <SortableHead label="Stock status" sortKey="status" sort={sort} onSort={toggle} className="w-[140px]" align="right" />
          <TableHead className="w-[90px] text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sortedEntries.map((e, i) => {
          const editable = !e.stockApplied && e._id;
          const isEditing = editingId === e._id;
          const isBusy = busyId === e._id;
          return (
            <TableRow key={e._id || i}>
              <TableCell>
                <PartPhoto url={e.part.photoUrl} alt={e.part.itemDescription} size="sm" />
              </TableCell>
              <TableCell className="font-mono text-xs">
                {e.part.ttUniquePartNumber}
                {e.kitLink?.kind && (
                  <span className="ml-1.5 rounded bg-sky-100 px-1 text-[10px] font-sans font-medium text-sky-800">
                    {e.kitLink.kind === "returned" ? "Kit return" : "From kit"}
                  </span>
                )}
              </TableCell>
              <TableCell className="truncate max-w-0" title={e.part.itemDescription}>
                {e.part.itemDescription}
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
                {e.stockApplied ? (
                  <span className="text-muted-foreground">In stock: {e.part.quantityInStock}</span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-600">
                    <Clock className="h-3 w-3" />
                    Pending invoice / IQC
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right">
                {!editable ? null : isEditing ? (
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => saveEdit(e)}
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
                      onClick={() => startEdit(e)}
                      className="text-muted-foreground hover:text-foreground"
                      title="Edit quantity"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(e)}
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
  );
}

const partLabel = (np) =>
  [np?.companyCode, np?.category, np?.partTypeBatchNo].filter(Boolean).join(" / ");

// Shared by the "matched existing part" and "approved request" phases —
// both just need a quantity + optional remarks.
// Per-unit prices (component rates, bulk items) often need more than the 2
// decimals used for money totals, so price fields allow up to 6.
const PRICE_REGEX = /^\d+(\.\d{1,6})?$/;
const PRICE_MESSAGE = "Numbers only, up to 6 decimal places";

const QTY_REMARKS_SCHEMA = {
  quantityReceived: {
    required: true,
    requiredMessage: "Enter the quantity received",
    // Decimal quantities are allowed (metres, kilograms, ...).
    regex: "positiveDecimal",
    min: 0.001,
  },
  // Both optional — the rate actually charged on THIS delivery, distinct
  // from the part's registered master rate. Left blank, the entry just
  // carries no price of its own and history/analysis falls back to the
  // master rate, same as before this field existed.
  unit: { regex: "alphaNumSpace", maxLength: 20 },
  entryPrice: { regex: PRICE_REGEX, message: PRICE_MESSAGE },
  remarks: { maxLength: 500 },
};

// New / alternate part registration — same field names/placeholders as the
// Parts section itself, so the same rules apply here.
const NEW_PART_SCHEMA = {
  itemDescription: { required: true, requiredMessage: "Item description is required", maxLength: 200 },
  manufacturerPartNumber: { regex: "docNumber" },
  typeOfPart: { regex: "alphaNumSpace", maxLength: 40 },
  companyCode: { required: true, requiredMessage: "Company code is required", regex: "categoryCode" },
  partTypeBatchNo: {
    required: true,
    requiredMessage: "Part type / batch no. is required",
    regex: "alphaNumSpace",
    maxLength: 30,
  },
  // Unit of measure (PCS, KG, MTR, ...) and the per-unit price/rate for
  // that unit — both optional, captured here so they're on the Part
  // record from the moment it's approved (see stockBooking.js). price is
  // matched against a vendor's tax invoice later (unitPrice AI-extracts
  // from the invoice's own line items).
  unit: { regex: "alphaNumSpace", maxLength: 20 },
  price: { regex: PRICE_REGEX, message: PRICE_MESSAGE },
  quantityReceived: { regex: "positiveDecimal" },
  remarks: { maxLength: 500 },
};

export default function StockEntryStep({
  vendor,
  purchaseOrder,
  deliveryDocs = [],
  expectedQuantities = {},
  // The current "Receive material" session's id. Stamped onto every line
  // logged here so lines already entered before a "Save & exit" reappear on
  // "Resume" — this is the reliable link, since most deliveries never get a
  // PO/PI attached to key off of instead. See the restore effect below.
  sessionId = null,
  // Moves on to the tax invoice step. Finishing the stock entry (quantity
  // check + closing the delivery) now happens on that step, together with the
  // invoice upload — stock only goes to IQC once the invoice is uploaded.
  onContinue,
}) {
  const { isAdmin } = useAuth();
  // "lookup" -> "matched" | "approved-request" -> "choose-alternate" -> "new-part" -> "lookup"
  const [phase, setPhase] = useState("lookup");
  const [quantityReceived, setQuantityReceived] = useState("");
  const [enteredBy, setEnteredBy] = useState("");
  const [remarks, setRemarks] = useState("");
  // Unit + rate for THIS delivery — separate from a part's own registered
  // unit/price on the master record. Pre-filled from the matched part /
  // approved request as a starting point, but always editable, since the
  // vendor's actual rate on a given delivery can differ from that.
  const [entryUnit, setEntryUnit] = useState("");
  const [entryPrice, setEntryPrice] = useState("");

  const [matchedPart, setMatchedPart] = useState(null);
  const [alternateOfPart, setAlternateOfPart] = useState(null); // set when registering as an alternate
  const [activeRequest, setActiveRequest] = useState(null); // approved request being booked

  const [newPart, setNewPart] = useState({
    typeOfPart: "",
    manufacturerPartNumber: "",
    itemDescription: "",
    companyCode: "",
    category: "",
    partTypeBatchNo: "",
    unit: "",
    price: "",
  });

  const [submitting, setSubmitting] = useState(false);
  const [sessionEntries, setSessionEntries] = useState([]);
  const [logView, setLogView] = useState("grid"); // "grid" | "list"
  // id of the session-log row currently being saved/deleted, so only that
  // row's controls show a spinner rather than the whole list.
  const [rowBusyId, setRowBusyId] = useState(null);
  const vQty = useFormValidation(QTY_REMARKS_SCHEMA);
  const vNewPart = useFormValidation(NEW_PART_SCHEMA);

  // ---- part-number approval queue ----
  // A brand-new part number, or an alternate of an existing one, cannot take
  // stock until the Parts (item parts) section has approved it.
  const [approvals, setApprovals] = useState([]); // pending + approved requests
  const [approvalsLoading, setApprovalsLoading] = useState(false);
  // The "Approved — ready to book" box can get long, so it can be folded away.
  const [approvedOpen, setApprovedOpen] = useState(true);

  const loadApprovals = useCallback(async () => {
    setApprovalsLoading(true);
    try {
      const { data } = await api.get("/part-approvals", {
        params: { status: "pending,approved" },
      });
      setApprovals(Array.isArray(data) ? data : []);
    } catch {
      // non-blocking — the operator can still book existing parts
    } finally {
      setApprovalsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  const pendingApprovals = useMemo(
    () => approvals.filter((r) => r.status === "pending"),
    [approvals]
  );
  const readyApprovals = useMemo(
    () => approvals.filter((r) => r.status === "approved"),
    [approvals]
  );

  // ---- live part search (replaces the old type-then-click lookup) ----
  const [searchTerm, setSearchTerm] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  // ---- PO / PI vs stock reconciliation (cumulative across days) ----
  const { po: poQty = null, pi: piQty = null } = expectedQuantities;

  // Quantity already booked against this PO/PI on earlier days. A delivery can
  // arrive in parts (10 today, 2 next week) against the same still-open PO.
  const [priorTotal, setPriorTotal] = useState(0);
  const [priorLoading, setPriorLoading] = useState(false);
  // Guards the one-time restore of sessionEntries below, so a later
  // docsKey change (or the query re-resolving) never clobbers lines the
  // operator has since added by hand in this same mount.
  const restoredSessionRef = useRef(false);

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
    setPriorLoading(true);
    fetchReceivedTotal(ids)
      .then(({ entries }) => {
        if (cancelled) return;
        // Lines logged under this same session are restored separately
        // below (and already counted in sessionEntries), so they're
        // excluded here to avoid double-counting them into priorTotal.
        const priorEntries = sessionId
          ? entries.filter((e) => String(e.receivingSession || "") !== String(sessionId))
          : entries;
        setPriorTotal(priorEntries.reduce((sum, e) => sum + Number(e.quantityReceived || 0), 0));
      })
      .finally(() => {
        if (!cancelled) setPriorLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [docsKey, sessionId]);

  // Every StockEntry logged in this wizard is saved to the database the
  // moment it's entered (see submitEntry below) — sessionEntries is only an
  // in-memory list for display, so it starts empty on every fresh mount of
  // this component. Without this restore, "Save & exit" then "Resume" made
  // already-entered lines look like they'd vanished, even though the stock
  // itself was never lost. Most deliveries have no PO/PI to key off of, so
  // this looks entries up directly by receivingSession (stamped on every
  // line — see submitEntry) rather than relying on any document.
  useEffect(() => {
    if (!sessionId || restoredSessionRef.current) return undefined;
    let cancelled = false;
    api
      .get("/stock-entries", { params: { receivingSession: sessionId } })
      .then(({ data }) => {
        if (cancelled) return;
        restoredSessionRef.current = true;
        const restored = Array.isArray(data) ? data : [];
        if (restored.length > 0) {
          setSessionEntries(
            [...restored].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
          );
        }
      })
      .catch(() => {
        // Non-fatal — the operator can still see/enter lines going forward,
        // they just won't see earlier-this-session lines pre-populated.
        restoredSessionRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const enteredTotal = useMemo(
    () => sessionEntries.reduce((sum, e) => sum + Number(e.quantityReceived || 0), 0),
    [sessionEntries]
  );
  const cumulativeTotal = priorTotal + enteredTotal;
  const docQtys = [
    { label: "Purchase order", qty: poQty },
    { label: "Proforma invoice", qty: piQty },
  ].filter((d) => d.qty != null);
  const docMismatch = poQty != null && piQty != null && poQty !== piQty;
  const stockMismatch = docQtys.length > 0 && docQtys.some((d) => d.qty !== cumulativeTotal);
  const allMatch = docQtys.length > 0 && !docMismatch && !stockMismatch;
  const expectedQty = docQtys.length > 0 ? docQtys[0].qty : null;
  const remainingQty = expectedQty == null ? null : expectedQty - cumulativeTotal;

  useEffect(() => {
    const onClick = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Live, debounced, partial + case-insensitive search across the part master.
  useEffect(() => {
    const term = searchTerm.trim();
    if (!term) {
      setResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get("/parts", { params: { search: term } });
        setResults(Array.isArray(data) ? data : []);
      } catch (err) {
        toast.error(err.response?.data?.message || "Could not search parts");
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [searchTerm]);

  const pickPart = (part) => {
    setMatchedPart(part);
    setActiveRequest(null);
    setPhase("matched");
    setOpen(false);
    setSearchTerm(part.ttUniquePartNumber);
    // Starting point only — the operator can override either field for
    // what this specific delivery actually says.
    setEntryUnit(part.unit || "");
    setEntryPrice(part.price != null ? String(part.price) : "");
  };

  // Book stock against a part number that has already cleared approval.
  const pickApproved = (request) => {
    setActiveRequest(request);
    setMatchedPart(null);
    setQuantityReceived(request.proposedQuantity ? String(request.proposedQuantity) : "");
    setEntryUnit(request.newPart?.unit || "");
    setEntryPrice(request.newPart?.price != null ? String(request.newPart.price) : "");
    setOpen(false);
    setPhase("approved-request");
  };

  const resetLine = () => {
    setPhase("lookup");
    setSearchTerm("");
    setQuantityReceived("");
    setRemarks("");
    setEntryUnit("");
    setEntryPrice("");
    setMatchedPart(null);
    setAlternateOfPart(null);
    setActiveRequest(null);
    vQty.reset();
    vNewPart.reset();
    setNewPart({
      typeOfPart: "",
      manufacturerPartNumber: "",
      itemDescription: "",
      companyCode: "",
      category: "",
      partTypeBatchNo: "",
      unit: "",
      price: "",
    });
  };

  const submitEntry = async (payload, request = null) => {
    setSubmitting(true);
    try {
      const { data } = await api.post("/stock-entries", {
        vendor: vendor._id,
        purchaseOrder: purchaseOrder?._id ?? null,
        receivingSession: sessionId || null,
        quantityReceived: Number(quantityReceived),
        enteredBy,
        remarks,
        unit: entryUnit || "",
        price: entryPrice === "" ? null : Number(entryPrice),
        ...payload,
      });
      // An approval can create exactly one part — close it out.
      if (request) {
        try {
          await api.patch(`/part-approvals/${request._id}/consume`, { partId: data.part?._id });
        } catch {
          /* the entry is already saved; the queue will just show it as approved */
        }
        loadApprovals();
      }
      toast.success(
        data.stockApplied
          ? `Stock updated for ${data.part.ttUniquePartNumber}`
          : `Logged ${data.part.ttUniquePartNumber} — goes to IQC stock once the tax invoice is uploaded`
      );
      setSessionEntries((prev) => [...prev, data]);
      resetLine();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to record stock entry");
    } finally {
      setSubmitting(false);
    }
  };

  // Lines logged this session are still "pending" — nothing has been
  // credited to stock yet, so a line can be corrected or dropped right up
  // until the tax invoice is uploaded for this delivery.
  const handleEditEntryQty = async (entry, rawValue) => {
    const qty = Number(rawValue);
    if (!rawValue || Number.isNaN(qty) || qty <= 0) {
      toast.error("Enter a valid quantity greater than 0");
      return false;
    }
    if (qty === Number(entry.quantityReceived)) return true; // nothing changed
    setRowBusyId(entry._id);
    try {
      const { data } = await api.patch(`/stock-entries/${entry._id}`, { quantityReceived: qty });
      setSessionEntries((prev) => prev.map((e) => (e._id === entry._id ? { ...e, ...data } : e)));
      toast.success("Quantity updated");
      return true;
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the quantity");
      return false;
    } finally {
      setRowBusyId(null);
    }
  };

  const handleDeleteEntry = async (entry) => {
    if (!window.confirm(`Remove this line — ${entry.part.ttUniquePartNumber}, qty ${entry.quantityReceived}?`)) {
      return;
    }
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

  // A part flagged "admin only" can only have stock entered by an admin
  // (the server enforces this too — this just says so up front).
  const matchedLocked = Boolean(matchedPart?.adminOnlyStockEntry) && !isAdmin;

  const handleConfirmExisting = (e) => {
    e.preventDefault();
    if (matchedLocked) {
      toast.error("Only an admin can enter stock for this part");
      return;
    }
    if (!vQty.validateAll({ quantityReceived, unit: entryUnit, entryPrice, remarks })) {
      toast.error("Fix the highlighted field before continuing");
      return;
    }
    submitEntry({ matchType: "existing_part_number", existingPartId: matchedPart._id });
  };

  // Book the approved new / alternate part number.
  const handleConfirmApproved = (e) => {
    e.preventDefault();
    if (!activeRequest) return;
    if (!vQty.validateAll({ quantityReceived, unit: entryUnit, entryPrice, remarks })) {
      toast.error("Fix the highlighted field before continuing");
      return;
    }
    submitEntry(
      {
        matchType: activeRequest.requestType, // new_part_number | alternate_part
        alternateOfPartId:
          activeRequest.requestType === "alternate_part"
            ? activeRequest.alternateOfPart?._id || activeRequest.alternateOfPart
            : undefined,
        newPart: {
          typeOfPart: activeRequest.newPart?.typeOfPart || "",
          manufacturerPartNumber: activeRequest.newPart?.manufacturerPartNumber || "",
          itemDescription: activeRequest.newPart?.itemDescription || "",
          companyCode: activeRequest.newPart?.companyCode || "",
          category: activeRequest.newPart?.category || "",
          partTypeBatchNo: activeRequest.newPart?.partTypeBatchNo || "",
          unit: activeRequest.newPart?.unit || "",
          price: activeRequest.newPart?.price ?? null,
        },
        approvedRequestId: activeRequest._id,
      },
      activeRequest
    );
  };

  const handleSearchAlternate = async (query) => {
    if (!query.trim()) {
      setAlternateOfPart(null);
      return;
    }
    try {
      const { data } = await api.get("/parts", { params: { search: query } });
      setAlternateOfPart(data[0] || null);
    } catch {
      // best-effort inline search — swallow errors, the person can retry
    }
  };

  // New / alternate part numbers no longer create stock straight away: they go
  // to the Parts section for approval first.
  const handleSendForApproval = async (e, isAlternate) => {
    e.preventDefault();
    const newPartForm = { ...newPart, quantityReceived, remarks };
    if (!vNewPart.validateAll(newPartForm)) {
      toast.error("Fix the highlighted field before sending for approval");
      return;
    }
    if (isAlternate && !alternateOfPart) {
      toast.error("Search for and select the part this is an alternate of");
      return;
    }
    if (!newPart.category) {
      toast.error("Category is required");
      return;
    }
    setSubmitting(true);
    try {
      await api.post("/part-approvals", {
        requestType: isAlternate ? "alternate_part" : "new_part_number",
        newPart,
        alternateOfPartId: isAlternate ? alternateOfPart._id : null,
        vendorId: vendor?._id || null,
        purchaseOrderId: purchaseOrder?._id || null,
        searchTerm: searchTerm.trim(),
        proposedQuantity: quantityReceived ? Number(quantityReceived) : null,
        requestedBy: enteredBy,
        requestRemarks: remarks,
      });
      toast.success("Sent for approval — stock can be booked once the Parts section approves it");
      await loadApprovals();
      resetLine();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not send the part for approval");
    } finally {
      setSubmitting(false);
    }
  };

  // Just moves on to the tax invoice step — the quantity check and the final
  // "Finish stock entry" now live there (see TaxInvoiceStep).
  const handleContinue = () => {
    if (sessionEntries.length === 0) {
      toast.error("Log at least one stock entry before continuing");
      return;
    }
    onContinue({
      enteredQuantity: cumulativeTotal,
      sessionQuantity: enteredTotal,
      previouslyReceived: priorTotal,
      quantityMatched: allMatch,
    });
  };

  // Bulk import ("Import from vendor sheet") hands back the same shape the
  // single-line endpoint returns for booked entries, plus any newly-raised
  // approval requests — fold both into the session state the same way a
  // manual line would.
  const handleImported = (data) => {
    if (data?.createdEntries?.length) {
      setSessionEntries((prev) => [...prev, ...data.createdEntries]);
    }
    if (data?.createdApprovals?.length) {
      loadApprovals();
    }
  };

  // AI suggested checks only make sense once we know which existing part
  // is being booked (a brand-new part has no receiving history yet).
  const { warnings: aiWarnings, loading: aiWarningsLoading } = useStockSuggestions({
    partId: matchedPart?._id,
    quantity: quantityReceived,
    vendorId: vendor?._id,
    purchaseOrderId: purchaseOrder?._id,
  });

  const term = searchTerm.trim();
  const termMatches = (r) => {
    if (!term) return true;
    const hay = `${r.newPart?.itemDescription || ""} ${partLabel(r.newPart)} ${
      r.newPart?.manufacturerPartNumber || ""
    } ${r.searchTerm || ""}`.toLowerCase();
    return hay.includes(term.toLowerCase());
  };

  if (phase === "excel-import" || phase === "pdf-import") {
    return (
      <div className="space-y-4">
        <ExcelImportPanel
          vendor={vendor}
          purchaseOrder={purchaseOrder}
          enteredBy={enteredBy}
          sessionId={sessionId}
          source={phase === "pdf-import" ? "pdf" : "sheet"}
          onImported={handleImported}
          onClose={() => setPhase("lookup")}
        />
        {sessionEntries.length > 0 && (
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">
              Logged this session ({sessionEntries.length} {sessionEntries.length === 1 ? "line" : "lines"})
            </Label>
            <SessionLog
              entries={sessionEntries}
              view={logView}
              onEditQty={handleEditEntryQty}
              onDelete={handleDeleteEntry}
              busyId={rowBusyId}
            />
          </div>
        )}
        <div className="flex justify-end">
          <Button variant={sessionEntries.length > 0 ? "default" : "outline"} onClick={handleContinue}>
            Continue to tax invoice
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Step 4 · Stock entry</CardTitle>
          <CardDescription>
            Start typing a part number or any keyword from the description — matching parts appear as you type.
            Pick the part, then enter the quantity received. A part number that is not in the master (new or an
            alternate) must be approved in the Parts section before its quantity can be booked.
            <span className="mt-1 block text-amber-600">
              Quantity logged here is kept pending — it only appears in the parts master once the tax invoice
              for this delivery is uploaded in the next step.
            </span>
          </CardDescription>
        </CardHeader>

        {phase === "lookup" && (
          <CardContent>
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="text-xs text-muted-foreground">
                Or import a whole delivery at once from the vendor's own stock sheet or their invoice PDF.
              </p>
              <div className="flex shrink-0 flex-wrap justify-end gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setPhase("excel-import")}>
                  <FileSpreadsheet className="h-4 w-4 mr-1.5" />
                  Import from vendor sheet
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => setPhase("pdf-import")}>
                  <FileText className="h-4 w-4 mr-1.5" />
                  Import from invoice PDF
                </Button>
              </div>
            </div>
            <div ref={boxRef} className="relative z-40">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Type part no. or description… e.g. FAN, TTAY, capacitor"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setOpen(true);
                }}
                onFocus={() => setOpen(true)}
                autoComplete="off"
                autoFocus
              />
              {searching && (
                <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
              )}

              {open && term && (
                <div className="absolute left-0 top-full z-[100] mt-1 w-full overflow-hidden rounded-md border border-border bg-card text-card-foreground shadow-xl isolate">
                  <ul className="max-h-72 overflow-y-auto bg-card">
                    {results.map((p) => (
                      <li key={p._id}>
                        <button
                          type="button"
                          onClick={() => pickPart(p)}
                          className="flex w-full items-start justify-between gap-3 bg-card px-3 py-2 text-left text-sm hover:bg-secondary"
                        >
                          <PartPhoto url={p.photoUrl} alt={p.itemDescription} size="md" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5">
                                {p.ttUniquePartNumber}
                              </span>
                              {p.isAlternatePart && <Badge variant="secondary">Alternate</Badge>}
                              {p.adminOnlyStockEntry && (
                                <Badge variant="warning">
                                  <Lock className="h-3 w-3" /> Admin only
                                </Badge>
                              )}
                            </span>
                            <span className="block truncate text-muted-foreground mt-0.5">{p.itemDescription}</span>
                            {p.manufacturerPartNumber && (
                              <span className="block truncate text-xs text-muted-foreground">
                                Mfr: {p.manufacturerPartNumber}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">Stock: {p.quantityInStock}</span>
                        </button>
                      </li>
                    ))}
                    {!searching && results.length === 0 && (
                      <li className="px-3 py-3 text-sm text-muted-foreground">
                        No part matches “{term}”.
                      </li>
                    )}

                    {/* Approved part numbers that do not exist in the master yet */}
                    {readyApprovals.filter(termMatches).map((r) => (
                      <li key={r._id} className="border-t border-border">
                        <button
                          type="button"
                          onClick={() => pickApproved(r)}
                          className="flex w-full items-start justify-between gap-3 bg-card px-3 py-2 text-left text-sm hover:bg-secondary"
                        >
                          <PartPhoto url={r.newPart?.photoUrl} alt={r.newPart?.itemDescription} size="md" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <Badge variant="success" className="gap-1">
                                <ShieldCheck className="h-3 w-3" />
                                Approved
                              </Badge>
                              <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5">
                                {partLabel(r.newPart)}
                              </span>
                            </span>
                            <span className="block truncate text-muted-foreground mt-0.5">
                              {r.newPart?.itemDescription}
                            </span>
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">Book stock</span>
                        </button>
                      </li>
                    ))}

                    {/* Still waiting — shown but not selectable */}
                    {pendingApprovals.filter(termMatches).map((r) => (
                      <li
                        key={r._id}
                        className="flex items-start justify-between gap-3 border-t border-border bg-card px-3 py-2 text-sm opacity-70"
                      >
                        <PartPhoto url={r.newPart?.photoUrl} alt={r.newPart?.itemDescription} size="md" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <Badge variant="warning" className="gap-1">
                              <Clock className="h-3 w-3" />
                              Awaiting approval
                            </Badge>
                            <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5">
                              {partLabel(r.newPart)}
                            </span>
                          </span>
                          <span className="block truncate text-muted-foreground mt-0.5">
                            {r.newPart?.itemDescription}
                          </span>
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">Locked</span>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-border bg-card">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setPhase("choose-alternate");
                      }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-primary hover:bg-secondary"
                    >
                      <PackagePlus className="h-4 w-4" />
                      Send “{term}” for approval as a new part
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick access to everything that already cleared approval */}
            {(readyApprovals.length > 0 || pendingApprovals.length > 0) && (
              <div className="mt-4 space-y-2">
                {readyApprovals.length > 0 && (
                  <div className="rounded-md border border-emerald-300 bg-emerald-50">
                    <button
                      type="button"
                      onClick={() => setApprovedOpen((o) => !o)}
                      aria-expanded={approvedOpen}
                      className="flex w-full items-center justify-between gap-2 p-3 text-left"
                    >
                      <span className="flex items-center gap-1.5 text-xs font-medium text-emerald-900">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Approved — ready to book ({readyApprovals.length})
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-[11px] text-emerald-800">
                        {approvedOpen ? "Hide" : "Show"}
                        <ChevronDown
                          className={"h-4 w-4 transition-transform" + (approvedOpen ? " rotate-180" : "")}
                        />
                      </span>
                    </button>
                    {approvedOpen && (
                      // Two columns on wider screens; each part is allowed to wrap onto
                      // several lines instead of running past the edge of the box.
                      <div className="grid max-h-80 grid-cols-1 gap-1.5 overflow-y-auto border-t border-emerald-200 p-3 sm:grid-cols-2">
                        {readyApprovals.map((r) => (
                          <Button
                            key={r._id}
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => pickApproved(r)}
                            title={r.newPart?.itemDescription}
                            className="h-auto min-h-9 w-full min-w-0 justify-start gap-2 whitespace-normal break-words py-1.5 text-left"
                          >
                            <PartPhoto url={r.newPart?.photoUrl} alt={r.newPart?.itemDescription} size="sm" />
                            <span className="min-w-0 flex-1">{r.newPart?.itemDescription}</span>
                          </Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {pendingApprovals.length > 0 && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    <p className="font-medium flex items-center gap-1.5">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      {pendingApprovals.length} part number(s) waiting for approval in the Parts section
                    </p>
                    <p className="mt-1 break-words">
                      {pendingApprovals.map((r) => r.newPart?.itemDescription).join(", ")} — quantity cannot be
                      entered until these are approved.
                    </p>
                  </div>
                )}
                {approvalsLoading && (
                  <p className="text-xs text-muted-foreground">Refreshing approval status…</p>
                )}
              </div>
            )}
          </CardContent>
        )}

        {phase === "matched" && matchedPart && (
          <form onSubmit={handleConfirmExisting}>
            <CardContent className="space-y-4">
              <div className="rounded-md border border-border p-3 flex items-start gap-3">
                <PartPhoto url={matchedPart.photoUrl} alt={matchedPart.itemDescription} size="lg" />
                <PackageCheck className="h-5 w-5 text-success mt-0.5 shrink-0" />
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5">
                      {matchedPart.ttUniquePartNumber}
                    </span>
                    {matchedPart.isAlternatePart && <Badge variant="secondary">Alternate part</Badge>}
                  </div>
                  <p className="text-sm">{matchedPart.itemDescription}</p>
                  <p className="text-xs text-muted-foreground">
                    Currently in stock: {matchedPart.quantityInStock}
                  </p>
                </div>
              </div>
              {matchedLocked && (
                <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                  <Lock className="h-4 w-4 mt-0.5 shrink-0" />
                  <p>
                    This part is marked <b>admin only</b> — only an admin can enter stock for it. Ask an
                    admin to book this line, or pick a different part.
                  </p>
                </div>
              )}
              {newPart.itemDescription &&
                newPart.itemDescription.trim().toLowerCase() !== matchedPart.itemDescription.trim().toLowerCase() && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                    <div className="space-y-1.5 min-w-0">
                      <p className="break-words">
                        <span className="font-mono bg-white/70 rounded px-1.5 py-0.5">
                          {matchedPart.ttUniquePartNumber}
                        </span>{" "}
                        already exists with a different description than what you'd typed. The pre-existing
                        description above will be used — nothing new is being added.
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="rounded border border-amber-200 bg-white/60 p-1.5 min-w-0">
                          <p className="font-medium">Existing description (will be used)</p>
                          <p className="break-words">{matchedPart.itemDescription}</p>
                        </div>
                        <div className="rounded border border-amber-200 bg-white/60 p-1.5 min-w-0">
                          <p className="font-medium">You had typed</p>
                          <p className="break-words">{newPart.itemDescription}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              <div className="space-y-1.5 max-w-xs">
                <Label>Quantity received</Label>
                <Input
                  type="number"
                  min="0.001"
                  step="any"
                  value={quantityReceived}
                  onChange={(e) => setQuantityReceived(e.target.value)}
                  onBlur={() => vQty.handleBlur("quantityReceived", quantityReceived, { quantityReceived, remarks })}
                />
                <FieldError error={vQty.fieldError("quantityReceived")} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
                <div className="space-y-1.5">
                  <Label>Unit (optional)</Label>
                  <Input
                    value={entryUnit}
                    onChange={(e) => setEntryUnit(e.target.value)}
                    onBlur={() =>
                      vQty.handleBlur("unit", entryUnit, { quantityReceived, unit: entryUnit, entryPrice, remarks })
                    }
                    placeholder={matchedPart.unit || "PCS, KG, MTR, ..."}
                  />
                  <FieldError error={vQty.fieldError("unit")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Price per unit (optional)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={entryPrice}
                    onChange={(e) => setEntryPrice(e.target.value)}
                    onBlur={() =>
                      vQty.handleBlur("entryPrice", entryPrice, {
                        quantityReceived,
                        unit: entryUnit,
                        entryPrice,
                        remarks,
                      })
                    }
                    placeholder="Rate on this delivery, e.g. 12.50"
                  />
                  <FieldError error={vQty.fieldError("entryPrice")} />
                  <p className="text-[11px] text-muted-foreground">
                    What this delivery actually cost per unit — used for this part's price history, separate
                    from its registered rate{matchedPart.price != null ? ` (currently ₹${matchedPart.price})` : ""}.
                  </p>
                </div>
              </div>
              <AiSuggestedWarnings warnings={aiWarnings} loading={aiWarningsLoading} />
              <div className="space-y-1.5">
                <Label>Remarks (optional)</Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  onBlur={() => vQty.handleBlur("remarks", remarks, { quantityReceived, remarks })}
                  rows={2}
                />
                <FieldError error={vQty.fieldError("remarks")} />
              </div>
            </CardContent>
            <CardFooter className="justify-between">
              <Button type="button" variant="outline" onClick={resetLine}>
                <RotateCcw className="h-4 w-4 mr-2" />
                Not this part
              </Button>
              <Button type="submit" disabled={submitting || matchedLocked}>
                {submitting ? "Saving..." : "Add to stock"}
              </Button>
            </CardFooter>
          </form>
        )}

        {phase === "approved-request" && activeRequest && (
          <form onSubmit={handleConfirmApproved}>
            <CardContent className="space-y-4">
              <div className="rounded-md border border-emerald-300 bg-emerald-50 p-3 flex items-start gap-3">
                <PartPhoto url={activeRequest.newPart?.photoUrl} alt={activeRequest.newPart?.itemDescription} size="lg" />
                <ShieldCheck className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
                <div className="space-y-1 text-emerald-900">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs bg-white/70 rounded px-1.5 py-0.5">
                      {partLabel(activeRequest.newPart)}
                    </span>
                    {activeRequest.requestType === "alternate_part" && (
                      <Badge variant="secondary">
                        Alternate of {activeRequest.alternateOfPart?.ttUniquePartNumber || "—"}
                      </Badge>
                    )}
                  </div>
                  <p className="text-sm">{activeRequest.newPart?.itemDescription}</p>
                  <p className="text-xs">
                    Approved{activeRequest.reviewedBy ? ` by ${activeRequest.reviewedBy}` : ""} — the TT part number
                    is generated when you save this entry.
                  </p>
                </div>
              </div>
              <div className="space-y-1.5 max-w-xs">
                <Label>Quantity received</Label>
                <Input
                  type="number"
                  min="0.001"
                  step="any"
                  value={quantityReceived}
                  onChange={(e) => setQuantityReceived(e.target.value)}
                  onBlur={() => vQty.handleBlur("quantityReceived", quantityReceived, { quantityReceived, remarks })}
                />
                <FieldError error={vQty.fieldError("quantityReceived")} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-md">
                <div className="space-y-1.5">
                  <Label>Unit (optional)</Label>
                  <Input
                    value={entryUnit}
                    onChange={(e) => setEntryUnit(e.target.value)}
                    onBlur={() =>
                      vQty.handleBlur("unit", entryUnit, { quantityReceived, unit: entryUnit, entryPrice, remarks })
                    }
                    placeholder={activeRequest.newPart?.unit || "PCS, KG, MTR, ..."}
                  />
                  <FieldError error={vQty.fieldError("unit")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Price per unit (optional)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={entryPrice}
                    onChange={(e) => setEntryPrice(e.target.value)}
                    onBlur={() =>
                      vQty.handleBlur("entryPrice", entryPrice, {
                        quantityReceived,
                        unit: entryUnit,
                        entryPrice,
                        remarks,
                      })
                    }
                    placeholder="Rate on this delivery, e.g. 12.50"
                  />
                  <FieldError error={vQty.fieldError("entryPrice")} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Remarks (optional)</Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  onBlur={() => vQty.handleBlur("remarks", remarks, { quantityReceived, remarks })}
                  rows={2}
                />
                <FieldError error={vQty.fieldError("remarks")} />
              </div>
            </CardContent>
            <CardFooter className="justify-between">
              <Button type="button" variant="outline" onClick={resetLine}>
                <RotateCcw className="h-4 w-4 mr-2" />
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? "Saving..." : "Create part & add to stock"}
              </Button>
            </CardFooter>
          </form>
        )}

        {phase === "choose-alternate" && (
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              <span className="font-mono text-xs bg-muted rounded px-1.5 py-0.5 mr-1">{term}</span>
              doesn't match anything in the master database. Is it an accepted substitute for a part you already
              stock?
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <Button type="button" variant="outline" className="flex-1 justify-start" onClick={() => setPhase("new-part")}>
                <PackagePlus className="h-4 w-4 mr-2" />
                No — register as a brand-new part
              </Button>
              <Button
                type="button"
                variant="outline"
                className="flex-1 justify-start"
                onClick={() => setPhase("new-part-alternate")}
              >
                <GitBranchPlus className="h-4 w-4 mr-2" />
                Yes — it's an alternate of an existing part
              </Button>
            </div>
            <Button type="button" variant="ghost" size="sm" onClick={resetLine}>
              Back to part number
            </Button>
          </CardContent>
        )}

        {(phase === "new-part" || phase === "new-part-alternate") && (
          <form onSubmit={(e) => handleSendForApproval(e, phase === "new-part-alternate")}>
            <CardContent className="space-y-4">
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
                <p>
                  This part number has to be approved in the <strong>Parts</strong> section before any quantity can be
                  booked. Fill in the details and send it for approval — nothing is added to stock yet.
                </p>
              </div>
              {phase === "new-part-alternate" && (
                <div className="space-y-1.5">
                  <Label>Search the part this is an alternate of</Label>
                  <Input placeholder="Part number or description" onChange={(e) => handleSearchAlternate(e.target.value)} />
                  {alternateOfPart && (
                    <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1">
                      <ArrowRight className="h-3 w-3" />
                      <span className="font-mono bg-muted rounded px-1.5 py-0.5">{alternateOfPart.ttUniquePartNumber}</span>
                      {alternateOfPart.itemDescription}
                    </div>
                  )}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Item description</Label>
                  <Input
                    value={newPart.itemDescription}
                    onChange={(e) => setNewPart({ ...newPart, itemDescription: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("itemDescription", newPart.itemDescription, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                  />
                  <FieldError error={vNewPart.fieldError("itemDescription")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Manufacturer part number (optional)</Label>
                  <Input
                    value={newPart.manufacturerPartNumber}
                    onChange={(e) => setNewPart({ ...newPart, manufacturerPartNumber: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("manufacturerPartNumber", newPart.manufacturerPartNumber, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                  />
                  <FieldError error={vNewPart.fieldError("manufacturerPartNumber")} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <PartDuplicateCheck
                    manufacturerPartNumber={newPart.manufacturerPartNumber}
                    itemDescription={newPart.itemDescription}
                    onUseExisting={(part) => {
                      pickPart(part);
                      toast.success(`Using existing part ${part.ttUniquePartNumber} instead`);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Type of part (optional)</Label>
                  <Input
                    value={newPart.typeOfPart}
                    onChange={(e) => setNewPart({ ...newPart, typeOfPart: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("typeOfPart", newPart.typeOfPart, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="PCB, MECHANICAL, ..."
                  />
                  <FieldError error={vNewPart.fieldError("typeOfPart")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Company code</Label>
                  <Input
                    value={newPart.companyCode}
                    onChange={(e) => setNewPart({ ...newPart, companyCode: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("companyCode", newPart.companyCode, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="TT"
                  />
                  <FieldError error={vNewPart.fieldError("companyCode")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <CategorySelect
                    value={newPart.category}
                    onChange={(v) => setNewPart({ ...newPart, category: v })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Part type / batch no.</Label>
                  <Input
                    value={newPart.partTypeBatchNo}
                    onChange={(e) => setNewPart({ ...newPart, partTypeBatchNo: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("partTypeBatchNo", newPart.partTypeBatchNo, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="FAN"
                  />
                  <FieldError error={vNewPart.fieldError("partTypeBatchNo")} />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <PartNumberPreview
                    companyCode={newPart.companyCode}
                    category={newPart.category}
                    partTypeBatchNo={newPart.partTypeBatchNo}
                    onUseExisting={(part) => {
                      pickPart(part);
                      toast.success(`Using existing part ${part.ttUniquePartNumber} instead`);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Unit (optional)</Label>
                  <Input
                    value={newPart.unit}
                    onChange={(e) => setNewPart({ ...newPart, unit: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("unit", newPart.unit, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="PCS, KG, MTR, ..."
                  />
                  <FieldError error={vNewPart.fieldError("unit")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Price per unit (optional)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="any"
                    value={newPart.price}
                    onChange={(e) => setNewPart({ ...newPart, price: e.target.value })}
                    onBlur={() =>
                      vNewPart.handleBlur("price", newPart.price, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="Rate per unit, e.g. 12.50"
                  />
                  <FieldError error={vNewPart.fieldError("price")} />
                </div>
                <div className="space-y-1.5">
                  <Label>Quantity expected (optional)</Label>
                  <Input
                    type="number"
                    min="0.001"
                    step="any"
                    value={quantityReceived}
                    onChange={(e) => setQuantityReceived(e.target.value)}
                    onBlur={() =>
                      vNewPart.handleBlur("quantityReceived", quantityReceived, {
                        ...newPart,
                        quantityReceived,
                        remarks,
                      })
                    }
                    placeholder="Booked after approval — decimals allowed"
                  />
                  <FieldError error={vNewPart.fieldError("quantityReceived")} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Remarks for the approver (optional)</Label>
                <Textarea
                  value={remarks}
                  onChange={(e) => setRemarks(e.target.value)}
                  onBlur={() =>
                    vNewPart.handleBlur("remarks", remarks, { ...newPart, quantityReceived, remarks })
                  }
                  rows={2}
                />
                <FieldError error={vNewPart.fieldError("remarks")} />
              </div>
            </CardContent>
            <CardFooter className="justify-between">
              <Button type="button" variant="outline" onClick={() => setPhase("choose-alternate")}>
                Back
              </Button>
              <Button type="submit" disabled={submitting}>
                <ShieldCheck className="h-4 w-4 mr-2" />
                {submitting ? "Sending..." : "Send for approval"}
              </Button>
            </CardFooter>
          </form>
        )}
      </Card>

      {/* Quantity reconciliation against the PO / PI of this delivery */}
      {(docQtys.length > 0 || sessionEntries.length > 0) && (
        <div
          className={
            "rounded-md border p-3 text-sm " +
            (docQtys.length === 0
              ? "border-border bg-card"
              : allMatch
              ? "border-emerald-300 bg-emerald-50 text-emerald-900"
              : "border-amber-300 bg-amber-50 text-amber-900")
          }
        >
          <div className="flex items-start gap-2">
            {docQtys.length > 0 &&
              (allMatch ? (
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
              ))}
            <div className="space-y-1">
              <p className="font-medium">
                Quantity check — total received: {cumulativeTotal}
                {docQtys.map((d) => ` · ${d.label}: ${d.qty}`)}
              </p>
              {priorTotal > 0 && (
                <p className="text-xs">
                  Previously received {priorTotal} + {enteredTotal} entered now = <strong>{cumulativeTotal}</strong>
                  {expectedQty != null ? ` of ${expectedQty}` : ""}.
                </p>
              )}
              {priorLoading && <p className="text-xs text-muted-foreground">Checking earlier receipts…</p>}
              {docQtys.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No quantity was recorded on the PO/PI for this delivery, so nothing can be cross-checked.
                </p>
              ) : allMatch ? (
                <p className="text-xs">Everything matches — the PO/PI will close once the tax invoice is uploaded.</p>
              ) : (
                <p className="text-xs">
                  {docMismatch && "The PO and PI quantities differ. "}
                  {stockMismatch &&
                    (remainingQty != null && remainingQty > 0
                      ? `${remainingQty} still pending — book the balance later against this same PO/PI. `
                      : remainingQty != null && remainingQty < 0
                      ? `${Math.abs(remainingQty)} more than the document quantity has been received. `
                      : "The stock received does not match the document quantity. ")}
                  You can still finish, but the PO/PI will stay <strong>open</strong> so the balance can be received
                  later.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {sessionEntries.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label className="text-xs text-muted-foreground">
              Logged this session ({sessionEntries.length} {sessionEntries.length === 1 ? "line" : "lines"})
            </Label>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant={logView === "grid" ? "default" : "outline"}
                onClick={() => setLogView("grid")}
              >
                <LayoutGrid className="h-4 w-4 mr-1.5" />
                Grid
              </Button>
              <Button
                type="button"
                size="sm"
                variant={logView === "list" ? "default" : "outline"}
                onClick={() => setLogView("list")}
              >
                <Rows3 className="h-4 w-4 mr-1.5" />
                List
              </Button>
            </div>
          </div>
          <SessionLog
              entries={sessionEntries}
              view={logView}
              onEditQty={handleEditEntryQty}
              onDelete={handleDeleteEntry}
              busyId={rowBusyId}
            />
        </div>
      )}

      <div className="flex justify-end">
        <Button variant={sessionEntries.length > 0 ? "default" : "outline"} onClick={handleContinue}>
          Continue to tax invoice
        </Button>
      </div>
    </div>
  );
}