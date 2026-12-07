import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { PackageSearch, RefreshCw, Undo2, Users, Clock, Flame } from "lucide-react";
import api from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import IssuedStockRequestDialog from "@/components/IssuedStockRequestDialog";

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

  From here the holder can also RETURN stock or GIVE it to someone else.
  Both only raise a request: it goes to the admin's Approvals page and the
  stock moves (back to main stock / to the other person) once it is approved.
*/
export default function MyIssuedStock() {
  const [data, setData] = useState({ totals: null, parts: [], issues: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  // My return / transfer requests, and the dialog that raises a new one.
  const [requests, setRequests] = useState([]);
  const [dialog, setDialog] = useState({ open: false, mode: "return", issue: null });

  useEffect(() => {
    let cancelled = false;
    api
      .get("/parts/my-issued-stock/requests")
      .then(({ data: d }) => !cancelled && setRequests(d.items || []))
      .catch(() => !cancelled && setRequests([]));
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  // Units of each issue line already waiting for admin approval.
  const pendingByIssue = {};
  for (const r of requests) {
    if (r.status !== "pending") continue;
    pendingByIssue[r.entityId] = (pendingByIssue[r.entityId] || 0) + (Number(r.payload?.quantity) || 0);
  }
  const openDialog = (mode, issue) => setDialog({ open: true, mode, issue });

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
        <div className="grid gap-3 sm:grid-cols-4">
          <SummaryTile label="Issued to me" value={totals.issuedQuantity} sub={`${totals.partCount} part(s)`} />
          <SummaryTile label="Returned / handed over" value={totals.returnedQuantity} tone="text-emerald-600" />
          <SummaryTile label="Consumed" value={totals.consumedQuantity || 0} tone="text-amber-600" />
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
                  <th className="px-3 py-1.5 text-right font-semibold">Consumed</th>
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
                      <td className="px-3 py-1.5 text-right font-mono-tech text-amber-600">
                        {p.consumedQuantity || "—"}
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
                    <th className="px-3 py-1.5 font-semibold">Action</th>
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
                          <span className="font-medium text-emerald-600">Nothing left with me</span>
                        )}
                        {it.returns.map((r) => (
                          <div key={r._id} className="text-[11px] text-muted-foreground">
                            {r.quantity} {/^Transferred to/i.test(r.remarks || "") ? "given on" : "back on"}{" "}
                            {fmtDate(r.date)}
                            {r.returnedBy ? ` · ${r.returnedBy}` : ""}
                            {r.remarks ? ` · ${r.remarks}` : ""}
                          </div>
                        ))}
                        {(it.consumptions || []).map((c) => (
                          <div key={c._id} className="text-[11px] text-amber-700">
                            {c.quantity} consumed on {fmtDate(c.date)}
                            {c.remarks ? ` · ${c.remarks}` : ""}
                          </div>
                        ))}
                        {pendingByIssue[it._id] > 0 && (
                          <div className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-amber-700">
                            <Clock className="h-3 w-3" />
                            {pendingByIssue[it._id]} waiting for admin approval
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-1.5">
                        {(() => {
                          const available = Math.round((it.outstandingQuantity - (pendingByIssue[it._id] || 0)) * 1000) / 1000;
                          if (available <= 0) return <span className="text-[11px] text-muted-foreground">—</span>;
                          return (
                            <div className="flex gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => openDialog("return", { ...it, available })}
                              >
                                <Undo2 className="mr-1 h-3 w-3" /> Return
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => openDialog("consume", { ...it, available })}
                              >
                                <Flame className="mr-1 h-3 w-3" /> Consumed
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 px-2 text-xs"
                                onClick={() => openDialog("transfer", { ...it, available })}
                              >
                                <Users className="mr-1 h-3 w-3" /> Give to someone
                              </Button>
                            </div>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {requests.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base font-display">My return / transfer requests</CardTitle>
            <CardDescription>
              These go to an admin first. The stock only moves once a request is approved.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="px-3 py-1.5 font-semibold">Date</th>
                  <th className="px-3 py-1.5 font-semibold">Request</th>
                  <th className="px-3 py-1.5 font-semibold">Goes to</th>
                  <th className="px-3 py-1.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r._id} className="border-b border-border last:border-b-0 align-top">
                    <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted-foreground">
                      {fmtDate(r.createdAt)}
                    </td>
                    <td className="px-3 py-1.5">
                      <div className="text-xs font-medium">{r.title}</div>
                      {r.requestRemarks && (
                        <div className="text-[11px] text-muted-foreground">{r.requestRemarks}</div>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-xs">{r.payload?.destinationLabel || "—"}</td>
                    <td className="px-3 py-1.5 text-xs">
                      <span
                        className={cn(
                          "font-medium capitalize",
                          r.status === "approved" && "text-emerald-600",
                          r.status === "rejected" && "text-rose-600",
                          r.status === "pending" && "text-amber-600"
                        )}
                      >
                        {r.status === "pending" ? "Waiting for admin" : r.status}
                      </span>
                      {r.status !== "pending" && r.reviewedBy?.name && (
                        <div className="text-[11px] text-muted-foreground">
                          by {r.reviewedBy.name}
                          {r.reviewRemarks ? ` · ${r.reviewRemarks}` : ""}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}

      <IssuedStockRequestDialog
        open={dialog.open}
        onOpenChange={(o) => setDialog((d) => ({ ...d, open: o }))}
        mode={dialog.mode}
        issue={dialog.issue}
        available={dialog.issue?.available ?? 0}
        onDone={() => setReloadKey((k) => k + 1)}
      />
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