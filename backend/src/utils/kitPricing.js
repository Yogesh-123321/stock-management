/*
  Kit pricing — "what is the material in this kit worth?"

  Nothing new is stored. Every price already lives on the receipts
  (StockEntry.price, entered per delivery at receiving time, with the lot's
  batchCode stamped on once the delivery is applied to stock), and every
  issued kit line already records which batch(es) it was drawn from
  (KitIssue line.batchBreakdown, FIFO). So the value of an issued line is

      sum over its batches of  (quantity drawn from that batch) x (that batch's rate)

  and the value of a kit is the sum of its lines.

  Rate of one batch of one part
    1. Weighted average of the prices on the applied receipts of that part in
       that batch (a batch can hold more than one receipt, e.g. two deliveries
       billed in the same week). Receipts with no price entered are ignored.
    2. If no receipt of that batch carries a price (or the draw came from
       un-batched stock — legacy / manual correction), the part master's own
       registered rate (Part.price) is used and the line is flagged
       `source: "master"` so the screen can mark it as an estimate.
    3. If there is no rate at all, that quantity is left out of the total and
       counted in `unpricedQty` — it is never silently priced at zero.

  Totals are recomputed on every request, exactly like the batch balances in
  batchAllocation.js, so they can never drift from the ledger.
*/
import StockEntry from "../models/StockEntry.js";
import Part from "../models/Part.js";
import KitIssue from "../models/KitIssue.js";

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const r4 = (n) => Math.round((Number(n) || 0) * 1e4) / 1e4;
const idOf = (v) => String(v?._id || v || "");

// Builds a lookup for every part in `partIds`: rateFor(partId, batchCode).
async function buildRateContext(partIds) {
  const ids = [...new Set(partIds.filter(Boolean))];
  const batchAgg = new Map(); // "part|batch" -> { amount, qty }
  const masterRate = new Map(); // part -> Part.price

  if (ids.length) {
    const receipts = await StockEntry.find({
      part: { $in: ids },
      stockApplied: true,
      price: { $ne: null },
    })
      .select("part batchCode quantityReceived price")
      .lean();
    for (const e of receipts) {
      const qty = Number(e.quantityReceived) || 0;
      const price = Number(e.price);
      if (!(qty > 0) || !Number.isFinite(price)) continue;
      const key = `${idOf(e.part)}|${e.batchCode || ""}`;
      const a = batchAgg.get(key) || { amount: 0, qty: 0 };
      a.amount += qty * price;
      a.qty += qty;
      batchAgg.set(key, a);
    }

    const parts = await Part.find({ _id: { $in: ids } }).select("price").lean();
    for (const p of parts) {
      if (p.price !== null && p.price !== undefined && Number(p.price) > 0) {
        masterRate.set(String(p._id), Number(p.price));
      }
    }
  }

  return {
    rateFor(partId, batchCode) {
      const a = batchAgg.get(`${partId}|${batchCode || ""}`);
      if (a && a.qty > 0) return { rate: a.amount / a.qty, source: "batch" };
      const m = masterRate.get(String(partId));
      if (m !== undefined) return { rate: m, source: "master" };
      return { rate: null, source: "none" };
    },
  };
}

// Prices every line of one issue (mutates the lines, returns the issue totals).
function priceLines(lines, ctx) {
  let total = 0;
  let unpricedLines = 0;
  let estimatedLines = 0;

  for (const line of lines || []) {
    const partId = idOf(line.part);
    const issued = Number(line.qtyIssued) || 0;
    let draws = (line.batchBreakdown || []).filter((b) => Number(b.quantity) > 0);
    // Issued quantity with no recorded breakdown: treat it as un-batched stock.
    if (!draws.length && issued > 0) draws = [{ batchCode: null, quantity: issued }];

    let amount = 0;
    let unpricedQty = 0;
    let estimated = false;
    const breakdown = [];

    for (const d of draws) {
      const qty = Number(d.quantity) || 0;
      const { rate, source } = partId ? ctx.rateFor(partId, d.batchCode) : { rate: null, source: "none" };
      if (rate === null) {
        unpricedQty += qty;
        breakdown.push({ batchCode: d.batchCode ?? null, quantity: qty, rate: null, amount: null, source });
        continue;
      }
      if (source === "master") estimated = true;
      const amt = qty * rate;
      amount += amt;
      breakdown.push({ batchCode: d.batchCode ?? null, quantity: qty, rate: r4(rate), amount: r2(amt), source });
    }

    const pricedQty = issued - unpricedQty;
    line.pricing = {
      amount: r2(amount),
      // Average rate over the priced quantity — what one unit of this line cost.
      rate: pricedQty > 0 ? r4(amount / pricedQty) : null,
      unpricedQty: r4(unpricedQty),
      estimated,
      breakdown,
    };
    total += amount;
    if (unpricedQty > 1e-9) unpricedLines += 1;
    if (estimated) estimatedLines += 1;
  }

  return { total: r2(total), unpricedLines, estimatedLines };
}

/**
 * Adds `pricing` to every line and to every issue in `list` (plain objects):
 *
 *   issue.pricing = {
 *     total,          // value of the material issued on THIS entry
 *     perKit,         // chainTotal / number of kits (newest version) — all versions combined
 *     chainTotal,     // value across the whole edit chain (Kit 13, 13-A, 13-B …)
 *     unpricedLines,  // lines with some quantity that had no rate at all
 *     estimatedLines, // lines that used the part master's rate for some quantity
 *   }
 *
 * `chainTotal` adds up every ISSUED entry of the chain, because each entry only
 * records what it deducted itself (a partial edit lists only the parts it
 * issued), so the sum of the chain is what the kit has actually consumed.
 */
export async function attachKitPricing(list) {
  const issues = (Array.isArray(list) ? list : [list]).filter(Boolean);
  if (!issues.length) return list;

  const rootOf = (d) => idOf(d.rootIssue) || idOf(d._id);
  const roots = [...new Set(issues.map(rootOf))];

  const chainDocs = await KitIssue.find({
    status: "issued",
    $or: [{ _id: { $in: roots } }, { rootIssue: { $in: roots } }],
  })
    .select("rootIssue editedFrom quantity lines.part lines.qtyIssued lines.batchBreakdown")
    .lean();

  const partIds = [];
  for (const d of [...issues, ...chainDocs]) {
    for (const l of d.lines || []) partIds.push(idOf(l.part));
  }
  const ctx = await buildRateContext(partIds);

  const chainTotals = new Map();
  for (const d of chainDocs) {
    const t = priceLines(d.lines, ctx).total;
    chainTotals.set(rootOf(d), r2((chainTotals.get(rootOf(d)) || 0) + t));
  }

  // Kits the chain covers = quantity on its newest (non-superseded) entry,
  // since an edit can change the number of kits.
  const supersededInChain = new Set(chainDocs.map((d) => idOf(d.editedFrom)).filter(Boolean));
  const chainQty = new Map();
  for (const d of chainDocs) {
    if (!supersededInChain.has(idOf(d._id))) chainQty.set(rootOf(d), Number(d.quantity) || 0);
  }

  for (const iss of issues) {
    const t = priceLines(iss.lines, ctx);
    const qty = Number(iss.quantity) || 0;
    const chainTotal = chainTotals.has(rootOf(iss)) ? chainTotals.get(rootOf(iss)) : t.total;
    const kits = chainQty.get(rootOf(iss)) || qty;
    iss.pricing = {
      total: t.total,
      // Value of ONE kit, from every version of the kit combined.
      perKit: kits > 0 ? r2(chainTotal / kits) : null,
      chainTotal,
      unpricedLines: t.unpricedLines,
      estimatedLines: t.estimatedLines,
    };
  }
  return list;
}