// frontend/src/pages/TaxInvoiceGenerator.jsx
import { useEffect, useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell, TableEmpty } from "@/components/ui/table";
import api from "@/lib/api";
import { stateFromGstin } from "@/lib/gstStates";
import { SortableHead, useSort } from "@/components/SortableHead";
import TaxInvoicePreview, { DEFAULT_BANK_DETAILS, DEFAULT_DECLARATION } from "@/components/TaxInvoicePreview";
import { Plus, Trash2, FileText, Download, RotateCcw, Search, Copy, Eye } from "lucide-react";

// `part` / `partNumber` / `stock` are set when the row was picked from the parts master —
// only such rows are taken out of stock when the invoice is generated.
const emptyItem = () => ({
  description: "",
  hsnSac: "",
  quantity: "1",
  unit: "NOS",
  rate: "",
  part: "",
  partNumber: "",
  stock: null,
});
const emptyParty = () => ({ name: "", address: "", gstin: "", stateName: "", stateCode: "" });

const todayISO = () => new Date().toISOString().slice(0, 10);
const toDateInput = (value) => (value ? new Date(value).toISOString().slice(0, 10) : "");

const COPY_OPTIONS = [
  { key: "original", label: "Original for buyer" },
  { key: "duplicate", label: "Duplicate for transporter" },
  { key: "triplicate", label: "Triplicate for supplier" },
  { key: "all", label: "All three copies" },
];
const COPY_TITLE = {
  original: "ORIGINAL FOR BUYER",
  duplicate: "DUPLICATE FOR TRANSPORTER",
  triplicate: "TRIPLICATE FOR SUPPLIER",
  all: "TRIPLICATE FOR SUPPLIER",
};

const emptyForm = () => ({
  invoiceNo: "",
  invoiceDate: todayISO(),
  irn: "",
  ackNo: "",
  ackDate: "",
  eWayBillNo: "",
  deliveryNote: "",
  deliveryNoteDate: "",
  modeTermsOfPayment: "",
  referenceNoDate: "",
  otherReferences: "",
  buyersOrderNo: "",
  buyersOrderDate: "",
  dispatchDocNo: "",
  dispatchedThrough: "",
  destination: "",
  billOfLadingNo: "",
  motorVehicleNo: "",
  termsOfDelivery: "",
  bankDetails: DEFAULT_BANK_DETAILS,
  declaration: DEFAULT_DECLARATION,
  taxType: "IGST",
  taxRate: "18",
  items: [emptyItem()],
});

const fmtIndian = (n) => {
  const num = Number(n) || 0;
  const [intPart, decPart] = Math.abs(num).toFixed(2).split(".");
  const last3 = intPart.slice(-3);
  const rest = intPart.slice(0, -3);
  const grouped = rest ? rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + last3 : last3;
  return `${num < 0 ? "-" : ""}${grouped}.${decPart}`;
};

// Haryana (06) is intra-state -> CGST + SGST, every other state -> IGST.
const taxTypeForGstin = (gstin) => {
  const cleaned = String(gstin || "").trim();
  if (!cleaned) return null;
  return cleaned.startsWith("06") ? "CGST_SGST" : "IGST";
};

/** Tax invoices go to the central admin for sign-off before the PDF is released (same as PI). */
function ApprovalBadge({ status }) {
  const s = status || "pending";
  const map = {
    pending: ["Awaiting admin approval", "bg-amber-100 text-amber-800 border-amber-200"],
    approved: ["Approved", "bg-emerald-100 text-emerald-800 border-emerald-200"],
    rejected: ["Rejected by admin", "bg-rose-100 text-rose-800 border-rose-200"],
  };
  const [label, cls] = map[s] || map.pending;
  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>
      {label}
    </span>
  );
}

function StatusBadge({ status }) {
  const closed = status === "closed";
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${
        closed
          ? "bg-emerald-100 text-emerald-800 border-emerald-200"
          : "bg-amber-100 text-amber-800 border-amber-200"
      }`}
    >
      {closed ? "Paid / closed" : "Open"}
    </span>
  );
}

/** Part-number box with live lookup; picking a part fills description, HSN/SAC and unit. */
function PartPicker({ item, onPick, onClear }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const { data } = await api.get("/tax-invoice-generator/parts", { params: { q: query.trim() } });
        setResults(data);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, open]);

  useEffect(() => {
    const onClick = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  if (item.part) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
        <span className="min-w-0 truncate">
          <span className="font-mono-tech font-semibold">{item.partNumber}</span>
          {item.stock != null && <span className="text-xs"> · {item.stock} in stock — will be deducted</span>}
        </span>
        <button type="button" className="text-xs underline shrink-0" onClick={onClear}>
          unlink
        </button>
      </div>
    );
  }

  return (
    <div className="relative" ref={boxRef}>
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
      <Input
        className="pl-9"
        value={query}
        placeholder="Search part number (optional) — fills description & HSN, deducts stock"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <div
          className="keep-white absolute left-0 top-full z-[60] mt-1 w-full rounded-md border border-slate-300 bg-white text-[#0f172a] shadow-xl max-h-64 overflow-y-auto"
          style={{ backgroundColor: "#ffffff" }}
        >
          {loading && <div className="px-3 py-2 text-sm text-[#475569]">Searching…</div>}
          {!loading && results.length === 0 && (
            <div className="px-3 py-2 text-sm text-[#475569]">
              {query.trim() ? "No part matches." : "Type a part number or name."} You can also just type the description
              below — that line will not touch stock.
            </div>
          )}
          {!loading &&
            results.map((p) => (
              <button
                type="button"
                key={p._id}
                onClick={() => {
                  onPick(p);
                  setQuery("");
                  setOpen(false);
                }}
                className="keep-white w-full text-left px-3 py-2 bg-white text-[#0f172a] hover:bg-slate-100 flex items-start justify-between gap-3"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-medium truncate font-mono-tech">{p.ttUniquePartNumber}</span>
                  <span className="block text-xs text-[#475569] truncate">
                    {p.itemDescription}
                    {p.hsnCode ? ` · HSN ${p.hsnCode}` : ""}
                  </span>
                </span>
                <span className="text-xs text-[#475569] shrink-0 mt-0.5">
                  {p.quantityInStock} {p.unit}
                </span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/** Name box with live buyer + vendor lookup; picking one fills the whole block. */
function PartyBlockForm({ title, description, party, onChange, onPick, extra }) {
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState(null); // registered buyer/vendor chosen from the list
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const { data } = await api.get("/tax-invoice-generator/parties", { params: { q: party.name.trim() } });
        setResults(data);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [party.name, open]);

  useEffect(() => {
    const onClick = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-display">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-1.5 sm:col-span-2" ref={boxRef}>
          <Label>Name</Label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9"
              value={party.name}
              placeholder="Start typing a buyer or vendor name…"
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                onChange("name", e.target.value);
                setPicked(null);
                setOpen(true);
              }}
            />
            {open && (
              <div
                className="keep-white absolute left-0 top-full z-[60] mt-1 w-full rounded-md border border-slate-300 bg-white text-[#0f172a] shadow-xl max-h-64 overflow-y-auto"
                style={{ backgroundColor: "#ffffff" }}
              >
                {loading && <div className="px-3 py-2 text-sm text-[#475569]">Searching…</div>}
                {party.name.trim() ? (
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="keep-white w-full text-left px-3 py-2 text-sm bg-white text-[#1d4ed8] font-medium hover:bg-slate-100 border-b border-slate-200 flex items-center gap-2"
                  >
                    <Plus className="h-4 w-4 shrink-0" />
                    <span className="truncate">Use “{party.name.trim()}” as a new party (not registered)</span>
                  </button>
                ) : (
                  <div className="px-3 py-2 text-xs text-[#475569] border-b border-slate-200">
                    Pick a registered buyer / vendor, or type any name to invoice someone new.
                  </div>
                )}
                {!loading && results.length === 0 && party.name.trim() && (
                  <div className="px-3 py-2 text-sm text-[#475569]">No registered buyer or vendor matches.</div>
                )}
                {!loading &&
                  results.map((p) => (
                    <button
                      type="button"
                      key={`${p.type}-${p._id}`}
                      onClick={() => {
                        onPick(p);
                        setPicked(p);
                        setOpen(false);
                      }}
                      className="keep-white w-full text-left px-3 py-2 bg-white text-[#0f172a] hover:bg-slate-100 flex items-start justify-between gap-3"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-medium truncate text-[#0f172a]">{p.name}</span>
                        <span className="block text-xs text-[#475569] truncate">
                          {p.gstin ? `GSTIN ${p.gstin}` : "No GSTIN on file"}
                          {p.address ? ` · ${p.address}` : ""}
                        </span>
                      </span>
                      <span className="text-[10px] uppercase tracking-wide text-[#64748b] shrink-0 mt-0.5">
                        {p.type}
                      </span>
                    </button>
                  ))}
              </div>
            )}
          </div>
          {picked ? (
            <p className="text-xs text-muted-foreground">
              Pulled from the registered {picked.type} records ·{" "}
              <button
                type="button"
                className="underline"
                onClick={() => {
                  setPicked(null);
                  onPick({ name: "", address: "", gstin: "", stateName: "", stateCode: "" });
                }}
              >
                clear
              </button>
            </p>
          ) : (
            party.name.trim() && (
              <p className="text-xs text-amber-600">
                New party — not in your buyer / vendor records. Enter the address and GSTIN (if any) below; they are
                saved on this invoice only.
              </p>
            )
          )}
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label>Address</Label>
          <Textarea rows={2} value={party.address} onChange={(e) => onChange("address", e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label>GSTIN/UIN</Label>
          <Input value={party.gstin} onChange={(e) => onChange("gstin", e.target.value.toUpperCase())} />
        </div>
        <div className="grid grid-cols-[1fr_90px] gap-3">
          <div className="space-y-1.5">
            <Label>State name</Label>
            <Input value={party.stateName} onChange={(e) => onChange("stateName", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Code</Label>
            <Input value={party.stateCode} onChange={(e) => onChange("stateCode", e.target.value)} />
          </div>
        </div>
        {extra}
      </CardContent>
    </Card>
  );
}

export default function TaxInvoiceGenerator() {
  const [form, setForm] = useState(emptyForm());
  // "Buyer (Bill to)" = the company invoiced. "Consignee (Ship to)" = where the goods go; it is
  // the same as the buyer unless the box below is unticked, so its address can differ.
  const [buyer, setBuyer] = useState(emptyParty());
  const [consignee, setConsignee] = useState(emptyParty());
  const [sameConsignee, setSameConsignee] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [generated, setGenerated] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [copyChoice, setCopyChoice] = useState("triplicate");
  const [copiedFrom, setCopiedFrom] = useState(null);

  const [history, setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const { sort, toggle, apply } = useSort();
  const sortedHistory = apply(history, {
    invoiceNo: (r) => r.invoiceNo,
    buyer: (r) => r.buyer?.name || r.consignee?.name,
    date: (r) => (r.invoiceDate ? new Date(r.invoiceDate).getTime() : null),
    approval: (r) => r.approvalStatus,
    status: (r) => r.status,
    total: (r) => Number(r.totalAmount),
  });

  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const { data } = await api.get("/tax-invoice-generator");
      setHistory(data);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not load previous tax invoices");
    } finally {
      setLoadingHistory(false);
    }
  };

  const loadNextNo = async (date) => {
    try {
      const { data } = await api.get("/tax-invoice-generator/next-no", { params: { date } });
      setForm((f) => (f.invoiceNo ? f : { ...f, invoiceNo: data.invoiceNo }));
    } catch {
      /* stays empty — it can be typed in */
    }
  };

  useEffect(() => {
    loadHistory();
    loadNextNo(todayISO());
  }, []);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // --- parties ----------------------------------------------------------
  const changeParty = (setter) => (key, value) =>
    setter((p) => {
      const next = { ...p, [key]: value };
      // typing a GSTIN fills the state name / code from its first two digits
      if (key === "gstin") {
        const st = stateFromGstin(value);
        if (st.stateName) {
          next.stateName = st.stateName;
          next.stateCode = st.stateCode;
        }
      }
      return next;
    });
  const pickParty = (setter) => (p) =>
    setter({ name: p.name, address: p.address || "", gstin: p.gstin || "", stateName: p.stateName || "", stateCode: p.stateCode || "" });

  // The buyer's GSTIN drives the tax type (unless the invoice is no-tax)
  const taxGstin = buyer.gstin || (sameConsignee ? "" : consignee.gstin);
  useEffect(() => {
    const derived = taxTypeForGstin(taxGstin);
    if (derived) setForm((f) => (f.taxType === "NONE" ? f : { ...f, taxType: derived }));
  }, [taxGstin]);

  // --- items ----------------------------------------------------------------
  const setItem = (i, key) => (e) => {
    const value = e.target.value;
    setForm((f) => {
      const items = [...f.items];
      items[i] = { ...items[i], [key]: value };
      return { ...f, items };
    });
  };
  const pickPart = (i) => (p) =>
    setForm((f) => {
      const items = [...f.items];
      items[i] = {
        ...items[i],
        part: p._id,
        partNumber: p.ttUniquePartNumber,
        stock: p.quantityInStock,
        description: p.itemDescription || items[i].description,
        hsnSac: p.hsnCode || items[i].hsnSac,
        unit: (p.unit || items[i].unit || "NOS").toUpperCase(),
      };
      return { ...f, items };
    });
  const clearPart = (i) => () =>
    setForm((f) => {
      const items = [...f.items];
      items[i] = { ...items[i], part: "", partNumber: "", stock: null };
      return { ...f, items };
    });
  const addItem = () => setForm((f) => ({ ...f, items: [...f.items, emptyItem()] }));
  const removeItem = (i) =>
    setForm((f) => ({ ...f, items: f.items.length > 1 ? f.items.filter((_, idx) => idx !== i) : f.items }));

  const liveSubTotal = form.items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.rate) || 0), 0);
  const liveTaxRate = form.taxType === "NONE" ? 0 : Number(form.taxRate) || 0;
  const liveTax = liveSubTotal * (liveTaxRate / 100);
  const liveTotal = liveSubTotal + liveTax;

  const usedNos = useMemo(
    () => new Set(history.map((c) => String(c.invoiceNo || "").trim().toUpperCase())),
    [history]
  );
  const noTaken = form.invoiceNo.trim() !== "" && usedNos.has(form.invoiceNo.trim().toUpperCase());

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return sortedHistory;
    return sortedHistory.filter(
      (c) =>
        String(c.invoiceNo || "").toLowerCase().includes(q) ||
        String(c.buyer?.name || "").toLowerCase().includes(q) ||
        String(c.consignee?.name || "").toLowerCase().includes(q) ||
        String(c.buyersOrderNo || "").toLowerCase().includes(q)
    );
  }, [sortedHistory, historyQuery]);

  const resetForm = () => {
    setForm(emptyForm());
    setBuyer(emptyParty());
    setConsignee(emptyParty());
    setSameConsignee(true);
    setGenerated(null);
    setCopiedFrom(null);
    loadNextNo(todayISO());
  };

  // Fill the form from an earlier invoice (new number, today's date; e-invoice / e-way bill ids stay blank).
  const copyFrom = async (c) => {
    try {
      const { data } = await api.get(`/tax-invoice-generator/${c._id}/copy`);
      setForm({
        invoiceNo: data.invoiceNo || "",
        invoiceDate: toDateInput(data.invoiceDate) || todayISO(),
        irn: "",
        ackNo: "",
        ackDate: "",
        eWayBillNo: "",
        deliveryNote: data.deliveryNote || "",
        deliveryNoteDate: toDateInput(data.deliveryNoteDate),
        modeTermsOfPayment: data.modeTermsOfPayment || "",
        referenceNoDate: data.referenceNoDate || "",
        otherReferences: data.otherReferences || "",
        buyersOrderNo: data.buyersOrderNo || "",
        buyersOrderDate: toDateInput(data.buyersOrderDate),
        dispatchDocNo: data.dispatchDocNo || "",
        dispatchedThrough: data.dispatchedThrough || "",
        destination: data.destination || "",
        billOfLadingNo: data.billOfLadingNo || "",
        motorVehicleNo: data.motorVehicleNo || "",
        termsOfDelivery: data.termsOfDelivery || "",
        bankDetails: data.bankDetails || DEFAULT_BANK_DETAILS,
        declaration: data.declaration || DEFAULT_DECLARATION,
        taxType: data.taxType || "IGST",
        taxRate: String(data.taxRate ?? "18"),
        items: data.items?.length
          ? data.items.map((it) => ({
              description: it.description || "",
              hsnSac: it.hsnSac || "",
              quantity: String(it.quantity ?? ""),
              unit: it.unit || "NOS",
              rate: String(it.rate ?? ""),
              part: it.part || "",
              partNumber: it.ttUniquePartNumber || "",
              stock: null,
            }))
          : [emptyItem()],
      });
      const copiedBuyer = { ...emptyParty(), ...(data.buyer?.name ? data.buyer : data.consignee || {}) };
      const copiedConsignee = { ...emptyParty(), ...(data.consignee || {}) };
      const same =
        !copiedConsignee.name ||
        (copiedConsignee.name === copiedBuyer.name &&
          copiedConsignee.address === copiedBuyer.address &&
          copiedConsignee.gstin === copiedBuyer.gstin);
      setBuyer(copiedBuyer);
      setConsignee(same ? emptyParty() : copiedConsignee);
      setSameConsignee(same);
      setGenerated(null);
      setCopiedFrom(c.invoiceNo);
      toast.success(`Copied ${c.invoiceNo} → ${data.invoiceNo}`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not copy that invoice");
    }
  };

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!form.invoiceNo.trim()) return toast.error("Invoice no. is required");
    if (!buyer.name.trim()) return toast.error("Buyer name is required");
    if (!sameConsignee && !consignee.name.trim()) return toast.error("Consignee name is required");
    if (noTaken) return toast.error(`${form.invoiceNo.trim()} already exists — use a different number`);
    if (form.items.some((it) => !it.description.trim() || !it.quantity)) {
      return toast.error("Every item needs a description and quantity");
    }

    // Part-linked rows are taken out of stock — warn early when the total is more than is in stock.
    const asked = {};
    for (const it of form.items) if (it.part) asked[it.part] = (asked[it.part] || 0) + (Number(it.quantity) || 0);
    for (const it of form.items) {
      if (it.part && it.stock != null && asked[it.part] > it.stock) {
        return toast.error(`${it.partNumber}: only ${it.stock} in stock, but ${asked[it.part]} requested`);
      }
    }

    setSubmitting(true);
    try {
      const { data } = await api.post("/tax-invoice-generator", {
        ...form,
        ackDate: form.ackDate || undefined,
        buyersOrderDate: form.buyersOrderDate || undefined,
        deliveryNoteDate: form.deliveryNoteDate || undefined,
        buyer,
        consignee: sameConsignee ? buyer : consignee,
        items: form.items.map((it) => ({
          description: it.description,
          hsnSac: it.hsnSac,
          quantity: Number(it.quantity),
          unit: it.unit,
          rate: Number(it.rate) || 0,
          part: it.part || undefined,
        })),
      });
      setGenerated(data);
      toast.success(
        data.approvalStatus === "approved"
          ? "Tax invoice generated"
          : "Tax invoice generated — sent to the admin for approval"
      );
      loadHistory();
      setCopiedFrom(null);
      setForm((f) => ({ ...f, invoiceNo: "" }));
      loadNextNo(form.invoiceDate);
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not generate tax invoice");
    } finally {
      setSubmitting(false);
    }
  };

  const download = async (c) => {
    if (c?.approvalStatus && c.approvalStatus !== "approved") {
      toast.error(
        c.approvalStatus === "rejected"
          ? "This tax invoice was rejected by the admin."
          : "This tax invoice is waiting for admin approval."
      );
      return;
    }
    setDownloading(true);
    try {
      const { data } = await api.get(`/tax-invoice-generator/${c._id}/download`, {
        params: { copy: copyChoice },
        responseType: "blob",
      });
      const url = window.URL.createObjectURL(new Blob([data], { type: "application/pdf" }));
      const safeName = (c.invoiceNo || "Tax_Invoice").replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
      const link = document.createElement("a");
      link.href = url;
      link.download = `${safeName}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      toast.error("Could not generate the PDF — try again");
    } finally {
      setDownloading(false);
    }
  };

  const toggleStatus = async (c) => {
    try {
      const { data } = await api.patch(`/tax-invoice-generator/${c._id}/status`, {
        status: c.status === "closed" ? "open" : "closed",
      });
      setHistory((h) => h.map((x) => (x._id === data._id ? data : x)));
      setGenerated((g) => (g && g._id === data._id ? data : g));
    } catch (err) {
      toast.error(err.response?.data?.message || "Could not update the status");
    }
  };

  const copySelect = (
    <Select value={copyChoice} onValueChange={setCopyChoice}>
      <SelectTrigger className="w-[210px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {COPY_OPTIONS.map((o) => (
          <SelectItem key={o.key} value={o.key}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div>
      <div className="mb-6">
        <h1 className="font-display text-2xl font-semibold">Tax invoice generator</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Fill in the buyer and item details to generate a GST Tax Invoice in the standard Technotrendz format —
          preview it below, then download the PDF.
        </p>
      </div>

      {copiedFrom && (
        <div className="mb-4 flex items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            Copied from <span className="font-medium">{copiedFrom}</span> — it will be saved as{" "}
            <span className="font-medium">{form.invoiceNo}</span>. IRN, acknowledgement and e-way bill details were not copied.
          </span>
          <Button type="button" size="sm" variant="outline" onClick={resetForm}>
            Start a fresh invoice
          </Button>
        </div>
      )}

      <form onSubmit={handleGenerate} className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">Invoice details</CardTitle>
            <CardDescription>
              The number follows the TISPL/INV/&lt;no.&gt;/&lt;FY&gt; series for the financial year and increments with every
              invoice — edit it if you need a different one.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label>Invoice no.</Label>
              <Input
                value={form.invoiceNo}
                onChange={set("invoiceNo")}
                placeholder="TISPL/INV/07/26-27"
                aria-invalid={noTaken}
                className={noTaken ? "border-destructive focus-visible:ring-destructive" : undefined}
                required
              />
              {noTaken && <p className="text-xs text-destructive">This invoice number already exists.</p>}
            </div>
            <div className="space-y-1.5">
              <Label>Invoice date</Label>
              <Input type="date" value={form.invoiceDate} onChange={set("invoiceDate")} required />
            </div>
            <div className="space-y-1.5">
              <Label>e-Way bill no.</Label>
              <Input value={form.eWayBillNo} onChange={set("eWayBillNo")} placeholder="312384437850" />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label>IRN (e-invoice)</Label>
              <Input value={form.irn} onChange={set("irn")} placeholder="Optional — 64-character IRN from the e-invoice portal" />
            </div>
            <div className="space-y-1.5">
              <Label>Ack no.</Label>
              <Input value={form.ackNo} onChange={set("ackNo")} />
            </div>
            <div className="space-y-1.5">
              <Label>Ack date</Label>
              <Input type="date" value={form.ackDate} onChange={set("ackDate")} />
            </div>
          </CardContent>
        </Card>

        <PartyBlockForm
          title="Buyer (Bill to)"
          description="The company the invoice is made out to. Search registered buyers and vendors — details fill in automatically and stay editable."
          party={buyer}
          onChange={changeParty(setBuyer)}
          onPick={pickParty(setBuyer)}
          extra={
            <label className="sm:col-span-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={sameConsignee}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setSameConsignee(checked);
                  // start the separate consignee block from the buyer's details so only the address needs changing
                  if (!checked && !consignee.name && !consignee.address) setConsignee({ ...buyer });
                }}
                className="h-4 w-4"
              />
              The goods are shipped to the same address as the buyer
            </label>
          }
        />

        {!sameConsignee && (
          <PartyBlockForm
            title="Consignee (Ship to)"
            description="Where the goods are actually being delivered — printed in the “Consignee (Ship to)” box, and can differ from the buyer's address."
            party={consignee}
            onChange={changeParty(setConsignee)}
            onPick={pickParty(setConsignee)}
          />
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">References &amp; transport</CardTitle>
            <CardDescription>All optional — whatever is filled in is printed in the matching box.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              ["deliveryNote", "Delivery note"],
              ["modeTermsOfPayment", "Mode/terms of payment"],
              ["referenceNoDate", "Reference no. & date"],
              ["otherReferences", "Other references"],
              ["buyersOrderNo", "Buyer's order no."],
              ["dispatchDocNo", "Dispatch doc no."],
              ["dispatchedThrough", "Dispatched through"],
              ["destination", "Destination"],
              ["billOfLadingNo", "Bill of lading / LR-RR no."],
              ["motorVehicleNo", "Motor vehicle no."],
            ].map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label>{label}</Label>
                <Input value={form[key]} onChange={set(key)} />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label>Buyer's order date</Label>
              <Input type="date" value={form.buyersOrderDate} onChange={set("buyersOrderDate")} />
            </div>
            <div className="space-y-1.5">
              <Label>Delivery note date</Label>
              <Input type="date" value={form.deliveryNoteDate} onChange={set("deliveryNoteDate")} />
            </div>
            <div className="space-y-1.5 sm:col-span-3">
              <Label>Terms of delivery</Label>
              <Textarea
                rows={2}
                value={form.termsOfDelivery}
                onChange={set("termsOfDelivery")}
                placeholder={"REF PO NO : HO26POS302 DTD 24-07-2026\nSUBSEQUENTLY PI NO : TTZ/PI/022R/26-27"}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">Items</CardTitle>
            <CardDescription>
              One row per line item — quantity × rate feeds the totals. Search a part number to fill the description and HSN/SAC
              automatically; those quantities are deducted from stock when the invoice is generated (a rejected invoice puts
              them back). Rows without a part are not linked to stock. Press Enter in a description for extra lines
              (specifications, serial numbers).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {form.items.map((item, i) => (
              <div
                key={i}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end border-b border-border pb-4 last:border-0 last:pb-0"
              >
                <div className="space-y-1.5 sm:col-span-12">
                  <Label>Part number</Label>
                  <PartPicker item={item} onPick={pickPart(i)} onClear={clearPart(i)} />
                </div>
                <div className="space-y-1.5 sm:col-span-4">
                  <Label>Description of goods</Label>
                  <Textarea
                    rows={3}
                    value={item.description}
                    onChange={setItem(i, "description")}
                    placeholder="Disconnecting and Earthing Device"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>HSN/SAC</Label>
                  <Input value={item.hsnSac} onChange={setItem(i, "hsnSac")} placeholder="85365010" />
                </div>
                <div className="space-y-1.5 sm:col-span-1">
                  <Label>Qty</Label>
                  <Input type="number" min="0" step="any" value={item.quantity} onChange={setItem(i, "quantity")} />
                </div>
                <div className="space-y-1.5 sm:col-span-1">
                  <Label>Unit</Label>
                  <Input value={item.unit} onChange={setItem(i, "unit")} placeholder="NOS" />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Rate</Label>
                  <Input type="number" min="0" step="any" value={item.rate} onChange={setItem(i, "rate")} />
                </div>
                <div className="space-y-1.5 sm:col-span-1">
                  <Label className="text-xs text-muted-foreground">Amount</Label>
                  <p className="font-mono-tech text-sm py-2">
                    {fmtIndian((Number(item.quantity) || 0) * (Number(item.rate) || 0))}
                  </p>
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  <Button type="button" variant="ghost" size="icon" onClick={() => removeItem(i)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={addItem}>
              <Plus className="h-3.5 w-3.5 mr-1.5" /> Add item
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">Bank details &amp; declaration</CardTitle>
            <CardDescription>Pre-filled with the standard Technotrendz details — edit only if they change.</CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Company's bank details</Label>
              <Textarea rows={5} value={form.bankDetails} onChange={set("bankDetails")} />
            </div>
            <div className="space-y-1.5">
              <Label>Declaration</Label>
              <Textarea rows={5} value={form.declaration} onChange={set("declaration")} />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">Tax</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Tax type</Label>
              <Select value={form.taxType} onValueChange={(v) => setForm((f) => ({ ...f, taxType: v }))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="IGST">IGST</SelectItem>
                  <SelectItem value="CGST_SGST">CGST + SGST</SelectItem>
                  <SelectItem value="NONE">None</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Set from the buyer's GSTIN (state code 06 → CGST + SGST, otherwise IGST) — change it only if needed.
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Tax rate (%)</Label>
              <Input
                type="number"
                min="0"
                max="100"
                step="any"
                value={form.taxRate}
                onChange={set("taxRate")}
                disabled={form.taxType === "NONE"}
              />
            </div>
          </CardContent>
          <CardFooter className="justify-between items-center">
            <div className="text-sm text-muted-foreground">
              Subtotal <span className="font-mono-tech text-foreground">{fmtIndian(liveSubTotal)}</span>
              {liveTaxRate > 0 && (
                <>
                  {" "}
                  + tax <span className="font-mono-tech text-foreground">{fmtIndian(liveTax)}</span>
                </>
              )}{" "}
              = <span className="font-mono-tech font-semibold text-foreground">{fmtIndian(liveTotal)}</span>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={resetForm}>
                <RotateCcw className="h-4 w-4 mr-2" />
                Reset
              </Button>
              <Button type="submit" disabled={submitting || noTaken}>
                <FileText className="h-4 w-4 mr-2" />
                {submitting ? "Generating..." : "Generate tax invoice"}
              </Button>
            </div>
          </CardFooter>
        </Card>
      </form>

      {generated && (
        <div className="mt-8 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-lg font-semibold">Preview</h2>
              <span className="id-chip">{generated.invoiceNo}</span>
              <ApprovalBadge status={generated.approvalStatus} />
              <StatusBadge status={generated.status} />
            </div>
            <div className="flex items-center gap-2">
              {copySelect}
              <Button
                onClick={() => download(generated)}
                disabled={downloading || generated.approvalStatus !== "approved"}
                title={
                  generated.approvalStatus === "approved"
                    ? "Download the PDF"
                    : "Available once the admin approves this tax invoice"
                }
              >
                <Download className="h-4 w-4 mr-2" />
                {downloading ? "Preparing..." : "Download PDF"}
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto thin-scroll rounded-md bg-muted p-4">
            <TaxInvoicePreview invoice={generated} copyLabel={COPY_TITLE[copyChoice]} />
          </div>
        </div>
      )}

      <div className="mt-10">
        <div className="flex items-end justify-between flex-wrap gap-3 mb-3">
          <div>
            <h2 className="font-display text-lg font-semibold mb-1">Previously generated</h2>
            <p className="text-sm text-muted-foreground">
              Every tax invoice generated so far, newest first. Mark an invoice as paid once the payment is received.
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            PDF copy: {copySelect}
          </div>
        </div>
        <Card>
          <CardContent className="pt-6 space-y-4">
            <div className="relative max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search by invoice no., buyer or order no…"
                value={historyQuery}
                onChange={(e) => setHistoryQuery(e.target.value)}
              />
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <SortableHead label="Invoice no." sortKey="invoiceNo" sort={sort} onSort={toggle} />
                  <SortableHead label="Buyer" sortKey="buyer" sort={sort} onSort={toggle} />
                  <SortableHead label="Date" sortKey="date" sort={sort} onSort={toggle} />
                  <SortableHead label="Approval" sortKey="approval" sort={sort} onSort={toggle} />
                  <SortableHead label="Payment" sortKey="status" sort={sort} onSort={toggle} />
                  <SortableHead label="Total" sortKey="total" sort={sort} onSort={toggle} align="right" />
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loadingHistory && <TableEmpty colSpan={7}>Loading…</TableEmpty>}
                {!loadingHistory && filteredHistory.length === 0 && (
                  <TableEmpty colSpan={7}>No tax invoices found.</TableEmpty>
                )}
                {!loadingHistory &&
                  filteredHistory.map((c) => (
                    <TableRow key={c._id}>
                      <TableCell>
                        <span className="id-chip">{c.invoiceNo}</span>
                      </TableCell>
                      <TableCell className="font-medium">{c.buyer?.name || c.consignee?.name}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {new Date(c.invoiceDate).toLocaleDateString()}
                      </TableCell>
                      <TableCell>
                        <ApprovalBadge status={c.approvalStatus} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={c.status} />
                      </TableCell>
                      <TableCell className="text-right font-mono-tech">{fmtIndian(c.totalAmount)}</TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2 flex-wrap">
                          <Button size="sm" variant="ghost" onClick={() => setGenerated(c)}>
                            <Eye className="h-3.5 w-3.5 mr-1.5" /> Preview
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => copyFrom(c)}>
                            <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => toggleStatus(c)}>
                            {c.status === "closed" ? "Reopen" : "Mark paid"}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => download(c)} disabled={downloading || c.approvalStatus !== "approved"}>
                            <Download className="h-3.5 w-3.5 mr-1.5" /> Download
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}