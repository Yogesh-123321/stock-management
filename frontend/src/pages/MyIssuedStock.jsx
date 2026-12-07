import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { PackageSearch, RefreshCw } from "lucide-react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";

const fmtDate = (d) =>
  d
    ? new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "";

const STATUS_TABS = [
  { key: "", label: "All" },
  { key: "holding", label: "Still with me" },
  { key: "returned", label: "Returned" },
];

/*
  "My issued stock" — visible to every signed-in user.

  Shows the stock (R&D issues) that has been issued TO the signed-in user:
  what they were given, when, by whom, how much they have handed back and
  how much they still hold. The server scopes the data to the logged-in
  account (GET /parts/my-issued-stock) — nobody can see anyone else's here.
*/
export default function MyIssuedStock() {
  const [data, setData] = useState({ totals: null, parts: [], issues: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const t = setTimeout(() => {
      api
        .get("/parts/my-issued-stock", {
          params: { search: search.trim() || undefined, status: status || undefined },
        })
        .then(({ data: d }) => {
          if (!cancelled) setData({ totals: d.totals, parts: d.parts || [], issues: d.issues || [] });
        })
        .catch((err) => {
          if (!cancelled) {
            setData({ totals: null, parts: [], issues: [] });
            toast.error(err.response?.data?.message || "Could not load your issued stock");
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [search, status, reloadKey]);

  const { totals, parts, issues } = data;
  const filtering = Boolean(search.trim() || status);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold">My issued stock</h1>
          <p className="text-sm text-muted-foreground">
            Parts that have been issued to you, and how much of each you still hold.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)}>
          <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </div>

      {totals && (
        <div className="grid gap-3 sm:grid-cols-3">
          <SummaryTile label="Issued to me" value={totals.issuedQuantity} sub={`${totals.partCount} part(s)`} />
          <SummaryTile label="Returned" value={totals.returnedQuantity} tone="text-emerald-600" />
          <SummaryTile label="Still with me" value={totals.outstandingQuantity} tone="text-foreground" strong />
        </div>
      )}

      {parts.some((p) => p.outstandingQuantity > 0) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">Currently with me — part wise</CardTitle>
            <CardDescription>Total still held per part across all issues.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-3 py-1.5 font-semibold">Part</th>
                  <th className="px-3 py-1.5 text-right font-semibold">Issued</th>
                  <th className="px-3 py-1.5 text-right font-semibold">Returned</th>
                  <th className="px-3 py-1.5 text-right font-semibold">With me</th>
                </tr>
              </thead>
              <tbody>
                {parts
                  .filter((p) => p.outstandingQuantity > 0)
                  .map((p) => (
                    <tr key={p.partId} className="border-b border-border last:border-b-0 align-top">
                      <td className="px-3 py-1.5">
                        <div className="font-mono-tech text-xs font-semibold">{p.ttUniquePartNumber}</div>
                        <div className="text-[11px] text-muted-foreground">{p.itemDescription}</div>
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono-tech">
                        {p.issuedQuantity}
                        {p.unit ? ` ${p.unit}` : ""}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono-tech text-emerald-600">
                        {p.returnedQuantity || "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono-tech font-semibold">
                        {p.outstandingQuantity}
                        {p.unit ? ` ${p.unit}` : ""}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-display">
            <PackageSearch className="h-4 w-4" />
            Issue history
          </CardTitle>
          <CardDescription>Every time stock was issued to you, newest first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="max-w-sm"
              placeholder="Search part number, description, remarks or issued by"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="flex gap-1">
              {STATUS_TABS.map((t) => (
                <Button
                  key={t.key || "all"}
                  type="button"
                  size="sm"
                  variant={status === t.key ? "default" : "outline"}
                  onClick={() => setStatus(t.key)}
                >
                  {t.label}
                </Button>
              ))}
            </div>
          </div>

          {loading ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : issues.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {filtering ? "Nothing matches your filters." : "No stock has been issued to you yet."}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="bg-secondary/70 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="px-3 py-1.5 font-semibold">Date</th>
                    <th className="px-3 py-1.5 font-semibold">Part</th>
                    <th className="px-3 py-1.5 text-right font-semibold">Qty</th>
                    <th className="px-3 py-1.5 font-semibold">Issued by</th>
                    <th className="px-3 py-1.5 font-semibold">Remarks</th>
                    <th className="px-3 py-1.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.map((it) => (
                    <tr key={it._id} className="border-b border-border last:border-b-0 align-top">
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                        {fmtDate(it.date)}
                      </td>
                      <td className="px-3 py-1.5">
                        <div className="font-mono-tech text-xs font-semibold">{it.ttUniquePartNumber}</div>
                        <div className="text-[11px] text-muted-foreground">{it.itemDescription}</div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono-tech">
                        {it.quantity}
                        {it.unit ? ` ${it.unit}` : ""}
                      </td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">{it.issuedBy || "—"}</td>
                      <td className="px-3 py-1.5 text-xs">{it.remarks || "—"}</td>
                      <td className="px-3 py-1.5 text-xs">
                        {it.outstandingQuantity > 0 ? (
                          <div className="space-y-0.5">
                            <span className="font-medium text-amber-600">
                              {it.outstandingQuantity} still with me
                            </span>
                            {it.returnedQuantity > 0 && (
                              <div className="text-emerald-600">{it.returnedQuantity} returned</div>
                            )}
                          </div>
                        ) : (
                          <span className="font-medium text-emerald-600">Fully returned</span>
                        )}
                        {it.returns.map((r) => (
                          <div key={r._id} className="text-[11px] text-muted-foreground">
                            {r.quantity} back on {fmtDate(r.date)}
                            {r.returnedBy ? ` · ${r.returnedBy}` : ""}
                            {r.remarks ? ` · ${r.remarks}` : ""}
                          </div>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function SummaryTile({ label, value, sub, tone = "text-foreground", strong = false }) {
  return (
    <div className="rounded-lg border border-border bg-card px-4 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className={cn("font-mono-tech text-2xl", strong ? "font-bold" : "font-semibold", tone)}>{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}