import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectContent, SelectItem, SelectValue } from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  TableEmpty,
} from "@/components/ui/table";
import api from "@/lib/api";
import { SortableHead, useSort } from "@/components/SortableHead";
import CategorySelect from "@/components/CategorySelect";
import PriceTrendChart from "@/components/PriceTrendChart";
import RndStockHover from "@/components/RndStockHover";
import SampleStockHover from "@/components/SampleStockHover";
import MiscStockMenu from "@/components/MiscStockMenu";
import IqcStockDialog from "@/pages/IqcStock";
import { useAuth } from "@/lib/auth";
import {
  Search,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  ShieldCheck,
  ShieldX,
  ShieldAlert,
  Clock,
  GitBranchPlus,
  PackagePlus,
  Pencil,
  Trash2,
  Copy,
  Columns3,
  X,
  Save,
  Plus,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  History,
  ArrowDownToLine,
  ArrowUpFromLine,
  Sparkles,
  Download,
  Paperclip,
  ClipboardList,
  ExternalLink,
  Boxes,
} from "lucide-react";
import { fmtQty } from "@/lib/utils";
import LowStockDot from "@/components/LowStockDot";
import StockMismatchFlag from "@/components/StockMismatchFlag";
import { isLowStock, LOW_STOCK_THRESHOLD } from "@/lib/stockLevel";

/**
 * Column descriptor for the Parts master table.
 */
const COLUMNS = [
  {
    key: "ttUniquePartNumber",
    label: "TT part number",
    width: "w-[12%]",
    align: "left",
    sortValue: (p) => (p.ttUniquePartNumber || "").toLowerCase(),
  },
  {
    key: "itemDescription",
    label: "Description",
    // No fixed width — every other column below is trimmed to a compact
    // fixed size, so this one absorbs whatever space is left over. Kept
    // on a single line (see the row render below); the table stays
    // within the viewport, so no horizontal scrollbar is needed either.
    width: "w-auto",
    align: "left",
    sortValue: (p) => (p.itemDescription || "").toLowerCase(),
  },
  {
    key: "manufacturerPartNumber",
    label: "Mfr part no.",
    width: "w-[10%]",
    align: "left",
    sortValue: (p) => (p.manufacturerPartNumber || "").toLowerCase(),
  },
  {
    key: "category",
    label: "Category",
    width: "w-[9%]",
    align: "left",
    sortValue: (p) => (p.category || "").toLowerCase(),
  },
  {
    key: "vendors",
    label: "Vendor(s)",
    width: "w-[11%]",
    align: "left",
    sortValue: (p) =>
      (p.vendors && p.vendors.length ? p.vendors[0].companyName : "").toLowerCase(),
  },
  {
    key: "quantityInStock",
    label: "Stock",
    width: "w-[6%]",
    align: "right",
    sortValue: (p) => Number(p.quantityInStock ?? 0),
  },
  {
    key: "totalQtyInKits",
    label: "In kits",
    width: "w-[7%]",
    align: "right",
    sortValue: (p) => Number(p.totalQtyInKits ?? 0),
  },
  {
    // "MISC stock" — the figure shown depends on the view picked from the
    // header dropdown (R&D / Rejected / Issued samples), so the real sort value is worked
    // out in the component (see miscValue); this one is only a fallback.
    key: "miscStock",
    label: "MISC",
    width: "w-[10%]",
    align: "right",
    sortValue: (p) => Number(p.rndStock ?? 0),
  },
  {
    key: "isAlternatePart",
    label: "Alt?",
    width: "w-[6%]",
    align: "left",
    sortValue: (p) => (p.isAlternatePart ? 1 : 0),
  },
];

const fmtDate = (d) =>
  d
    ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "—";

const fmtDateTime = (d) =>
  d
    ? new Date(d).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const fmtPrice = (n) =>
  n === null || n === undefined || Number.isNaN(Number(n))
    ? "—"
    : Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });


/* ------------------------------------------------------------------ *
 * Edit an approval request — ADMIN ONLY.
 * Available on the Pending, Approved AND Rejected tabs so a wrong
 * description / category / mfr number can be corrected after the call.
 * ------------------------------------------------------------------ */
const REQUEST_FIELDS = [
  { key: "itemDescription", label: "Description", full: true },
  { key: "manufacturerPartNumber", label: "Manufacturer part no." },
  { key: "typeOfPart", label: "Type of part" },
  { key: "companyCode", label: "Company code" },
  { key: "category", label: "Category" },
  { key: "partTypeBatchNo", label: "Part type / batch no." },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price per unit" },
];

const REQUEST_STATUSES = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
];

function EditRequestDialog({ request, onClose, onSaved }) {
  const [form, setForm] = useState(() => {
    const base = {};
    REQUEST_FIELDS.forEach((f) => {
      base[f.key] = request?.newPart?.[f.key] ?? "";
    });
    return {
      ...base,
      proposedQuantity: request?.proposedQuantity ?? "",
      requestRemarks: request?.requestRemarks ?? "",
      reviewRemarks: request?.reviewRemarks ?? "",
      status: request?.status ?? "pending",
    };
  });
  const [saving, setSaving] = useState(false);
  const [photoFile, setPhotoFile] = useState(null);
  const photoPreview = useMemo(
    () => (photoFile ? URL.createObjectURL(photoFile) : ""),
    [photoFile]
  );
  useEffect(() => () => photoPreview && URL.revokeObjectURL(photoPreview), [photoPreview]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (!String(form.itemDescription || "").trim()) {
      toast.error("Description is required");
      return;
    }
    setSaving(true);
    try {
      const newPart = {};
      REQUEST_FIELDS.forEach((f) => {
        newPart[f.key] = form[f.key];
      });
      const fd = new FormData();
      fd.append("newPart", JSON.stringify(newPart));
      fd.append("proposedQuantity", form.proposedQuantity ?? "");
      fd.append("requestRemarks", form.requestRemarks ?? "");
      fd.append("reviewRemarks", form.reviewRemarks ?? "");
      fd.append("status", form.status);
      if (photoFile) fd.append("photo", photoFile);
      const { data } = await api.patch(`/part-approvals/${request._id}`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Request updated — the requester has been notified");
      onSaved?.(data);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the request");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        {/* sticky header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">Edit part request</h2>
            <p className="break-all text-xs text-muted-foreground">
              {request.requestType === "alternate_part"
                ? `Alternate of ${request.alternateOfPart?.ttUniquePartNumber || "—"}`
                : "New part number"}{" "}
              · raised {fmtDate(request.createdAt)}
              {request.requestedBy ? ` by ${request.requestedBy}` : ""}
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {REQUEST_FIELDS.map((f) => (
              <div key={f.key} className={f.full ? "sm:col-span-2" : ""}>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {f.label}
                </label>
                {f.key === "category" ? (
                  <CategorySelect value={form.category} onChange={(v) => set("category", v)} />
                ) : f.key === "price" ? (
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.price ?? ""}
                    onChange={(e) => set("price", e.target.value)}
                  />
                ) : (
                  <Input value={form[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} />
                )}
              </div>
            ))}

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Proposed qty
              </label>
              <Input
                type="number"
                className="font-mono-tech"
                value={form.proposedQuantity ?? ""}
                onChange={(e) => set("proposedQuantity", e.target.value)}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Status
              </label>
              <div className="flex gap-1">
                {REQUEST_STATUSES.map((s) => (
                  <Button
                    key={s.key}
                    type="button"
                    size="sm"
                    variant={form.status === s.key ? "default" : "outline"}
                    onClick={() => set("status", s.key)}
                  >
                    {s.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Part photo (JPEG / PNG)
              </label>
              <div className="flex items-start gap-3">
                {(photoPreview || request.newPart?.photoUrl) ? (
                  <a
                    href={photoPreview || request.newPart.photoUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0"
                  >
                    <img
                      src={photoPreview || request.newPart.photoUrl}
                      alt="Part"
                      className="h-20 w-20 rounded border border-border object-cover"
                    />
                  </a>
                ) : (
                  <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded border border-dashed border-border text-[10px] text-muted-foreground">
                    No photo
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <Input
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                  />
                  {photoFile ? (
                    <p className="mt-1 truncate text-xs text-warning">
                      Will replace the current photo with {photoFile.name} on save.
                    </p>
                  ) : request.newPart?.photoUrl ? (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Choose a file to replace the current photo.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Requester remarks
              </label>
              <Input
                value={form.requestRemarks}
                onChange={(e) => set("requestRemarks", e.target.value)}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Admin remarks
              </label>
              <Input
                value={form.reviewRemarks}
                onChange={(e) => set("reviewRemarks", e.target.value)}
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Save className="mr-1 h-4 w-4" />
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Raise a new / alternate part number request from the Parts master —
 * shown when a search comes up empty and the user holds "part.request".
 * Mirrors the flow in the Receive material section, minus the stock
 * quantity (nothing is booked here — it just queues an approval).
 * ------------------------------------------------------------------ */
function NewPartRequestDialog({ initialSearch = "", onClose, onCreated }) {
  const { user } = useAuth();
  const [isAlternate, setIsAlternate] = useState(false);
  const [alternateSearch, setAlternateSearch] = useState("");
  const [alternateOfPart, setAlternateOfPart] = useState(null);
  const [searchingAlternate, setSearchingAlternate] = useState(false);
  const [form, setForm] = useState({
    itemDescription: initialSearch || "",
    manufacturerPartNumber: "",
    typeOfPart: "",
    companyCode: "",
    category: "",
    partTypeBatchNo: "",
    unit: "",
    price: "",
  });
  const [proposedQuantity, setProposedQuantity] = useState("");
  const [requestRemarks, setRequestRemarks] = useState("");
  const [photoFile, setPhotoFile] = useState(null);
  const [datasheetFile, setDatasheetFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    const term = alternateSearch.trim();
    if (!term) {
      setAlternateOfPart(null);
      return undefined;
    }
    setSearchingAlternate(true);
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get("/parts", { params: { search: term } });
        setAlternateOfPart(data[0] || null);
      } catch {
        setAlternateOfPart(null);
      } finally {
        setSearchingAlternate(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [alternateSearch]);

  const submit = async (e) => {
    e.preventDefault();
    if (
      !form.itemDescription.trim() ||
      !form.companyCode.trim() ||
      !form.category.trim() ||
      !form.partTypeBatchNo.trim()
    ) {
      toast.error("Item description, company code, category and part type/batch no. are required");
      return;
    }
    if (isAlternate && !alternateOfPart) {
      toast.error("Search for and select the part this is an alternate of");
      return;
    }
    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append("requestType", isAlternate ? "alternate_part" : "new_part_number");
      Object.entries(form).forEach(([k, v]) => fd.append(k, v ?? ""));
      if (isAlternate && alternateOfPart) fd.append("alternateOfPartId", alternateOfPart._id);
      fd.append("searchTerm", initialSearch || "");
      if (proposedQuantity) fd.append("proposedQuantity", String(Number(proposedQuantity)));
      fd.append("requestedBy", user?.name || user?.username || "");
      fd.append("requestRemarks", requestRemarks);
      if (photoFile) fd.append("photo", photoFile);
      if (datasheetFile) fd.append("datasheet", datasheetFile);

      await api.post("/part-approvals", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      toast.success("Sent for approval — the admin will review it in the Parts approvals panel");
      onCreated?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not send the part for approval");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">Request a new part number</h2>
            <p className="text-xs text-muted-foreground">
              Not in the master database yet — fill in the details and send it for approval.
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-4">
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2 mb-4">
            <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
            <p>
              This part number has to be approved by the admin before it appears in the master. Nothing is
              added to the database until then.
            </p>
          </div>

          <div className="mb-4 flex flex-col sm:flex-row gap-2">
            <Button
              type="button"
              variant={!isAlternate ? "default" : "outline"}
              className="flex-1 justify-start"
              onClick={() => setIsAlternate(false)}
            >
              <PackagePlus className="h-4 w-4 mr-2" />
              Brand-new part
            </Button>
            <Button
              type="button"
              variant={isAlternate ? "default" : "outline"}
              className="flex-1 justify-start"
              onClick={() => setIsAlternate(true)}
            >
              <GitBranchPlus className="h-4 w-4 mr-2" />
              Alternate of an existing part
            </Button>
          </div>

          {isAlternate && (
            <div className="space-y-1.5 mb-4">
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Search the part this is an alternate of
              </label>
              <Input
                placeholder="Part number or description"
                value={alternateSearch}
                onChange={(e) => setAlternateSearch(e.target.value)}
              />
              {searchingAlternate && (
                <p className="text-xs text-muted-foreground">Searching…</p>
              )}
              {!searchingAlternate && alternateSearch.trim() && !alternateOfPart && (
                <p className="text-xs text-destructive">No match found for "{alternateSearch}".</p>
              )}
              {alternateOfPart && (
                <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1">
                  <ArrowRight className="h-3 w-3" />
                  <span className="font-mono bg-muted rounded px-1.5 py-0.5">
                    {alternateOfPart.ttUniquePartNumber}
                  </span>
                  {alternateOfPart.itemDescription}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Item description
              </label>
              <Input
                value={form.itemDescription}
                onChange={(e) => set("itemDescription", e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Manufacturer part no. (optional)
              </label>
              <Input
                value={form.manufacturerPartNumber}
                onChange={(e) => set("manufacturerPartNumber", e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Type of part (optional)
              </label>
              <Input
                value={form.typeOfPart}
                onChange={(e) => set("typeOfPart", e.target.value)}
                placeholder="PCB, MECHANICAL, ..."
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Company code
              </label>
              <Input
                value={form.companyCode}
                onChange={(e) => set("companyCode", e.target.value)}
                placeholder="TT"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Category
              </label>
              <CategorySelect value={form.category} onChange={(v) => set("category", v)} />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Part type / batch no.
              </label>
              <Input
                value={form.partTypeBatchNo}
                onChange={(e) => set("partTypeBatchNo", e.target.value)}
                placeholder="FAN"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Unit (optional)
              </label>
              <Input
                value={form.unit}
                onChange={(e) => set("unit", e.target.value)}
                placeholder="PCS, KG, MTR, ..."
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Price per unit (optional)
              </label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={form.price}
                onChange={(e) => set("price", e.target.value)}
                placeholder="Rate per unit, e.g. 12.50"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Expected quantity (optional)
              </label>
              <Input
                type="number"
                min="0.001"
                step="any"
                value={proposedQuantity}
                onChange={(e) => setProposedQuantity(e.target.value)}
                placeholder="Booked later, after approval — decimals allowed"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Part photo (JPEG, optional)
              </label>
              <Input
                type="file"
                accept="image/jpeg"
                onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Datasheet (PDF, optional)
              </label>
              <Input
                type="file"
                accept="application/pdf"
                onChange={(e) => setDatasheetFile(e.target.files?.[0] || null)}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Remarks for the approver (optional)
              </label>
              <Textarea
                rows={2}
                value={requestRemarks}
                onChange={(e) => setRequestRemarks(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              <ShieldCheck className="mr-1 h-4 w-4" />
              {submitting ? "Sending…" : "Send for approval"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * "My part requests" — visible to anyone holding "part.request" who is
 * NOT an approver, so they can track what they raised without seeing
 * the full admin queue.
 * ------------------------------------------------------------------ */
function MyPartRequests({ reloadKey, onRequestNew }) {
  const [tab, setTab] = useState("pending");
  const [requests, setRequests] = useState([]);
  const sort = useSort();
  const sortedRequests = sort.apply(requests, {
    raised: (r) => (r.createdAt ? new Date(r.createdAt).getTime() : null),
    part: (r) => r.newPart?.itemDescription,
    type: (r) => (r.requestType === "alternate_part" ? "Alternate" : "New part"),
    vendor: (r) => r.vendor?.companyName,
    qty: (r) => (r.proposedQuantity == null ? null : Number(r.proposedQuantity)),
    status: (r) => r.status,
  });
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const status = tab === "approved" ? "approved,consumed" : tab;
      const { data } = await api.get("/part-approvals", { params: { status, mine: 1 } });
      setRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not load your requests");
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load, reloadKey]);

  const TABS = [
    { key: "pending", label: "Pending" },
    { key: "approved", label: "Approved" },
    { key: "rejected", label: "Rejected" },
  ];

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <div>
          <CardTitle className="text-base font-display flex items-center gap-2">
            My part number requests
            {tab === "pending" && requests.length > 0 && (
              <Badge variant="warning">{requests.length} waiting</Badge>
            )}
          </CardTitle>
          <CardDescription>
            New or alternate part numbers you've raised, and their approval status.
          </CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            {TABS.map((t) => (
              <Button
                key={t.key}
                type="button"
                size="sm"
                variant={tab === t.key ? "default" : "outline"}
                onClick={() => setTab(t.key)}
              >
                {t.label}
              </Button>
            ))}
          </div>
          <Button type="button" size="sm" onClick={onRequestNew}>
            <Plus className="h-3.5 w-3.5 mr-1" />
            New part request
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
<SortableHead label="Raised" sortKey="raised" sort={sort.sort} onSort={sort.toggle} className="w-[110px]" />
              <SortableHead label="Proposed part" sortKey="part" sort={sort.sort} onSort={sort.toggle} />
              <SortableHead label="Type" sortKey="type" sort={sort.sort} onSort={sort.toggle} className="w-[150px]" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className="w-[220px]" align="right" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && <TableEmpty colSpan={4}>Loading…</TableEmpty>}
            {!loading && requests.length === 0 && (
              <TableEmpty colSpan={4}>
                {tab === "pending" ? "Nothing waiting for approval." : `No ${tab} requests.`}
              </TableEmpty>
            )}
            {!loading &&
              sortedRequests.map((r) => (
                <TableRow key={r._id}>
                  <TableCell className="text-xs text-muted-foreground">{fmtDate(r.createdAt)}</TableCell>
                  <TableCell className="overflow-hidden">
                    <p className="truncate font-medium" title={r.newPart?.itemDescription}>
                      {r.newPart?.itemDescription}
                    </p>
                    <p className="truncate text-xs text-muted-foreground font-mono-tech">
                      {[r.newPart?.companyCode, r.newPart?.category, r.newPart?.partTypeBatchNo]
                        .filter(Boolean)
                        .join(" / ")}
                    </p>
                  </TableCell>
                  <TableCell>
                    {r.requestType === "alternate_part" ? (
                      <Badge variant="secondary" className="gap-1">
                        <GitBranchPlus className="h-3 w-3" />
                        Alternate
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="gap-1">
                        <PackagePlus className="h-3 w-3" />
                        New part
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Badge
                      variant={
                        r.status === "rejected"
                          ? "destructive"
                          : r.status === "pending"
                          ? "warning"
                          : r.status === "consumed"
                          ? "secondary"
                          : "success"
                      }
                    >
                      {r.status === "pending"
                        ? "Awaiting approval"
                        : r.status === "consumed" || r.status === "approved"
                        ? `Created ${r.createdPart?.ttUniquePartNumber || ""}`.trim()
                        : "Rejected"}
                    </Badge>
                    {r.reviewRemarks ? (
                      <p className="mt-1 truncate text-xs text-muted-foreground" title={r.reviewRemarks}>
                        {r.reviewRemarks}
                      </p>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Approval queue — ADMIN ONLY (rendered only when can("part.approve"))
 * ------------------------------------------------------------------ */
function PartApprovals({ onApproved, canRequest, onRequestNew }) {
  const [tab, setTab] = useState("pending"); // pending | approved | rejected
  const [requests, setRequests] = useState([]);
  const sort = useSort();
  const sortedRequests = sort.apply(requests, {
    raised: (r) => (r.createdAt ? new Date(r.createdAt).getTime() : null),
    part: (r) => r.newPart?.itemDescription,
    type: (r) => (r.requestType === "alternate_part" ? "Alternate" : "New part"),
    vendor: (r) => r.vendor?.companyName,
    qty: (r) => (r.proposedQuantity == null ? null : Number(r.proposedQuantity)),
    status: (r) => r.status,
  });
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [editingReq, setEditingReq] = useState(null);
  const [collapsed, setCollapsed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const status = tab === "approved" ? "approved,consumed" : tab;
      const { data } = await api.get("/part-approvals", { params: { status } });
      setRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not load approval requests");
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    load();
  }, [load]);

  const review = async (req, action) => {
    let reviewRemarks = "";
    if (action === "reject") {
      reviewRemarks = window.prompt("Reason for rejecting this part number?") || "";
      if (!reviewRemarks.trim()) return;
    }

    setBusyId(req._id);
    try {
      await api.patch(`/part-approvals/${req._id}/${action}`, { reviewRemarks });
      toast.success(
        action === "approve"
          ? "Part number approved — the requester has been notified"
          : "Part number rejected — the requester has been notified"
      );
      await load();
      if (action === "approve") onApproved?.();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the request");
    } finally {
      setBusyId(null);
    }
  };

  const TABS = [
    { key: "pending", label: "Pending" },
    { key: "approved", label: "Approved" },
    { key: "rejected", label: "Rejected" },
  ];

  return (
    <Card className="mb-6">
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-start gap-2 text-left"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
        >
          {collapsed ? (
            <ChevronDown className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronUp className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
          )}
          <div className="min-w-0">
            <CardTitle className="text-base font-display flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-accent" />
              Part number approvals
              <Badge variant="outline">Admin</Badge>
              {tab === "pending" && requests.length > 0 && (
                <Badge variant="warning">{requests.length} waiting</Badge>
              )}
            </CardTitle>
            <CardDescription>
              New and alternate part numbers raised during material receiving. Stock can only be
              booked after the number is approved here.
            </CardDescription>
          </div>
        </button>
        {!collapsed && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1">
              {TABS.map((t) => (
                <Button
                  key={t.key}
                  type="button"
                  size="sm"
                  variant={tab === t.key ? "default" : "outline"}
                  onClick={() => setTab(t.key)}
                >
                  {t.label}
                </Button>
              ))}
            </div>
            {canRequest && (
              <Button type="button" size="sm" onClick={onRequestNew}>
                <Plus className="h-3.5 w-3.5 mr-1" />
                New part request
              </Button>
            )}
          </div>
        )}
      </CardHeader>
      {!collapsed && (
      <CardContent>
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
<SortableHead label="Raised" sortKey="raised" sort={sort.sort} onSort={sort.toggle} className="w-[110px]" />
              <SortableHead label="Proposed part" sortKey="part" sort={sort.sort} onSort={sort.toggle} />
              <SortableHead label="Type" sortKey="type" sort={sort.sort} onSort={sort.toggle} className="w-[150px]" />
              <SortableHead label="Vendor" sortKey="vendor" sort={sort.sort} onSort={sort.toggle} className="w-[160px]" />
              <SortableHead label="Qty" sortKey="qty" sort={sort.sort} onSort={sort.toggle} className="w-[80px]" align="right" />
              <SortableHead label="Status" sortKey="status" sort={sort.sort} onSort={sort.toggle} className="w-[190px]" align="right" />
              <TableHead className="w-[60px] text-right">Edit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && <TableEmpty colSpan={7}>Loading…</TableEmpty>}
            {!loading && requests.length === 0 && (
              <TableEmpty colSpan={7}>
                {tab === "pending" ? "Nothing waiting for approval." : `No ${tab} requests.`}
              </TableEmpty>
            )}
            {!loading &&
              sortedRequests.map((r) => (
                <TableRow key={r._id}>
                  <TableCell className="text-xs text-muted-foreground">
                    {fmtDate(r.createdAt)}
                    {r.requestedBy ? (
                      <span className="block truncate" title={r.requestedBy}>
                        by {r.requestedBy}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="overflow-hidden">
                    <p className="truncate font-medium" title={r.newPart?.itemDescription}>
                      {r.newPart?.itemDescription}
                    </p>
                    <p className="truncate text-xs text-muted-foreground font-mono-tech">
                      {[r.newPart?.companyCode, r.newPart?.category, r.newPart?.partTypeBatchNo]
                        .filter(Boolean)
                        .join(" / ")}
                      {r.newPart?.manufacturerPartNumber
                        ? ` · Mfr: ${r.newPart.manufacturerPartNumber}`
                        : ""}
                    </p>
                    {r.requestRemarks ? (
                      <p className="truncate text-xs text-muted-foreground">{r.requestRemarks}</p>
                    ) : null}
                    {(r.newPart?.photoUrl || r.newPart?.datasheetUrl) && (
                      <p className="mt-0.5 flex gap-2 text-xs">
                        {r.newPart?.photoUrl && (
                          <a
                            href={r.newPart.photoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline text-muted-foreground"
                          >
                            Photo
                          </a>
                        )}
                        {r.newPart?.datasheetUrl && (
                          <a
                            href={r.newPart.datasheetUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="underline text-muted-foreground"
                          >
                            Datasheet
                          </a>
                        )}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.requestType === "alternate_part" ? (
                      <div className="space-y-1">
                        <Badge variant="secondary" className="gap-1">
                          <GitBranchPlus className="h-3 w-3" />
                          Alternate
                        </Badge>
                        <p className="truncate text-xs text-muted-foreground">
                          of {r.alternateOfPart?.ttUniquePartNumber || "—"}
                        </p>
                      </div>
                    ) : (
                      <Badge variant="outline" className="gap-1">
                        <PackagePlus className="h-3 w-3" />
                        New part
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell className="truncate text-sm" title={r.vendor?.companyName}>
                    {r.vendor?.companyName || "—"}
                  </TableCell>
                  <TableCell className="text-right font-mono-tech">
                    {r.proposedQuantity ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.status === "pending" ? (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          className="h-7 gap-1 px-2.5 text-xs"
                          disabled={busyId === r._id}
                          onClick={() => review(r, "approve")}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1 px-2.5 text-xs"
                          disabled={busyId === r._id}
                          onClick={() => review(r, "reject")}
                        >
                          <ShieldX className="h-3 w-3" />
                          Reject
                        </Button>
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <Badge
                          variant={
                            r.status === "rejected"
                              ? "destructive"
                              : r.status === "consumed"
                              ? "secondary"
                              : "success"
                          }
                        >
                          {r.status === "consumed" || r.status === "approved"
                            ? `Created ${r.createdPart?.ttUniquePartNumber || ""}`.trim()
                            : "Rejected"}
                        </Badge>
                        <p className="text-xs text-muted-foreground flex items-center justify-end gap-1">
                          <Clock className="h-3 w-3" />
                          {fmtDate(r.reviewedAt)}
                          {r.reviewedBy ? ` · ${r.reviewedBy}` : ""}
                        </p>
                        {r.reviewRemarks ? (
                          <p
                            className="truncate text-xs text-muted-foreground"
                            title={r.reviewRemarks}
                          >
                            {r.reviewRemarks}
                          </p>
                        ) : null}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 w-7 p-0"
                      title="Edit this request"
                      disabled={r.status === "consumed"}
                      onClick={() => setEditingReq(r)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </CardContent>
      )}

      {editingReq && (
        <EditRequestDialog
          request={editingReq}
          onClose={() => setEditingReq(null)}
          onSaved={(updated) => {
            setRequests((list) =>
              // a status change moves the row out of the tab currently shown
              updated.status === (tab === "approved" ? updated.status : tab) ||
              (tab === "approved" && ["approved", "consumed"].includes(updated.status))
                ? list.map((x) => (x._id === updated._id ? updated : x))
                : list.filter((x) => x._id !== updated._id)
            );
            onApproved?.();
          }}
        />
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ *
 * Edit part popup — ADMIN ONLY
 * ------------------------------------------------------------------ */
const fileNameFromUrl = (url) => (url ? String(url).split("/").pop() : "");

const EDIT_FIELDS = [
  { key: "ttUniquePartNumber", label: "TT part number", mono: true },
  { key: "itemDescription", label: "Description", full: true },
  { key: "manufacturerPartNumber", label: "Manufacturer part no." },
  { key: "typeOfPart", label: "Type of part" },
  { key: "companyCode", label: "Company code" },
  { key: "category", label: "Category" },
  { key: "partTypeBatchNo", label: "Part type / batch no." },
  { key: "hsnCode", label: "HSN code" },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price per unit" },
];

function EditPartDialog({ part, onClose, onSaved }) {
  const [form, setForm] = useState(() => {
    const base = {};
    EDIT_FIELDS.forEach((f) => {
      base[f.key] = part?.[f.key] ?? "";
    });
    base.isAlternatePart = Boolean(part?.isAlternatePart);
    base.adminOnlyStockEntry = Boolean(part?.adminOnlyStockEntry);
    base.remarks = part?.remarks ?? "";
    return base;
  });
  const [stockQty, setStockQty] = useState(String(part?.quantityInStock ?? 0));
  const [photoFile, setPhotoFile] = useState(null);
  const [datasheetFile, setDatasheetFile] = useState(null);
  const [saving, setSaving] = useState(false);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (!String(form.itemDescription || "").trim()) {
      toast.error("Description is required");
      return;
    }
    const nextStock = Number(stockQty);
    if (stockQty === "" || Number.isNaN(nextStock) || nextStock < 0) {
      toast.error("Stock quantity must be zero or a positive number");
      return;
    }
    setSaving(true);
    try {
      let data;
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => fd.append(k, v ?? ""));
      if (photoFile) fd.append("photo", photoFile);
      if (datasheetFile) fd.append("datasheet", datasheetFile);
      ({ data } = await api.patch(`/parts/${part._id}`, fd, {
        headers: { "Content-Type": "multipart/form-data" },
      }));

      // The stock quantity is a separate field on purpose — it's adjusted
      // through its own endpoint (a delta), not the general part-edit one,
      // so manual corrections here can never be confused with quantity
      // that came from an actual stock entry.
      const currentStock = Number(data.quantityInStock ?? part.quantityInStock ?? 0);
      if (nextStock !== currentStock) {
        const delta = nextStock - currentStock;
        const res = await api.patch(`/parts/${part._id}/stock`, { quantity: delta });
        data = { ...data, quantityInStock: res.data.quantityInStock };
      }

      toast.success("Part updated");
      onSaved?.(data);
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the part");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        {/* sticky header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">Edit part</h2>
            <p className="break-all text-xs text-muted-foreground">
              {part.ttUniquePartNumber} · stock {fmtQty(part.quantityInStock)} · R&amp;D stock{" "}
              {fmtQty(part.rndStock)} · samples out {fmtQty(part.sampleStock)}
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <form onSubmit={submit} className="flex-1 overflow-y-auto px-5 py-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {EDIT_FIELDS.map((f) => (
              <div key={f.key} className={f.full ? "sm:col-span-2" : ""}>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {f.label}
                </label>
                {f.key === "category" ? (
                  <CategorySelect value={form.category} onChange={(v) => set("category", v)} />
                ) : f.key === "price" ? (
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.price ?? ""}
                    onChange={(e) => set("price", e.target.value)}
                  />
                ) : (
                  <Input
                    value={form[f.key] ?? ""}
                    className={f.mono ? "font-mono-tech" : ""}
                    onChange={(e) => set(f.key, e.target.value)}
                  />
                )}
              </div>
            ))}

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Stock quantity
              </label>
              <Input
                type="number"
                min="0"
                className="font-mono-tech"
                value={stockQty}
                onChange={(e) => setStockQty(e.target.value)}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Manually correct the quantity in stock. This does not go through a stock entry / tax invoice.
              </p>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Remarks
              </label>
              <Input value={form.remarks} onChange={(e) => set("remarks", e.target.value)} />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Part photo (JPEG)
              </label>
              <Input type="file" accept="image/jpeg" onChange={(e) => setPhotoFile(e.target.files?.[0] || null)} />
              {part?.photoUrl && !photoFile && (
                <p className="mt-1 text-xs text-muted-foreground truncate">
                  Current:{" "}
                  <a href={part.photoUrl} target="_blank" rel="noreferrer" className="underline">
                    {fileNameFromUrl(part.photoUrl)}
                  </a>{" "}
                  — choose a file to replace it.
                </p>
              )}
              {photoFile && (
                <p className="mt-1 text-xs text-warning truncate">
                  Will replace the current photo with {photoFile.name} on save.
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Datasheet (PDF)
              </label>
              <Input
                type="file"
                accept="application/pdf"
                onChange={(e) => setDatasheetFile(e.target.files?.[0] || null)}
              />
              {part?.datasheetUrl && !datasheetFile && (
                <p className="mt-1 text-xs text-muted-foreground truncate">
                  Current:{" "}
                  <a href={part.datasheetUrl} target="_blank" rel="noreferrer" className="underline">
                    {fileNameFromUrl(part.datasheetUrl)}
                  </a>{" "}
                  — choose a file to replace it.
                </p>
              )}
              {datasheetFile && (
                <p className="mt-1 text-xs text-warning truncate">
                  Will replace the current datasheet with {datasheetFile.name} on save.
                </p>
              )}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="h-3.5 w-3.5"
                checked={form.isAlternatePart}
                onChange={(e) => set("isAlternatePart", e.target.checked)}
              />
              This is an alternate part
            </label>

            <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-secondary/40 p-2.5 text-sm sm:col-span-2">
              <input
                type="checkbox"
                className="mt-0.5 h-3.5 w-3.5"
                checked={form.adminOnlyStockEntry}
                onChange={(e) => set("adminOnlyStockEntry", e.target.checked)}
              />
              <span>
                Only an admin can enter stock for this part
                <span className="block text-[11px] text-muted-foreground">
                  When ticked, normal users cannot book received stock, add IQC lines, import, return kit
                  parts, or correct the stock quantity for this part. Admins are not affected.
                </span>
              </span>
            </label>
          </div>

          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              <Save className="mr-1 h-4 w-4" />
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Part details popup — read-only, opened by clicking any row.
 * Fetches the full record (with alternate-part linkage populated) since
 * the master table list doesn't carry everything.
 * ------------------------------------------------------------------ */
const DETAIL_FIELDS = [
  { key: "ttUniquePartNumber", label: "TT part number", mono: true },
  { key: "itemDescription", label: "Description", full: true },
  { key: "manufacturerPartNumber", label: "Manufacturer part no.", mono: true },
  { key: "typeOfPart", label: "Type of part" },
  { key: "companyCode", label: "Company code" },
  { key: "category", label: "Category" },
  { key: "partTypeBatchNo", label: "Part type / batch no." },
  { key: "hsnCode", label: "HSN code" },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price per unit" },
];

function PartDetailsDialog({ partId, onClose, onPartUpdated, initialShowHistory = false }) {
  const [part, setPart] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showHistory, setShowHistory] = useState(!!initialShowHistory);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get(`/parts/${partId}`)
      .then(({ data }) => {
        if (!cancelled) setPart(data);
      })
      .catch((err) => {
        toast.error(err.response?.data?.message || "Could not load part details");
        onClose();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [partId]);

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">Part details</h2>
            {part && (
              <p className="break-all text-xs text-muted-foreground">
                {part.ttUniquePartNumber}
              </p>
            )}
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>}

          {!loading && part && (
            <div className="space-y-5">
              {/* Photo pinned top-right; detail fields flow around it */}
              <div className="flow-root">
                <div className="float-right ml-4 mb-3 w-40">
                  {part.photoUrl ? (
                    <a
                      href={part.photoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block w-fit"
                      title="Open full-size photo"
                    >
                      <img
                        src={part.photoUrl}
                        alt={part.itemDescription}
                        className="h-40 w-40 rounded border border-border object-cover"
                      />
                    </a>
                  ) : (
                    <div className="flex h-40 w-40 items-center justify-center rounded border border-dashed border-border text-xs text-muted-foreground">
                      No photo
                    </div>
                  )}
                </div>

                <div className="text-[0px]">
                {DETAIL_FIELDS.map((f) => (
                  <div
                    key={f.key}
                    className={`inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3 ${
                      f.full ? "sm:w-full sm:pr-0" : ""
                    }`}
                  >
                    <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {f.label}
                    </p>
                    <p className={`text-sm ${f.mono ? "font-mono-tech" : ""}`}>
                      {part[f.key] || "—"}
                    </p>
                  </div>
                ))}

                <div className="inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Stock qty
                  </p>
                  <p className="font-mono-tech text-sm">{fmtQty(part.quantityInStock)}</p>
                </div>

                <div className="inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Qty in kits
                  </p>
                  <p className="font-mono-tech text-sm">
                    {fmtQty(part.totalQtyInKits)}
                    {part.kitTemplateCount ? (
                      <span className="ml-1.5 text-xs font-sans text-muted-foreground">
                        in {part.kitTemplateCount} saved kit template(s)
                      </span>
                    ) : null}
                  </p>
                </div>

                <div className="inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    R&amp;D stock
                  </p>
                  <p className="font-mono-tech text-sm">
                    <RndStockHover issues={part.rndIssues}>
                      <span>{fmtQty(part.rndStock)}</span>
                    </RndStockHover>
                  </p>
                </div>

                <div className="inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Vendor(s)
                  </p>
                  <p className="text-sm">
                    {part.vendors && part.vendors.length > 0
                      ? part.vendors.map((v) => v.companyName).join(" / ")
                      : "—"}
                  </p>
                </div>

                <div className="inline-block w-full align-top pb-3 sm:w-1/2 sm:pr-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Datasheet
                  </p>
                  {part.datasheetUrl ? (
                    <a
                      href={part.datasheetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-sm underline"
                    >
                      {fileNameFromUrl(part.datasheetUrl)}
                    </a>
                  ) : (
                    <p className="text-sm text-muted-foreground">—</p>
                  )}
                </div>

                <div className="inline-block w-full align-top pb-3">
                  <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Alternate part
                  </p>
                  {part.isAlternatePart ? (
                    <p className="text-sm">
                      <Badge variant="warning" className="mr-2">
                        Alternate
                      </Badge>
                      {part.alternateOf?.ttUniquePartNumber
                        ? `of ${part.alternateOf.ttUniquePartNumber}`
                        : ""}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground">—</p>
                  )}
                  {part.alternateParts?.length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Has alternates:{" "}
                      {part.alternateParts.map((p) => p.ttUniquePartNumber).join(", ")}
                    </p>
                  )}
                </div>

                {part.remarks && (
                  <div className="inline-block w-full align-top pb-3">
                    <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Remarks
                    </p>
                    <p className="text-sm">{part.remarks}</p>
                  </div>
                )}
              </div>
              </div>

              <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                <span>Added {fmtDate(part.createdAt)}</span>
                <span>Last updated {fmtDate(part.updatedAt)}</span>
                {part.lastEditedBy && <span>Last edited by {part.lastEditedBy}</span>}
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={() => setShowHistory(true)} disabled={!part}>
            <History className="mr-1.5 h-3.5 w-3.5" />
            History
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {showHistory && part && (
        <PartHistoryDialog
          part={part}
          onClose={() => setShowHistory(false)}
          onPartChanged={(updated) => {
            setPart((p) => (p ? { ...p, ...updated } : p));
            onPartUpdated?.(updated);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Part history — two tabs:
 *  - Stock movements: the bank-statement style ledger of every time
 *    stock for this part moved (received / issued), newest on top.
 *  - Documents: a log of when the photo / datasheet were uploaded,
 *    replaced or removed, so a lost file can be traced back.
 *
 * The documents tab is fetched lazily (only once the user switches to
 * it) from a separate endpoint, since it's a different data source
 * (document/audit trail rather than stock-entries / kit-issues).
 * ------------------------------------------------------------------ */
function PartHistoryDialog({ part, onClose, onPartChanged }) {
  const navigate = useNavigate();
  const { can: canDo } = useAuth();
  // The Issue Kit page is only open to people who can issue or save kits.
  const canOpenKits = !!(canDo?.("kit.issue") || canDo?.("kit.save"));
  const stockSort = useSort();
  const docSort = useSort();
  const kitSort = useSort();
  const [tab, setTab] = useState("stock"); // "stock" | "documents"

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
const [analysis, setAnalysis] = useState(null);
const [analysisLoading, setAnalysisLoading] = useState(false);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState("");
  const [docEntries, setDocEntries] = useState([]);
  const docsLoadedRef = useRef(false);
  const [kitsLoading, setKitsLoading] = useState(false);
  const [kitsError, setKitsError] = useState("");
  const [kitUsage, setKitUsage] = useState([]);
  const kitsLoadedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get(`/parts/${part._id}/history`)
      .then(({ data }) => {
        if (!cancelled) setData(data);
      })
      .catch((err) => {
        toast.error(err.response?.data?.message || "Could not load part history");
        onClose();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part._id]);
useEffect(() => {
  let cancelled = false;

  setAnalysisLoading(true);

  api
    .get(`/stock-entries/analysis/${part._id}`)
    .then(({ data }) => {
      if (!cancelled) setAnalysis(data);
    })
    .catch(() => {
      if (!cancelled) setAnalysis(null);
    })
    .finally(() => {
      if (!cancelled) setAnalysisLoading(false);
    });

  return () => {
    cancelled = true;
  };
}, [part._id]);
  // Documents tab loads lazily, the first time it's opened, rather than
  // up front alongside the stock ledger.
  useEffect(() => {
    if (tab !== "documents" || docsLoadedRef.current) return;
    docsLoadedRef.current = true;
    setDocsLoading(true);
    setDocsError("");
    api
      .get(`/parts/${part._id}/document-history`)
      .then(({ data }) => {
        setDocEntries(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        setDocEntries([]);
        setDocsError(err.response?.data?.message || "Could not load document history");
      })
      .finally(() => setDocsLoading(false));
  }, [tab, part._id]);

  // "Used in kits" tab loads lazily too — the BOM lookup across every kit
  // template only runs once the user actually asks to see it.
  useEffect(() => {
    if (tab !== "kits" || kitsLoadedRef.current) return;
    kitsLoadedRef.current = true;
    setKitsLoading(true);
    setKitsError("");
    api
      .get(`/parts/${part._id}/kits`)
      .then(({ data }) => {
        setKitUsage(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        setKitUsage([]);
        setKitsError(err.response?.data?.message || "Could not load kit usage");
      })
      .finally(() => setKitsLoading(false));
  }, [tab, part._id]);

  const entries = data?.entries || [];
  const sortedEntries = stockSort.apply(entries, {
    date: (e) => (e.date ? new Date(e.date).getTime() : null),
    party: (e) => e.party?.name,
    reference: (e) =>
      e.reference ? `${e.reference.type} ${e.reference.number || ""}`.trim() : e.taxInvoiceNumber,
    qty: (e) => (e.direction === "out" ? -1 : 1) * Number(e.quantity),
    price: (e) => {
      const r = e.price ?? part?.price;
      return r == null ? null : Number(r);
    },
    amount: (e) => {
      const r = e.price ?? part?.price;
      return r == null ? null : Number(r) * Number(e.quantity);
    },
    balance: (e) => (e.balance == null ? null : Number(e.balance)),
  });

  // Receipt lines ("in") live in the stock-entries collection; kit issue
  // lines ("out") live on a KitIssue document instead, so each entryType
  // is deleted through its own endpoint. Both endpoints restore/undo the
  // stock they had applied, mirroring what the ledger already shows.
  const deleteEntry = async (entry) => {
    const isKitIssue = entry.entryType === "kit_issue";
    const ok = window.confirm(
      isKitIssue
        ? `Undo this kit issue line? ${entry.quantity} unit(s) will be added back to the current stock.`
        : entry.stockApplied
        ? `Delete this history line? ${entry.quantity} unit(s) will be removed from the current stock as well.`
        : entry.iqcStatus === "in_iqc_stock"
        ? "Delete this history line? It is still in IQC stock (not inspected yet) so main stock is unaffected."
        : entry.iqcStatus === "rejected"
        ? "Delete this history line? It was rejected in IQC, so main stock is unaffected."
        : "Delete this history line? It was still pending (invoice not uploaded) so stock is unaffected."
    );
    if (!ok) return;
    setDeletingId(entry._id);
    try {
      if (isKitIssue) {
        await api.delete(`/kits/issues/${entry.issueId}/lines/${entry.lineId}`);
      } else {
        await api.delete(`/stock-entries/${entry._id}`);
      }
      toast.success(isKitIssue ? "Kit issue line reverted — stock restored" : "History entry deleted");
      // Refresh the ledger so the stock summary above stays accurate.
      api
        .get(`/parts/${part._id}/history`)
        .then(({ data: fresh }) => setData(fresh))
        .catch(() => {});
      setData((d) => {
        if (!d) return d;
        const remainingEntries = d.entries.filter((e) => e._id !== entry._id);
        const closingBalance = isKitIssue
          ? (d.closingBalance ?? 0) + entry.quantity
          : entry.stockApplied
          ? Math.max(0, (d.closingBalance ?? 0) - entry.quantity)
          : d.closingBalance ?? 0;
        return { ...d, entries: remainingEntries, closingBalance };
      });
      onPartChanged?.({
        _id: part._id,
        quantityInStock: isKitIssue
          ? (data.closingBalance ?? 0) + entry.quantity
          : entry.stockApplied
          ? Math.max(0, (data.closingBalance ?? 0) - entry.quantity)
          : data.closingBalance ?? 0,
      });
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete this history entry");
    } finally {
      setDeletingId(null);
    }
  };

  const TABS = [
    { key: "stock", label: "Stock movements", icon: History },
    { key: "documents", label: "Documents", icon: Paperclip },
    { key: "kits", label: "Used in kits", icon: Boxes },
  ];

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">Part history</h2>
            <p className="break-all text-xs text-muted-foreground">
              {part.ttUniquePartNumber} · {part.itemDescription}
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* tab switcher */}
        <div className="flex shrink-0 gap-1 border-b border-border bg-secondary/30 px-5 py-2">
          {TABS.map((t) => (
            <Button
              key={t.key}
              type="button"
              size="sm"
              variant={tab === t.key ? "default" : "outline"}
              onClick={() => setTab(t.key)}
            >
              <t.icon className="mr-1.5 h-3.5 w-3.5" />
              {t.label}
            </Button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {tab === "stock" && (
            <>
              {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>}

              {!loading && data && (
                <>
                {data.stockSummary && (
                  <Card className="mb-4 border-emerald-500/30">
                    <CardHeader>
                      <CardTitle className="flex items-center gap-2">
                        <Boxes className="h-4 w-4" />
                        Total stock — all in all
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="mb-3 grid grid-cols-2 gap-3 md:grid-cols-3">
                        <div className="rounded border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                          <div className="text-[11px] text-muted-foreground">Expected total stock</div>
                          <div className="font-mono-tech text-lg font-semibold">
                            {fmtQty(data.stockSummary.expectedTotal)}
                            <span className="ml-1 text-[11px] font-normal text-muted-foreground">
                              {data.stockSummary.unit}
                            </span>
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Main + IQC + awaiting invoice + R&amp;D
                          </div>
                        </div>
                        <div className="rounded border border-border p-2.5">
                          <div className="text-[11px] text-muted-foreground">All-in incl. kits &amp; consumed</div>
                          <div className="font-mono-tech text-lg font-semibold">
                            {fmtQty(data.stockSummary.allInTotal)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            Expected total + issued in kits + consumed
                          </div>
                        </div>
                        <div className="rounded border border-border p-2.5">
                          <div className="text-[11px] text-muted-foreground">Main stock (usable now)</div>
                          <div className="font-mono-tech text-lg font-semibold">
                            {fmtQty(data.stockSummary.mainStock)}
                          </div>
                          <div className="text-[10px] text-muted-foreground">Cleared IQC</div>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {[
                          { label: "Seeded qty", value: data.stockSummary.seededQty || 0, hint: "Opening stock from seeding sheet" },
                          { label: "In IQC stock", value: data.stockSummary.iqcStock, hint: "Awaiting inspection" },
                          { label: "Awaiting invoice", value: data.stockSummary.awaitingInvoice, hint: "Tax invoice not in yet" },
                          { label: "R&D stock", value: data.stockSummary.rndStock, hint: "Set aside for R&D" },
                          { label: "Issued samples", value: data.stockSummary.sampleStock, hint: "Out with buyers" },
                          { label: "Issued in kits", value: data.stockSummary.issuedInKits, hint: "Already sent out" },
                          { label: "Issued on invoices", value: data.stockSummary.issuedOnInvoices || 0, hint: "Sent out on tax invoices" },
                          { label: "Consumed (R&D)", value: data.stockSummary.consumedInRnd || 0, hint: "Used up" },
                          { label: "Rejected (IQC)", value: data.stockSummary.rejected, hint: "Not counted in total" },
                        ].map((c) => (
                          <div key={c.label} className="rounded border border-border p-2.5">
                            <div className="text-[11px] text-muted-foreground">{c.label}</div>
                            <div className="font-mono-tech font-semibold">{fmtQty(c.value)}</div>
                            <div className="text-[10px] text-muted-foreground">{c.hint}</div>
                          </div>
                        ))}
                      </div>
                    </CardContent>
                  </Card>
                )}
                <Card className="mb-4 border-purple-500/30">
  <CardHeader>
    <CardTitle className="flex items-center gap-2">
      <Sparkles className="h-4 w-4" />
      AI Price Analyzer
    </CardTitle>
  </CardHeader>

  <CardContent>
    {analysisLoading ? (
      <p className="text-sm text-muted-foreground">
        Analysing purchase history...
      </p>
    ) : analysis && analysis.trend?.length ? (
      <>
        {/* AI insight */}
        <div className="mb-4 rounded-lg border border-purple-500/20 bg-purple-500/5 p-3">
          <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-purple-600">
            <Sparkles className="h-3.5 w-3.5" />
            AI insight
          </div>
          <p className="text-sm leading-relaxed">{analysis.aiInsight || analysis.summary}</p>
        </div>

        {/* Indicators */}
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Average price</div>
            <div className="font-semibold">₹{Number(analysis.avgPrice).toFixed(2)}</div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Median price</div>
            <div className="font-semibold">₹{Number(analysis.medianPrice).toFixed(2)}</div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Volatility</div>
            <div className="font-semibold">
              ±{Number(analysis.volatilityPercent).toFixed(1)}%
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                {analysis.volatilityPercent > 15 ? "high" : "low"}
              </span>
            </div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Trend</div>
            <div
              className={`font-semibold ${
                analysis.trendDirection === "rising"
                  ? "text-red-500"
                  : analysis.trendDirection === "falling"
                  ? "text-emerald-600"
                  : ""
              }`}
            >
              {analysis.trendDirection === "rising" && "▲ Rising"}
              {analysis.trendDirection === "falling" && "▼ Falling"}
              {analysis.trendDirection === "stable" && "● Stable"}
              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                {Math.abs(Number(analysis.momentumPercent)).toFixed(1)}%
              </span>
            </div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Highest price</div>
            <div className="font-semibold">₹{analysis.highestPrice}</div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Lowest price</div>
            <div className="font-semibold">₹{analysis.lowestPrice}</div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Range (low → high)</div>
            <div className="font-semibold text-red-500">{analysis.increasePercent}%</div>
          </div>
          <div className="rounded border border-border p-2.5">
            <div className="text-[11px] text-muted-foreground">Latest vs average</div>
            <div className={`font-semibold ${analysis.latestVsAvgPercent > 0 ? "text-red-500" : "text-emerald-600"}`}>
              {analysis.latestVsAvgPercent > 0 ? "+" : ""}
              {Number(analysis.latestVsAvgPercent).toFixed(1)}%
            </div>
          </div>
        </div>

        {/* Trend chart */}
        <div className="mb-4 rounded-lg border border-border p-3">
          <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Price trend
          </div>
          <PriceTrendChart data={analysis.trend} />
        </div>

        {/* Suggested vendor */}
        {analysis.suggestedVendor && (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700">
              <Sparkles className="h-3.5 w-3.5" />
              Suggested vendor for this purchase
            </div>
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold">{analysis.suggestedVendor.vendor}</span>
              <Badge variant="success">Recommended</Badge>
              <span className="text-xs text-muted-foreground">
                Avg ₹{Number(analysis.suggestedVendor.avgPrice).toFixed(2)} · {analysis.suggestedVendor.count} purchase
                {analysis.suggestedVendor.count > 1 ? "s" : ""}
              </span>
            </div>
            <p className="text-sm leading-relaxed">{analysis.suggestedVendor.reason}</p>
          </div>
        )}

        {/* Vendor comparison */}
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Vendor comparison
          </div>
          {analysis.vendorAnalysis?.map((v) => {
            const isBest = analysis.bestVendor?.vendor === v.vendor;
            const isWorst = analysis.worstVendor?.vendor === v.vendor;
            return (
              <div
                key={v.vendor}
                className={`rounded border p-2.5 ${
                  isBest ? "border-emerald-500/40 bg-emerald-500/5" : isWorst ? "border-red-500/40 bg-red-500/5" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-medium">{v.vendor}</span>
                  {isBest && <Badge variant="success">Best pricing</Badge>}
                  {isWorst && <Badge variant="destructive">Highest pricing</Badge>}
                  {typeof v.vsAvgPercent === "number" && (
                    <span className="text-xs text-muted-foreground">
                      {v.vsAvgPercent > 0 ? "+" : ""}
                      {v.vsAvgPercent}% vs avg
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-sm text-muted-foreground">
                  <span>Avg: ₹{Number(v.avgPrice).toFixed(2)}</span>
                  <span>Highest: ₹{v.highest}</span>
                  <span>Lowest: ₹{v.lowest}</span>
                  <span>Purchases: {v.count}</span>
                </div>
              </div>
            );
          })}
        </div>
      </>
    ) : (
      <p className="text-sm text-muted-foreground">
        {analysis?.summary || "No analysis available."}
      </p>
    )}
  </CardContent>
</Card>
                  <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-border bg-secondary/40 px-4 py-2.5 text-sm">
                    
                    <div>
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Current balance
                      </span>
                      <p className="font-mono-tech text-base font-semibold">
                        {fmtQty(data.closingBalance)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                      Received (in)
                    </div>
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <ArrowUpFromLine className="h-3.5 w-3.5" />
                      Issued (out)
                    </div>
                  </div>

                  {entries.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No stock movements recorded for this part yet.
                    </p>
                  ) : (
                    <div className="overflow-hidden rounded-lg border border-border">
                      <table className="w-full table-fixed text-sm">
                        <colgroup>
                          <col className="w-[13%]" />
                          <col className="w-[27%]" />
                          <col className="w-[17%]" />
                          <col className="w-[11%]" />
                          <col className="w-[10%]" />
                          <col className="w-[11%]" />
                          <col className="w-[8%]" />
                          <col className="w-[3%]" />
                        </colgroup>
                        <thead className="bg-secondary/70">
                          <tr className="border-b border-border">
                            <SortableHead label="Date" sortKey="date" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" />
                            <SortableHead label="From / To" sortKey="party" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" />
                            <SortableHead label="Reference" sortKey="reference" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" />
                            <SortableHead label="Qty" sortKey="qty" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" align="right" />
                            <SortableHead label="Price" sortKey="price" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" align="right" />
                            <SortableHead label="Amount" sortKey="amount" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" align="right" />
                            <SortableHead label="Balance" sortKey="balance" sort={stockSort.sort} onSort={stockSort.toggle} className="px-2 py-1.5 h-auto" align="right" />
                            <th className="px-1 py-1.5 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                              {" "}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="[&_tr:last-child]:border-0 [&_tr:nth-child(odd)]:bg-card [&_tr:nth-child(even)]:bg-muted/50">
                          {sortedEntries.map((e) => (
                            <tr key={e._id} className="border-b border-border">
                              <td className="px-2 py-1.5 align-top text-xs text-muted-foreground">
                                {fmtDateTime(e.date)}
                              </td>
                              <td className="min-w-0 px-2 py-1.5 align-top">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  {e.direction === "out" ? (
                                    <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0 text-destructive" />
                                  ) : (
                                    <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                                  )}
                                  <span className="truncate" title={e.party?.name || ""}>
                                    {e.party?.name || "—"}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  {/* Label the line by where it really is: no tax invoice
                                      yet, invoice in but waiting on IQC, rejected in IQC, or
                                      accepted (credited to stock). */}
                                  {e.type === "received" &&
                                    !e.stockApplied &&
                                    (e.iqcStatus === "in_iqc_stock" ? (
                                      <Badge variant="warning" title="Tax invoice received — waiting for IQC inspection">
                                        In IQC stock
                                      </Badge>
                                    ) : e.iqcStatus === "rejected" ? (
                                      <Badge
                                        variant="destructive"
                                        title={`Rejected in IQC${e.iqcInspectedBy ? ` by ${e.iqcInspectedBy}` : ""}`}
                                      >
                                        Rejected in IQC
                                      </Badge>
                                    ) : (
                                      <Badge variant="warning">Pending invoice</Badge>
                                    ))}
                                  {e.type === "received" && e.iqcStatus === "accepted" && (
                                    <Badge
                                      variant="success"
                                      title={e.iqcInspectedBy ? `IQC accepted by ${e.iqcInspectedBy}` : "IQC accepted"}
                                    >
                                      IQC accepted
                                    </Badge>
                                  )}
                                  {e.type === "received" && e.batchCode && (
                                    <Badge variant="secondary" className="font-mono-tech">
                                      Batch {e.batchCode}
                                    </Badge>
                                  )}
                                  {e.type === "tax_invoice_issued" && (
                                    <Badge variant="warning" title="Sent out to a buyer on a tax invoice">
                                      Tax invoice issued
                                    </Badge>
                                  )}
                                  {e.type === "tax_invoice_reversed" && (
                                    <Badge variant="success" title="The tax invoice was rejected — stock put back into main stock">
                                      Tax invoice rejected — stock restored
                                    </Badge>
                                  )}
                                  {e.type === "sample_issued" && (
                                    <Badge variant="warning" title="Issued to a buyer as a sample — held outside main stock">
                                      Sample issued
                                    </Badge>
                                  )}
                                  {e.type === "sample_returned" && (
                                    <Badge variant="success" title="Sample received back into main stock">
                                      Sample received back
                                    </Badge>
                                  )}
                                  {e.type === "rnd_returned" && (
                                    <Badge variant="success" title="Returned from R&D stock back into main stock">
                                      Returned from R&amp;D
                                    </Badge>
                                  )}
                                  {e.type === "rnd_consumed" && (
                                    <Badge
                                      variant="warning"
                                      title="Used up from R&D stock — does not change the main stock balance"
                                    >
                                      Consumed in R&amp;D
                                    </Badge>
                                  )}
                                  {e.type === "manual_adjustment" && (
                                    <Badge
                                      variant="warning"
                                      title={`Stock was edited by hand by ${e.party?.name || "a user"}`}
                                    >
                                      Manual edit
                                    </Badge>
                                  )}
                                  {e.type === "kit_reverted" && (
                                    <Badge variant="success" title="Put back into main stock from an issued kit">
                                      Reverted to stock
                                    </Badge>
                                  )}
                                  {e.type === "invoice_deleted" && (
                                    <Badge
                                      variant="destructive"
                                      title={
                                        e.removedFromStock
                                          ? "The tax invoice was deleted — this stock was taken back out of main stock"
                                          : "The tax invoice was deleted — this stock had not reached main stock"
                                      }
                                    >
                                      Tax invoice deleted
                                    </Badge>
                                  )}
                                  {(e.type === "issued" || e.type === "kit_reverted") &&
                                    (e.batchBreakdown || []).map((b, i) => (
                                      <Badge key={i} variant="secondary" className="font-mono-tech">
                                        {b.batchCode ? `Batch ${b.batchCode}` : "No batch"}: {fmtQty(b.quantity)}
                                      </Badge>
                                    ))}
                                </div>
                                {e.type === "received" && e.iqcStatus === "rejected" && e.iqcRejectionReason && (
                                  <p
                                    className="mt-0.5 truncate text-xs text-destructive"
                                    title={e.iqcRejectionReason}
                                  >
                                    Reason: {e.iqcRejectionReason}
                                  </p>
                                )}
                                {e.remarks && (
                                  <p className="mt-0.5 truncate text-xs text-muted-foreground" title={e.remarks}>
                                    {e.remarks}
                                  </p>
                                )}
                              </td>
                              <td className="min-w-0 px-2 py-1.5 align-top text-xs text-muted-foreground">
                                {e.taxInvoiceId ? (
                                  <button
                                    type="button"
                                    className="flex max-w-full items-center gap-1 truncate text-primary hover:underline"
                                    title="Open the tax invoice this delivery was booked against"
                                    onClick={() =>
                                      navigate(`/documents?tab=tax&invoiceId=${e.taxInvoiceId}`, {
                                        // So closing the invoice brings the user back to this
                                        // same part's history instead of leaving them on the
                                        // Documents page.
                                        state: {
                                          returnTo: "/parts",
                                          reopenPartId: part._id,
                                          reopenHistory: true,
                                        },
                                      })
                                    }
                                  >
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      {e.reference
                                        ? `${e.reference.type}${
                                            e.reference.number ? ` #${e.reference.number}` : ""
                                          }`
                                        : "Tax invoice"}
                                    </span>
                                  </button>
                                ) : null}
                                {e.taxInvoiceId && e.taxInvoiceNumber ? (
                                  <span
                                    className="mt-0.5 block truncate font-mono-tech text-[11px] text-foreground"
                                    title={`Tax invoice no. ${e.taxInvoiceNumber}`}
                                  >
                                    Inv. no: {e.taxInvoiceNumber}
                                  </span>
                                ) : null}
                                {!e.taxInvoiceId &&
                                canOpenKits &&
                                (e.entryType === "kit_issue" || e.entryType === "kit_revert") &&
                                (e.issueId || e.reference?.id) ? (
                                  <button
                                    type="button"
                                    className="flex max-w-full items-center gap-1 truncate text-primary hover:underline"
                                    title="Open the kit this stock was issued in"
                                    onClick={() =>
                                      navigate(`/issue-kit?issueId=${e.issueId || e.reference.id}`, {
                                        // Closing the kit brings the user back to this same
                                        // part's history.
                                        state: {
                                          returnTo: "/parts",
                                          reopenPartId: part._id,
                                          reopenHistory: true,
                                        },
                                      })
                                    }
                                  >
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      {e.reference
                                        ? `${e.reference.type}${
                                            e.reference.number ? ` #${e.reference.number}` : ""
                                          }`
                                        : "Kit issue"}
                                    </span>
                                  </button>
                                ) : null}
                                {(e.entryType === "tax_invoice_issue" || e.entryType === "tax_invoice_reversal") &&
                                e.reference?.id ? (
                                  <button
                                    type="button"
                                    className="flex max-w-full items-center gap-1 truncate text-primary hover:underline"
                                    title="Open this generated tax invoice"
                                    onClick={() =>
                                      navigate(`/documents?tab=tax&generatedId=${e.reference.id}`, {
                                        // Closing the invoice brings the user back to this
                                        // same part's history.
                                        state: {
                                          returnTo: "/parts",
                                          reopenPartId: part._id,
                                          reopenHistory: true,
                                        },
                                      })
                                    }
                                  >
                                    <ExternalLink className="h-3 w-3 shrink-0" />
                                    <span className="truncate">
                                      {`${e.reference.type}${e.reference.number ? ` #${e.reference.number}` : ""}`}
                                    </span>
                                  </button>
                                ) : null}
                                {e.taxInvoiceId ||
                                ((e.entryType === "tax_invoice_issue" || e.entryType === "tax_invoice_reversal") &&
                                  e.reference?.id) ||
                                (canOpenKits &&
                                  (e.entryType === "kit_issue" || e.entryType === "kit_revert") &&
                                  (e.issueId || e.reference?.id)) ? null : (
                                  <span
                                    className="block truncate"
                                    title={
                                      e.reference
                                        ? `${e.reference.type}${
                                            e.reference.number ? ` #${e.reference.number}` : ""
                                          }`
                                        : ""
                                    }
                                  >
                                    {e.reference
                                      ? `${e.reference.type}${
                                          e.reference.number ? ` #${e.reference.number}` : ""
                                        }`
                                      : "—"}
                                  </span>
                                )}
                              </td>
                              <td
                                className={`px-2 py-1.5 align-top text-right font-mono-tech ${
                                  e.direction === "out" ? "text-destructive" : "text-emerald-600"
                                }`}
                              >
                                {e.direction === "out" ? "−" : "+"}
                                {fmtQty(e.quantity)}
                                {part?.unit ? (
                                  <span className="ml-0.5 text-[10px] text-muted-foreground">{part.unit}</span>
                                ) : null}
                              </td>
                              <td className="px-2 py-1.5 align-top text-right font-mono-tech text-xs text-muted-foreground">
                                {/* The rate entered on this specific delivery, if any — falls
                                    back to the part's registered rate for older entries logged
                                    before per-entry pricing existed. */}
                                {fmtPrice(e.price ?? part?.price)}
                              </td>
                              <td className="px-2 py-1.5 align-top text-right font-mono-tech text-xs text-muted-foreground">
                                {(() => {
                                  const rate = e.price ?? part?.price;
                                  return rate != null ? fmtPrice(rate * e.quantity) : "—";
                                })()}
                              </td>
                              <td className="px-2 py-1.5 align-top text-right font-mono-tech font-semibold">
                                {e.balance}
                              </td>
                              <td className="px-1 py-1.5 align-top text-right">
                                {/* A stock revert is a record, not something to delete here. */}
                                {e.entryType !== "kit_revert" &&
                                  e.entryType !== "sample_issue" &&
                                  e.entryType !== "sample_return" &&
                                  e.entryType !== "tax_invoice_issue" &&
                                  e.entryType !== "tax_invoice_reversal" &&
                                  e.entryType !== "rnd_issue" &&
                                  e.entryType !== "rnd_return" &&
                                  e.entryType !== "invoice_deletion" &&
                                  e.entryType !== "manual_adjustment" && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="h-7 w-7"
                                    title="Delete this history entry"
                                    disabled={deletingId === e._id}
                                    onClick={() => deleteEntry(e)}
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-destructive" />
                                  </Button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {tab === "documents" && (
            <>
              {docsLoading && (
                <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
              )}

              {!docsLoading && docsError && (
                <p className="py-8 text-center text-sm text-destructive">{docsError}</p>
              )}

              {!docsLoading && !docsError && docEntries.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No photo or datasheet changes recorded for this part yet.
                </p>
              )}

              {!docsLoading && !docsError && docEntries.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/70">
                      <tr className="border-b border-border">
                        <SortableHead label="Date" sortKey="date" sort={docSort.sort} onSort={docSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="Field" sortKey="field" sort={docSort.sort} onSort={docSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="Action" sortKey="action" sort={docSort.sort} onSort={docSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="File" sortKey="file" sort={docSort.sort} onSort={docSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="By" sortKey="by" sort={docSort.sort} onSort={docSort.toggle} className="px-2.5 py-1.5 h-auto" />
                      </tr>
                    </thead>
                    <tbody className="[&_tr:last-child]:border-0 [&_tr:nth-child(odd)]:bg-card [&_tr:nth-child(even)]:bg-muted/50">
                      {docSort.apply(docEntries, {
                        date: (e) => (e.date ? new Date(e.date).getTime() : null),
                        field: (e) => e.field,
                        action: (e) => e.action,
                        file: (e) => (e.url ? fileNameFromUrl(e.url) : null),
                        by: (e) => e.changedBy,
                      }).map((e) => (
                        <tr key={e._id} className="border-b border-border">
                          <td className="px-2.5 py-1.5 align-top text-xs text-muted-foreground">
                            {fmtDateTime(e.date)}
                          </td>
                          <td className="px-2.5 py-1.5 align-top">
                            <Badge variant="secondary" className="capitalize">
                              {e.field}
                            </Badge>
                          </td>
                          <td className="px-2.5 py-1.5 align-top">
                            <Badge
                              variant={
                                e.action === "removed"
                                  ? "destructive"
                                  : e.action === "replaced"
                                  ? "warning"
                                  : "success"
                              }
                              className="capitalize"
                            >
                              {e.action}
                            </Badge>
                          </td>
                          <td className="px-2.5 py-1.5 align-top">
                            {e.url ? (
                              <a
                                href={e.url}
                                target="_blank"
                                rel="noreferrer"
                                className="underline text-sm"
                              >
                                {fileNameFromUrl(e.url)}
                              </a>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                            {e.previousUrl && (
                              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                was:{" "}
                                <a href={e.previousUrl} target="_blank" rel="noreferrer" className="underline">
                                  {fileNameFromUrl(e.previousUrl)}
                                </a>
                              </p>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 align-top text-xs text-muted-foreground">
                            {e.changedBy || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {tab === "kits" && (
            <>
              {kitsLoading && (
                <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
              )}

              {!kitsLoading && kitsError && (
                <p className="py-8 text-center text-sm text-destructive">{kitsError}</p>
              )}

              {!kitsLoading && !kitsError && kitUsage.length === 0 && (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  This part isn't used in any kit template yet.
                </p>
              )}

              {!kitsLoading && !kitsError && kitUsage.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/70">
                      <tr className="border-b border-border">
                        <SortableHead label="Kit" sortKey="kit" sort={kitSort.sort} onSort={kitSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="Revision" sortKey="revision" sort={kitSort.sort} onSort={kitSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="Ref. designator(s)" sortKey="refs" sort={kitSort.sort} onSort={kitSort.toggle} className="px-2.5 py-1.5 h-auto" />
                        <SortableHead label="Qty / kit" sortKey="qty" sort={kitSort.sort} onSort={kitSort.toggle} className="px-2.5 py-1.5 h-auto" align="right" />
                        <SortableHead label="Status" sortKey="status" sort={kitSort.sort} onSort={kitSort.toggle} className="px-2.5 py-1.5 h-auto" />
                      </tr>
                    </thead>
                    <tbody className="[&_tr:last-child]:border-0 [&_tr:nth-child(odd)]:bg-card [&_tr:nth-child(even)]:bg-muted/50">
                      {kitSort.apply(kitUsage, {
                        kit: (k) => k.kitName,
                        revision: (k) => k.revision,
                        refs: (k) => k.referenceDesignators,
                        qty: (k) => Number(k.qtyPerKit),
                        status: (k) => (k.isActive ? "Active" : "Inactive"),
                      }).map((k) => (
                        <tr key={k.kitTemplateId} className="border-b border-border">
                          <td className="px-2.5 py-1.5 align-top">
                            <div className="font-medium">{k.kitName}</div>
                            {k.kitCode && (
                              <div className="text-xs text-muted-foreground">{k.kitCode}</div>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 align-top text-xs text-muted-foreground">
                            {k.revision || "—"}
                          </td>
                          <td className="px-2.5 py-1.5 align-top text-xs text-muted-foreground">
                            {k.referenceDesignators || "—"}
                          </td>
                          <td className="px-2.5 py-1.5 align-top text-right font-mono-tech">
                            {k.qtyPerKit}
                          </td>
                          <td className="px-2.5 py-1.5 align-top">
                            <div className="flex flex-wrap gap-1">
                              <Badge variant={k.isActive ? "success" : "secondary"}>
                                {k.isActive ? "Active" : "Inactive"}
                              </Badge>
                              {k.dnp && <Badge variant="warning">DNP</Badge>}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Duplicate part-number finder — groups the master by manufacturer
 * part number and surfaces any group with more than one TT part number.
 * ------------------------------------------------------------------ */
function DuplicatePartsDialog({ onClose, onChanged }) {
  const dupSort = useSort();
  const dupGetters = {
    partNo: (p) => p.ttUniquePartNumber,
    description: (p) => p.itemDescription,
    vendors: (p) => (p.vendors || []).map((v) => v.companyName).join(" / "),
    stock: (p) => Number(p.quantityInStock ?? 0),
  };
  const [criteria, setCriteria] = useState([]);
  const [criterion, setCriterion] = useState("manufacturerPartNumber");
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [comparingGroup, setComparingGroup] = useState(null);

  // Populates the dropdown. Falls back to just the original
  // manufacturer-number check if this call fails for some reason, so an
  // older backend (or a hiccup) doesn't leave the dropdown empty.
  useEffect(() => {
    api
      .get("/parts/duplicate-criteria")
      .then(({ data }) => {
        if (Array.isArray(data) && data.length) setCriteria(data);
      })
      .catch(() => {
        setCriteria([{ value: "manufacturerPartNumber", label: "Manufacturer part number (exact match)" }]);
      });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    api
      .get("/parts/duplicates", { params: { criterion } })
      .then(({ data }) => {
        if (!cancelled) setGroups(Array.isArray(data) ? data : []);
      })
      .catch((err) => {
        const message = err.response?.data?.message || "Could not check for duplicate parts";
        if (!cancelled) {
          setGroups([]);
          setLoadError(message);
        }
        toast.error(message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [criterion]);

  // Keeps the group list (and the open comparison view, if any) in sync
  // after an edit or delete performed from inside the comparison grid.
  const handlePartUpdated = (updated) => {
    setGroups((gs) =>
      gs.map((g) => ({
        ...g,
        parts: g.parts.map((p) => (p._id === updated._id ? { ...p, ...updated } : p)),
      }))
    );
    setComparingGroup((g) =>
      g
        ? { ...g, parts: g.parts.map((p) => (p._id === updated._id ? { ...p, ...updated } : p)) }
        : g
    );
    onChanged?.();
  };

  const handlePartDeleted = (deletedId) => {
    setGroups((gs) =>
      gs
        .map((g) => ({
          ...g,
          parts: g.parts.filter((p) => p._id !== deletedId),
          count: g.parts.some((p) => p._id === deletedId) ? g.count - 1 : g.count,
        }))
        .filter((g) => g.parts.length > 1)
    );
    setComparingGroup((g) => {
      if (!g) return g;
      const remaining = g.parts.filter((p) => p._id !== deletedId);
      // Fewer than 2 left means there's nothing left to compare.
      return remaining.length > 1 ? { ...g, parts: remaining, count: remaining.length } : null;
    });
    onChanged?.();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <Copy className="h-4 w-4 text-accent" />
              Duplicate part numbers
            </h2>
            <p className="text-xs text-muted-foreground">
              Parts that look like the same real-world item entered more than once.
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-secondary/30 px-5 py-3">
          <span className="text-xs font-medium text-muted-foreground">Compare by</span>
          <Select value={criterion} onValueChange={setCriterion}>
            <SelectTrigger className="h-8 w-auto min-w-[220px] text-sm">
              <SelectValue />
            </SelectTrigger>
            {/* z-[200]: this dialog is z-[120] and Radix portals the list to
                document.body, so the shared default of z-50 would paint
                behind the dialog overlay (see CategorySelect.jsx for the
                same fix). */}
            <SelectContent className="z-[200]">
              {criteria.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  <span className="inline-flex items-center gap-1.5">
                    {c.value === "aiSimilarity" && <Sparkles className="h-3.5 w-3.5 text-accent" />}
                    {c.label}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {criterion === "aiSimilarity" && (
            <span className="text-xs text-muted-foreground">
              Uses AI to catch same-part descriptions worded differently — may take a moment.
            </span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading && <p className="py-8 text-center text-sm text-muted-foreground">Checking…</p>}

          {!loading && loadError && (
            <p className="py-8 text-center text-sm text-destructive">{loadError}</p>
          )}

          {!loading && !loadError && groups.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No duplicates found on this criterion.
            </p>
          )}

          {!loading && !loadError && groups.length > 0 && (
            <div className="space-y-4">
              {groups.map((g, gIdx) => (
                <div key={`${g.criterion}-${gIdx}`} className="rounded-lg border border-border">
                  <div className="flex items-center justify-between gap-2 border-b border-border bg-secondary/60 px-3 py-2">
                    <p className="truncate text-sm font-semibold" title={g.label}>
                      {g.label}
                    </p>
                    <div className="flex items-center gap-2">
                      <Badge variant="warning">{g.count} entries</Badge>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setComparingGroup(g)}
                      >
                        <Columns3 className="mr-1 h-3.5 w-3.5" />
                        Compare
                      </Button>
                    </div>
                  </div>
                  <Table className="table-fixed">
                    <TableHeader>
                      <TableRow>
                        <SortableHead label="TT part number" sortKey="partNo" sort={dupSort.sort} onSort={dupSort.toggle} className="w-[140px]" />
                        <SortableHead label="Description" sortKey="description" sort={dupSort.sort} onSort={dupSort.toggle} />
                        <SortableHead label="Vendor(s)" sortKey="vendors" sort={dupSort.sort} onSort={dupSort.toggle} className="w-[190px]" />
                        <SortableHead label="Stock qty" sortKey="stock" sort={dupSort.sort} onSort={dupSort.toggle} className="w-[90px]" align="right" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {dupSort.apply(g.parts, dupGetters).map((p) => (
                        <TableRow key={p._id}>
                          <TableCell>
                            <span className="id-chip">{p.ttUniquePartNumber}</span>
                          </TableCell>
                          <TableCell
                            className="overflow-hidden text-ellipsis whitespace-nowrap"
                            title={p.itemDescription}
                          >
                            {p.itemDescription}
                          </TableCell>
                          <TableCell
                            className="overflow-hidden text-ellipsis whitespace-nowrap"
                            title={p.vendors?.map((v) => v.companyName).join(" / ")}
                          >
                            {p.vendors && p.vendors.length > 0
                              ? p.vendors.map((v) => v.companyName).join(" / ")
                              : "—"}
                          </TableCell>
                          <TableCell className="text-right font-mono-tech">
                            <span className="inline-flex items-center justify-end gap-1.5">
                              <LowStockDot qty={p.quantityInStock} />
                              {fmtQty(p.quantityInStock)}
                            </span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {comparingGroup && (
        <PartComparisonDialog
          group={comparingGroup}
          onClose={() => setComparingGroup(null)}
          onPartUpdated={handlePartUpdated}
          onPartDeleted={handlePartDeleted}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Side-by-side comparison grid for one duplicate group — every field
 * laid out as a row, one column per TT part number so differences are
 * easy to scan. Rows where the values differ across parts are highlighted.
 * Each part column also carries Edit / Delete actions (admin only).
 * ------------------------------------------------------------------ */
const COMPARISON_FIELDS = [
  { key: "ttUniquePartNumber", label: "TT part number", mono: true },
  { key: "itemDescription", label: "Description" },
  { key: "manufacturerPartNumber", label: "Manufacturer part no.", mono: true },
  { key: "typeOfPart", label: "Type of part" },
  { key: "companyCode", label: "Company code" },
  { key: "category", label: "Category" },
  { key: "partTypeBatchNo", label: "Part type / batch no." },
  { key: "hsnCode", label: "HSN code" },
  { key: "unit", label: "Unit" },
  { key: "price", label: "Price per unit", mono: true, format: (p) => (p.price ?? p.price === 0 ? p.price : "—") },
  {
    key: "quantityInStock",
    label: "Stock qty",
    mono: true,
    format: (p) => fmtQty(p.quantityInStock),
  },
  {
    key: "vendors",
    label: "Vendor(s)",
    format: (p) => (p.vendors?.length ? p.vendors.map((v) => v.companyName).join(" / ") : "—"),
  },
  {
    key: "isAlternatePart",
    label: "Alternate part?",
    format: (p) => (p.isAlternatePart ? "Yes" : "No"),
  },
  { key: "remarks", label: "Remarks", format: (p) => p.remarks || "—" },
  { key: "createdAt", label: "Added", format: (p) => fmtDate(p.createdAt) },
];

function PartComparisonDialog({ group, onClose, onPartUpdated, onPartDeleted }) {
  const { can } = useAuth();
  const isApprover = can?.("part.approve");
  const parts = group.parts;

  const [editingPart, setEditingPart] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const handleDelete = async (part) => {
    const ok = window.confirm(`Delete part ${part.ttUniquePartNumber}? This cannot be undone.`);
    if (!ok) return;
    setDeletingId(part._id);
    try {
      await api.delete(`/parts/${part._id}`);
      toast.success(`${part.ttUniquePartNumber} deleted`);
      onPartDeleted?.(part._id);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete the part");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/60 p-4">
      <div className="flex max-h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <Columns3 className="h-4 w-4 text-accent" />
              Comparing {parts.length} entries
            </h2>
            <p className="truncate font-mono-tech text-xs text-muted-foreground" title={group.label}>
              {group.label}
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-auto px-5 py-4">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className="sticky left-0 z-10 w-[160px] bg-card px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Field
                </th>
                {parts.map((p) => (
                  <th
                    key={p._id}
                    className="min-w-[200px] border-l border-border bg-secondary/60 px-3 py-2 text-left"
                  >
                    <span className="id-chip">{p.ttUniquePartNumber}</span>
                    {isApprover && (
                      <div className="mt-1.5 flex gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          title="Edit part"
                          onClick={() => setEditingPart(p)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          title="Delete part"
                          disabled={deletingId === p._id}
                          onClick={() => handleDelete(p)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
                        </Button>
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COMPARISON_FIELDS.map((f) => {
                const values = parts.map((p) => (f.format ? f.format(p) : p[f.key] || "—"));
                const differs = new Set(values.map((v) => String(v))).size > 1;
                return (
                  <tr
                    key={f.key}
                    className={`border-t border-border ${differs ? "bg-accent/10" : ""}`}
                  >
                    <td className="sticky left-0 z-10 bg-inherit px-2.5 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {f.label}
                      {differs && (
                        <span className="ml-1.5 text-accent" title="Values differ">
                          ●
                        </span>
                      )}
                    </td>
                    {values.map((v, i) => (
                      <td
                        key={parts[i]._id}
                        className={`border-l border-border px-3 py-2 align-top ${
                          f.mono ? "font-mono-tech" : ""
                        }`}
                      >
                        {v}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex shrink-0 justify-end border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>

      {editingPart && (
        <EditPartDialog
          part={editingPart}
          onClose={() => setEditingPart(null)}
          onSaved={(updated) => {
            onPartUpdated?.(updated);
            setEditingPart(null);
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

// "Custom stock report" — admin only. Lets the admin choose what to report on
// (stock issued out to vendors through kits, stock issued to R&D people, or
// both), narrow it to one vendor / one person, a date range and a part
// keyword, then downloads a single Excel file with line-by-line and summary
// sheets. The vendor / person pickers only list parties that actually have
// something issued (see getIssuedStockReportOptions in partController.js).
const ISSUED_SCOPES = [
  { key: "full", label: "Complete history" },
  { key: "both", label: "Issued: vendors + R&D" },
  { key: "vendor", label: "Issued: vendors only" },
  { key: "rnd", label: "Issued: R&D only" },
  { key: "mismatch", label: "⚑ Stock mismatch parts" },
  { key: "seeded", label: "Seeded parts" },
];

// Movements the "Complete history" report can include (keys match
// MOVEMENT_TYPES in partController.js).
const MOVEMENT_OPTIONS = [
  { key: "received", label: "Received from vendor" },
  { key: "iqc_approved", label: "IQC approved → main stock" },
  { key: "iqc_rejected", label: "IQC rejected" },
  { key: "kit_issued", label: "Issued in kit to vendor" },
  { key: "rnd_issued", label: "Issued to R&D" },
];

// Searchable multi-part picker used by the custom stock report: type a part
// number or any keyword from the description, click a match to add it, click
// the x on a chip to drop it. Searches the same /parts endpoint as the rest of
// the page, debounced.
function ReportPartPicker({ selected, onChange }) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    const q = term.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const { data } = await api.get("/parts", { params: { search: q, limit: 30 } });
        if (alive) setResults(Array.isArray(data) ? data : []);
      } catch {
        if (alive) setResults([]);
      } finally {
        if (alive) setSearching(false);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [term]);

  const add = (part) => {
    if (!selected.some((p) => p._id === part._id)) {
      onChange([
        ...selected,
        { _id: part._id, ttUniquePartNumber: part.ttUniquePartNumber, itemDescription: part.itemDescription },
      ]);
    }
    setTerm("");
    setResults([]);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className="space-y-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((p) => (
            <span
              key={p._id}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-xs"
              title={p.itemDescription}
            >
              <span className="font-mono">{p.ttUniquePartNumber}</span>
              <button
                type="button"
                onClick={() => onChange(selected.filter((x) => x._id !== p._id))}
                className="text-muted-foreground hover:text-foreground"
                title="Remove"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-8"
          placeholder="Search part no. or description…"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          autoComplete="off"
        />
      </div>
      {open && term.trim() && (
        <ul className="max-h-48 overflow-y-auto rounded-md border border-border bg-card">
          {searching && <li className="px-3 py-2 text-xs text-muted-foreground">Searching…</li>}
          {!searching && results.length === 0 && (
            <li className="px-3 py-2 text-xs text-muted-foreground">No part matches “{term.trim()}”.</li>
          )}
          {results.map((p) => {
            const already = selected.some((x) => x._id === p._id);
            return (
              <li key={p._id}>
                <button
                  type="button"
                  disabled={already}
                  onClick={() => add(p)}
                  className="flex w-full items-start justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-secondary disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="font-mono text-xs">{p.ttUniquePartNumber}</span>
                    <span className="block truncate text-xs text-muted-foreground">{p.itemDescription}</span>
                  </span>
                  {already && <span className="shrink-0 text-[11px] text-muted-foreground">Added</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IssuedStockReportDialog({ onClose }) {
  const [options, setOptions] = useState(null); // null while loading
  const [loadError, setLoadError] = useState("");
  const [scope, setScope] = useState("full");
  const [types, setTypes] = useState(MOVEMENT_OPTIONS.map((m) => m.key));
  const [vendor, setVendor] = useState("");
  const [person, setPerson] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pickedParts, setPickedParts] = useState([]);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let alive = true;
    api
      .get("/parts/export/issued-stock-options")
      .then(({ data }) => {
        if (alive) setOptions({ vendors: data?.vendors || [], people: data?.people || [] });
      })
      .catch((err) => {
        if (alive) setLoadError(err.response?.data?.message || "Could not load the report options");
      });
    return () => {
      alive = false;
    };
  }, []);

  const isSeeded = scope === "seeded";
  const isMismatch = scope === "mismatch" || isSeeded;
  const isFull = scope === "full";
  const showVendor = !isMismatch && (isFull || scope === "vendor" || scope === "both");
  const showRnd = !isMismatch && (isFull || scope === "rnd" || scope === "both");
  const toggleType = (key) =>
    setTypes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  const selectClass =
    "h-9 w-full rounded-md border border-border bg-card px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

  const download = async () => {
    if (from && to && from > to) {
      toast.error("“From” date cannot be after “To” date");
      return;
    }
    if (isFull && !isMismatch && types.length === 0) {
      toast.error("Pick at least one movement to include");
      return;
    }
    setDownloading(true);
    try {
      const params = isFull ? {} : { scope };
      if (isFull && types.length < MOVEMENT_OPTIONS.length) params.types = types.join(",");
      if (showVendor && vendor) params.vendor = vendor;
      if (showRnd && person) params.person = person;
      if (from) params.from = from;
      if (to) params.to = to;
      if (pickedParts.length > 0) params.parts = pickedParts.map((p) => p._id).join(",");

      const { data } = await api.get(
        isMismatch
          ? "/parts/export/stock-summary-xlsx"
          : isFull
            ? "/parts/export/stock-movement-xlsx"
            : "/parts/export/issued-stock-xlsx",
        {
          params: isSeeded ? { onlySeeded: 1 } : isMismatch ? { onlyMismatch: 1 } : params,
          responseType: "blob",
        }
      );
      const blobUrl = URL.createObjectURL(
        new Blob([data], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `${isSeeded ? "seeded-parts" : isMismatch ? "stock-mismatch" : isFull ? "stock-movement" : "issued-stock-report"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(blobUrl);
      onClose();
    } catch (err) {
      toast.error("Could not download the custom stock report");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div>
            <h2 className="font-display text-base font-semibold">Custom stock report</h2>
            <p className="text-xs text-muted-foreground">
              Full trail of the stock: which vendor it came from and when, IQC approved or rejected,
              and which kit / R&amp;D person it went to.
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!options && !loadError && (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>
          )}
          {loadError && <p className="py-8 text-center text-sm text-destructive">{loadError}</p>}

          {options && (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">Report on</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {ISSUED_SCOPES.map((o) => (
                    <Button
                      key={o.key}
                      type="button"
                      size="sm"
                      variant={scope === o.key ? "default" : "outline"}
                      onClick={() => setScope(o.key)}
                    >
                      {o.label}
                    </Button>
                  ))}
                </div>
              </div>

              {isFull && !isMismatch && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">Include these movements</p>
                  <div className="grid grid-cols-1 gap-1 rounded-md border border-border p-2.5">
                    {MOVEMENT_OPTIONS.map((m) => (
                      <label key={m.key} className="flex cursor-pointer items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="h-3.5 w-3.5"
                          checked={types.includes(m.key)}
                          onChange={() => toggleType(m.key)}
                        />
                        {m.label}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {showVendor && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {isFull ? "Vendor (received from / kit issued to)" : "Vendor (stock issued through kits)"}
                  </p>
                  <select className={selectClass} value={vendor} onChange={(e) => setVendor(e.target.value)}>
                    <option value="">All vendors</option>
                    {options.vendors.map((v) => (
                      <option key={v._id} value={v._id}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {showRnd && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">R&amp;D person</p>
                  <select className={selectClass} value={person} onChange={(e) => setPerson(e.target.value)}>
                    <option value="">Everyone</option>
                    {options.people.map((u) => (
                      <option key={u._id} value={u._id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {isMismatch ? (
                <p className="rounded-md bg-muted/50 p-2.5 text-[11px] text-muted-foreground">
                  {isSeeded
                    ? "The Excel file lists every part that was seeded from the stock sheet, with its seeded quantity, current stock figures and stock check."
                    : "The Excel file lists every part flagged ⚑ in the Parts list (stock does not match its history), with the stock figures, the difference and a remark explaining why."}
                </p>
              ) : (
              <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">From (optional)</p>
                  <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">To (optional)</p>
                  <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Parts (optional — leave empty for all parts)
                </p>
                <ReportPartPicker selected={pickedParts} onChange={setPickedParts} />
              </div>
              </>
              )}

              {!isMismatch && <p className="rounded-md bg-muted/50 p-2.5 text-[11px] text-muted-foreground">
                {isFull
                  ? "The Excel file has a dated movement ledger, a receipts sheet (vendor, PO/PI, tax invoice, batch, IQC result, kits drawn from it) and a part-wise summary. Picking a vendor and/or an R&D person keeps only their movements."
                  : "The Excel file has a line-by-line sheet and a summary sheet (totals per vendor / per person and part) for each of the sections you pick."}
              </p>}
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={downloading}>
            Cancel
          </Button>
          <Button type="button" onClick={download} disabled={!options || downloading}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            {downloading ? "Preparing…" : "Download Excel"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

// Remembers the last field selection/order the "Customise report" dialog
// was used with, per browser — so a returning admin doesn't have to
// rebuild their preferred column set every time.
const PARTS_CSV_FIELDS_STORAGE_KEY = "partsCsvExportFields";

// Lets the admin pick which columns the "parts master" CSV includes, and
// in what order, before downloading. The field list itself (key + label)
// comes from the backend, so it can never list a column the export
// doesn't know how to produce. Only the parts-master file is
// customisable this way — the part/vendor-details CSV stays fixed.
function CustomizePartsCsvDialog({ onClose, onDownload, downloading }) {
  const [fields, setFields] = useState(null); // null while loading
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .get("/parts/export/parts-csv-fields")
      .then(({ data }) => {
        if (!alive) return;
        const all = Array.isArray(data) ? data : [];

        let saved = null;
        try {
          const raw = localStorage.getItem(PARTS_CSV_FIELDS_STORAGE_KEY);
          if (raw) saved = JSON.parse(raw);
        } catch {
          saved = null;
        }

        const byKey = new Map(all.map((f) => [f.key, f]));
        let ordered;
        if (Array.isArray(saved) && saved.length > 0) {
          ordered = saved.map((key) => byKey.get(key)).filter(Boolean).map((f) => ({ ...f, checked: true }));
          const usedKeys = new Set(ordered.map((f) => f.key));
          all.forEach((f) => {
            if (!usedKeys.has(f.key)) ordered.push({ ...f, checked: false });
          });
        } else {
          ordered = all.map((f) => ({ ...f, checked: true }));
        }
        setFields(ordered);
      })
      .catch((err) => {
        if (!alive) return;
        setLoadError(err.response?.data?.message || "Could not load the field list");
      });
    return () => {
      alive = false;
    };
  }, []);

  const toggle = (key) =>
    setFields((list) => list.map((f) => (f.key === key ? { ...f, checked: !f.checked } : f)));

  const move = (index, dir) =>
    setFields((list) => {
      const target = index + dir;
      if (target < 0 || target >= list.length) return list;
      const next = [...list];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const selectAll = () => setFields((list) => list.map((f) => ({ ...f, checked: true })));
  const clearAll = () => setFields((list) => list.map((f) => ({ ...f, checked: false })));

  const selectedCount = fields ? fields.filter((f) => f.checked).length : 0;

  const handleDownload = () => {
    if (!fields) return;
    const checkedKeys = fields.filter((f) => f.checked).map((f) => f.key);
    if (checkedKeys.length === 0) {
      toast.error("Pick at least one field");
      return;
    }
    try {
      localStorage.setItem(PARTS_CSV_FIELDS_STORAGE_KEY, JSON.stringify(checkedKeys));
    } catch {
      // Preference just won't be remembered next time — download still works.
    }
    onDownload(checkedKeys);
  };

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-lg border border-border bg-card shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border bg-card px-5 py-3">
          <div>
            <h2 className="font-display text-base font-semibold">Customise parts master report</h2>
            <p className="text-xs text-muted-foreground">
              Pick which columns to include and use the arrows to set their order.
            </p>
          </div>
          <Button type="button" size="icon" variant="ghost" onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!fields && !loadError && (
            <p className="py-8 text-center text-sm text-muted-foreground">Loading fields…</p>
          )}
          {loadError && <p className="py-8 text-center text-sm text-destructive">{loadError}</p>}

          {fields && (
            <>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {selectedCount} of {fields.length} column(s) selected
                </p>
                <div className="flex gap-3">
                  <button type="button" className="text-xs text-accent hover:underline" onClick={selectAll}>
                    Select all
                  </button>
                  <button type="button" className="text-xs text-accent hover:underline" onClick={clearAll}>
                    Clear all
                  </button>
                </div>
              </div>

              <ul className="divide-y divide-border rounded-md border border-border">
                {fields.map((f, i) => (
                  <li key={f.key} className="flex items-center gap-2 px-3 py-2">
                    <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5"
                        checked={f.checked}
                        onChange={() => toggle(f.key)}
                      />
                      {f.label}
                    </label>
                    <div className="flex shrink-0 gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                        title="Move up"
                      >
                        <ChevronUp className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-6 w-6"
                        disabled={i === fields.length - 1}
                        onClick={() => move(i, 1)}
                        title="Move down"
                      >
                        <ChevronDown className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-border px-5 py-3">
          <Button type="button" variant="outline" onClick={onClose} disabled={downloading}>
            Cancel
          </Button>
          <Button type="button" onClick={handleDownload} disabled={!fields || downloading}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            {downloading ? "Preparing…" : "Download"}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function Parts() {
  const { can } = useAuth();
  const isApprover = can?.("part.approve");
  const canRequest = can?.("part.request");

  const [parts, setParts] = useState([]);
  const [search, setSearch] = useState("");
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sort, setSort] = useState({ key: "ttUniquePartNumber", dir: "asc" });
  // True once the user has explicitly clicked a column header for the
  // current set of results. Until then, a multi-word search ("a b") shows
  // the server's relevance order (all-terms matches, then earlier-term-only
  // matches, then later-term-only matches) instead of being immediately
  // re-sorted back to plain alphabetical order.
  const [manualSort, setManualSort] = useState(false);
  const isMultiTermSearch = search.trim().split(/\s+/).filter(Boolean).length > 1;
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  // Coming back from a tax invoice opened out of Part history: reopen that
  // same part's details with its History dialog already showing.
  const returnState = location.state?.reopenPartId ? location.state : null;
  const [viewingId, setViewingId] = useState(() => returnState?.reopenPartId || null);
  const [reopenHistory] = useState(() => !!returnState?.reopenHistory);
  useEffect(() => {
    // Drop the router state so a manual refresh doesn't reopen it again.
    if (returnState) navigate(location.pathname + location.search, { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [showNewPartRequest, setShowNewPartRequest] = useState(false);
  const [myRequestsReloadKey, setMyRequestsReloadKey] = useState(0);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [downloadingStock, setDownloadingStock] = useState(false);
  const [showCsvCustomize, setShowCsvCustomize] = useState(false);
  const [showIssuedReport, setShowIssuedReport] = useState(false);

  // "MISC stock" column: the header dropdown just picks which bucket the
  // column shows ("rnd" | "rejected" | "samples"). IQC stock has its own toolbar button
  // above the table now, so it isn't one of this dropdown's options.
  const [miscView, setMiscView] = useState("rnd");
  const [showIqcStock, setShowIqcStock] = useState(false);
  const [rejectedByPart, setRejectedByPart] = useState({});
  const [iqcReloadKey, setIqcReloadKey] = useState(0);

  const miscOptions = [
    { key: "rnd", label: "R&D stock" },
    { key: "rejected", label: "Rejected stock" },
    { key: "samples", label: "Issued samples" },
  ];
  const miscViewLabel = { rejected: "Rejected", samples: "Samples" }[miscView] || "R&D";

  // Rejected quantity per part, totalled from the rejected IQC lines. Only
  // fetched while the column is actually showing rejected stock.
  useEffect(() => {
    if (miscView !== "rejected") return undefined;
    let alive = true;
    api
      .get("/stock-entries/iqc-stock", { params: { status: "rejected" } })
      .then(({ data }) => {
        if (!alive) return;
        const totals = {};
        (Array.isArray(data) ? data : []).forEach((e) => {
          const id = e.part?._id || e.part;
          if (!id) return;
          totals[id] = (totals[id] || 0) + Number(e.quantityReceived || 0);
        });
        setRejectedByPart(totals);
      })
      .catch((err) => {
        if (!alive) return;
        toast.error(err.response?.data?.message || "Could not load rejected stock");
      });
    return () => {
      alive = false;
    };
  }, [miscView, iqcReloadKey]);

  const miscValue = useCallback(
    (p) =>
      miscView === "rejected"
        ? Number(rejectedByPart[p._id] ?? 0)
        : miscView === "samples"
        ? Number(p.sampleStock ?? 0)
        : Number(p.rndStock ?? 0),
    [miscView, rejectedByPart]
  );

  const handleMiscSelect = (key) => {
    setMiscView(key);
  };

  // "Download parts" — admin only. Two separate CSVs (parts master +
  // part/vendor details), each saved as its own file, same as the
  // activity log's "Export CSV" button — never zipped together. The parts
  // master's columns and their order come from whatever the "Customise
  // report" dialog was used to pick (fieldKeys); the part/vendor-details
  // CSV always has every column, since it isn't customisable.
  const downloadPartsCsv = async (fieldKeys) => {
    setDownloadingCsv(true);
    const today = new Date().toISOString().slice(0, 10);
    const partsMasterUrl =
      Array.isArray(fieldKeys) && fieldKeys.length > 0
        ? `/parts/export/parts-csv?fields=${encodeURIComponent(fieldKeys.join(","))}`
        : "/parts/export/parts-csv";
    const files = [
      { url: partsMasterUrl, name: `parts-master-${today}.csv` },
      { url: "/parts/export/vendor-links-csv", name: `part-vendor-details-${today}.csv` },
    ];
    try {
      for (const file of files) {
        const { data } = await api.get(file.url, { responseType: "blob" });
        const blobUrl = URL.createObjectURL(new Blob([data], { type: "text/csv" }));
        const a = document.createElement("a");
        a.href = blobUrl;
        a.download = file.name;
        a.click();
        URL.revokeObjectURL(blobUrl);
      }
      setShowCsvCustomize(false);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not download parts");
    } finally {
      setDownloadingCsv(false);
    }
  };

  // "Stock report" — admin only. One Excel file with the all-in stock
  // (main + IQC + awaiting invoice + R&D + issued in kits) of every part.
  const downloadStockReport = async () => {
    setDownloadingStock(true);
    try {
      const { data } = await api.get("/parts/export/stock-summary-xlsx", { responseType: "blob" });
      const blobUrl = URL.createObjectURL(
        new Blob([data], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      );
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `stock-summary-${new Date().toISOString().slice(0, 10)}.xlsx`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not download the stock report");
    } finally {
      setDownloadingStock(false);
    }
  };

  // Guards against out-of-order responses: the debounce below only stops a
  // timer that hasn't fired *yet*, so if the user starts typing a search
  // before the initial (unfiltered, up to 5000-row) load has finished, both
  // requests end up in flight together. Without this guard, whichever one's
  // response lands last wins — so the slower unfiltered load can arrive
  // after the search's filtered results and silently replace them with the
  // full, unrelated parts list. Each fetch is tagged with an ever-increasing
  // id; a response is only applied if it's still the most recent one fired.
  const latestRequestId = useRef(0);

  useEffect(() => {
    const t = setTimeout(async () => {
      const requestId = ++latestRequestId.current;
      setLoading(true);
      try {
        const { data } = await api.get("/parts", { params: search ? { search } : {} });
        if (requestId !== latestRequestId.current) return; // superseded — ignore
        setParts(data);
        // Fresh results for this search start in relevance order; a manual
        // column-sort choice only applies until the search text changes again.
        setManualSort(false);
      } catch (err) {
        if (requestId !== latestRequestId.current) return;
        toast.error(err.response?.data?.message || "Could not load parts");
      } finally {
        if (requestId === latestRequestId.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [search, reloadKey]);

  const toggleSort = (key) => {
    setManualSort(true);
    setSort((s) =>
      s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }
    );
  };

  const sortedParts = useMemo(() => {
    // A multi-word search the user hasn't manually re-sorted: keep the
    // server's relevance order (all-terms matches first, then partial
    // matches) rather than collapsing it back to a column sort.
    if (isMultiTermSearch && !manualSort) return parts;
    const col = COLUMNS.find((c) => c.key === sort.key);
    if (!col) return parts;
    const dir = sort.dir === "asc" ? 1 : -1;
    const valueOf = col.key === "miscStock" ? miscValue : col.sortValue;
    return [...parts].sort((a, b) => {
      const av = valueOf(a);
      const bv = valueOf(b);
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return 0;
    });
  }, [parts, sort, isMultiTermSearch, manualSort, miscValue]);

  // Parts whose usable stock is below the low-stock line (lib/stockLevel.js).
  const lowStockCount = useMemo(() => parts.filter((p) => isLowStock(p.quantityInStock)).length, [parts]);
  const visibleParts = useMemo(
    () => (lowStockOnly ? sortedParts.filter((p) => isLowStock(p.quantityInStock)) : sortedParts),
    [sortedParts, lowStockOnly]
  );

  const SortIcon = ({ colKey }) => {
    if (sort.key !== colKey) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
    return sort.dir === "asc" ? (
      <ArrowUp className="ml-1 inline h-3 w-3 text-accent" />
    ) : (
      <ArrowDown className="ml-1 inline h-3 w-3 text-accent" />
    );
  };

  const colCount = COLUMNS.length + 1 + (isApprover ? 1 : 0);

  const handleDelete = async (part) => {
    const ok = window.confirm(
      `Delete part ${part.ttUniquePartNumber}? This cannot be undone.`
    );
    if (!ok) return;
    setDeletingId(part._id);
    try {
      await api.delete(`/parts/${part._id}`);
      toast.success(`${part.ttUniquePartNumber} deleted`);
      setParts((list) => list.filter((p) => p._id !== part._id));
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not delete the part");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">Parts master</h1>
          <p className="mt-1 text-sm text-muted-foreground">{parts.length} part(s) shown</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isApprover && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowCsvCustomize(true)}
              disabled={downloadingCsv}
              title="Choose which fields to include, then download the parts master and part/vendor details as CSV files"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {downloadingCsv ? "Preparing…" : "Download parts"}
            </Button>
          )}
          {isApprover && (
            <Button
              type="button"
              variant="outline"
              onClick={downloadStockReport}
              disabled={downloadingStock}
              title="Excel report of the all-in stock (main, IQC, awaiting invoice, R&D, kits) for every part"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              {downloadingStock ? "Preparing…" : "Stock report (Excel)"}
            </Button>
          )}
          {isApprover && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowIssuedReport(true)}
              title="Custom report — stock issued to which vendor, and to whom in R&D"
            >
              <ClipboardList className="mr-1.5 h-3.5 w-3.5" />
              Custom stock report
            </Button>
          )}
          {/* Same IQC approve/reject window the "MISC stock" column opens for
              a single part — this is the page-level way in, open to every
              signed-in user (IQC inspection isn't restricted to approvers). */}
          <Button
            type="button"
            variant="outline"
            onClick={() => setShowIqcStock(true)}
            title="View material awaiting, accepted, or rejected in IQC"
          >
            <ClipboardList className="mr-1.5 h-3.5 w-3.5" />
            IQC stock
          </Button>
          <Button type="button" variant="outline" onClick={() => setShowDuplicates(true)}>
            <Copy className="mr-1.5 h-3.5 w-3.5" />
            Find duplicate part numbers
          </Button>
          <Button
            type="button"
            variant={lowStockOnly ? "default" : "outline"}
            onClick={() => setLowStockOnly((v) => !v)}
            title={`Show only parts with stock below ${LOW_STOCK_THRESHOLD}`}
            aria-pressed={lowStockOnly}
          >
            <span className="relative mr-2 inline-flex h-2.5 w-2.5">
              {lowStockCount > 0 && (
                <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-75 motion-safe:animate-ping" />
              )}
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-600" />
            </span>
            Low stock ({lowStockCount})
          </Button>
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search part number, description or remarks"
              className="pl-9"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Approvals are visible to the admin only. The admin can also raise a
          new part request straight from this section, so there's only one
          panel (not a separate "my requests" one) for admins to deal with. */}
      {isApprover && (
        <PartApprovals
          onApproved={() => setReloadKey((k) => k + 1)}
          canRequest={canRequest}
          onRequestNew={() => setShowNewPartRequest(true)}
        />
      )}

      {/* Everyone who can raise a part request but isn't an approver gets a
          compact panel to track what they've submitted. */}
      {canRequest && !isApprover && (
        <MyPartRequests
          reloadKey={myRequestsReloadKey}
          onRequestNew={() => setShowNewPartRequest(true)}
        />
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base font-display">Master part database</CardTitle>
        </CardHeader>
        <CardContent>
          {/* Column widths are percentages (see COLUMNS) with no min-width, so the table
              always fits the card — no horizontal scrollbar. Every row stays on ONE line:
              text that doesn't fit is cut with "…" (full text on hover). */}
          <Table className="table-fixed w-full [&_th]:px-1.5 [&_td]:px-1.5">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[4%] text-left select-none whitespace-nowrap">S.No</TableHead>
                {COLUMNS.map((col) => (
                  <TableHead
                    key={col.key}
                    className={`${col.width} ${
                      col.align === "right" ? "text-right" : "text-left"
                    } select-none whitespace-nowrap`}
                  >
                    {col.key === "miscStock" ? (
                      <MiscStockMenu
                        options={miscOptions}
                        activeKey={miscView}
                        activeLabel={miscViewLabel}
                        onSelect={handleMiscSelect}
                        onSort={() => toggleSort(col.key)}
                      >
                        <SortIcon colKey={col.key} />
                      </MiscStockMenu>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className="inline-flex items-center gap-0.5 font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {col.label}
                        <SortIcon colKey={col.key} />
                      </button>
                    )}
                  </TableHead>
                ))}
                {isApprover && <TableHead className="w-[8%] text-right">Actions</TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && <TableEmpty colSpan={colCount}>Loading…</TableEmpty>}
              {!loading && parts.length === 0 && (
                <TableRow>
                  <TableCell colSpan={colCount} className="py-8 text-center">
                    <p className="text-sm text-muted-foreground">
                      {search.trim()
                        ? `No part matches "${search.trim()}".`
                        : "No parts found."}
                    </p>
                    {canRequest && (
                      <Button
                        type="button"
                        size="sm"
                        className="mt-3"
                        onClick={() => setShowNewPartRequest(true)}
                      >
                        <PackagePlus className="h-3.5 w-3.5 mr-1.5" />
                        {search.trim()
                          ? `Send "${search.trim()}" for approval as a new part`
                          : "Request a new part number"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              )}
              {!loading && parts.length > 0 && visibleParts.length === 0 && (
                <TableEmpty colSpan={colCount}>
                  No parts below {LOW_STOCK_THRESHOLD} in stock — everything here is well stocked.
                </TableEmpty>
              )}
              {!loading &&
                visibleParts.map((p, idx) => (
                  <TableRow
                    key={p._id}
                    className="cursor-pointer"
                    onClick={() => setViewingId(p._id)}
                  >
                    <TableCell className="align-top py-1 text-muted-foreground font-mono-tech">
                      {idx + 1}
                    </TableCell>
                    <TableCell className="align-top py-1">
                      <span className="flex items-center gap-1">
                        <span
                          className="id-chip block max-w-full truncate"
                          title={p.ttUniquePartNumber}
                        >
                          {p.ttUniquePartNumber}
                        </span>
                        <StockMismatchFlag part={p} />
                      </span>
                    </TableCell>
                    <TableCell
                      className="align-top truncate py-1"
                      title={p.itemDescription}
                    >
                      {p.itemDescription}
                    </TableCell>
                    <TableCell
                      className="align-top truncate py-1 font-mono-tech text-xs text-muted-foreground"
                      title={p.manufacturerPartNumber || ""}
                    >
                      {p.manufacturerPartNumber || "—"}
                    </TableCell>
                    <TableCell className="align-top truncate py-1 text-muted-foreground" title={p.category}>
                      {p.category}
                    </TableCell>
                    <TableCell
                      className="align-top truncate py-1"
                      title={p.vendors?.map((v) => v.companyName).join(" / ")}
                    >
                      {p.vendors && p.vendors.length > 0 ? (
                        p.vendors.map((v) => v.companyName).join(" / ")
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="align-top py-1 text-right font-mono-tech">
                      <span
                        className={
                          "inline-flex items-center justify-end gap-1.5 " +
                          (isLowStock(p.quantityInStock) ? "font-semibold text-red-600" : "")
                        }
                      >
                        <LowStockDot qty={p.quantityInStock} />
                        {fmtQty(p.quantityInStock)}
                      </span>
                    </TableCell>
                    <TableCell
                      className="align-top py-1 text-right font-mono-tech text-muted-foreground"
                      title={
                        p.kitTemplateCount
                          ? `In saved kits of ${p.kitTemplateCount} kit template(s)`
                          : "Not in any saved kit"
                      }
                    >
                      {fmtQty(p.totalQtyInKits)}
                    </TableCell>
                    <TableCell className="align-top py-1 text-right font-mono-tech">
                      {miscView === "rejected" ? (
                        <span
                          className={miscValue(p) > 0 ? "text-destructive" : "text-muted-foreground"}
                          title="Quantity rejected during IQC"
                        >
                          {fmtQty(miscValue(p))}
                        </span>
                      ) : miscView === "samples" ? (
                        <SampleStockHover holders={p.sampleHolders}>
                          <span
                            className={miscValue(p) > 0 ? "" : "text-muted-foreground"}
                            title="Out with buyers as samples — not in main stock, not issuable in a kit"
                          >
                            {fmtQty(p.sampleStock)}
                          </span>
                        </SampleStockHover>
                      ) : (
                        <RndStockHover issues={p.rndIssues}>
                          <span>{fmtQty(p.rndStock)}</span>
                        </RndStockHover>
                      )}
                    </TableCell>
                    <TableCell className="align-top py-1">
                      {p.isAlternatePart ? (
                        <Badge variant="warning">Alternate</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    {isApprover && (
                      <TableCell className="align-top py-1 text-right">
                        <div
                          className="flex justify-end gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title="Edit part"
                            onClick={() => setEditing(p)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            title="Delete part"
                            disabled={deletingId === p._id}
                            onClick={() => handleDelete(p)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-destructive" />
                          </Button>
                        </div>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {editing && (
        <EditPartDialog
          part={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) =>
            setParts((list) => list.map((p) => (p._id === updated._id ? { ...p, ...updated } : p)))
          }
        />
      )}

      {viewingId && (
        <PartDetailsDialog
          partId={viewingId}
          initialShowHistory={reopenHistory}
          onClose={() => setViewingId(null)}
          onPartUpdated={(updated) =>
            setParts((list) => list.map((p) => (p._id === updated._id ? { ...p, ...updated } : p)))
          }
        />
      )}

      {showIqcStock && (
        <IqcStockDialog
          onClose={() => setShowIqcStock(false)}
          onChanged={() => {
            // Accepted lines add to main stock, rejected ones to rejected stock.
            setReloadKey((k) => k + 1);
            setIqcReloadKey((k) => k + 1);
          }}
        />
      )}

      {showDuplicates && (
        <DuplicatePartsDialog
          onClose={() => setShowDuplicates(false)}
          onChanged={() => setReloadKey((k) => k + 1)}
        />
      )}

      {showNewPartRequest && (
        <NewPartRequestDialog
          initialSearch={search.trim()}
          onClose={() => setShowNewPartRequest(false)}
          onCreated={() => setMyRequestsReloadKey((k) => k + 1)}
        />
      )}

      {showIssuedReport && <IssuedStockReportDialog onClose={() => setShowIssuedReport(false)} />}

      {showCsvCustomize && (
        <CustomizePartsCsvDialog
          onClose={() => setShowCsvCustomize(false)}
          onDownload={downloadPartsCsv}
          downloading={downloadingCsv}
        />
      )}
    </div>
  );
}