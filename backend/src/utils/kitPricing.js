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

// ---- per-part running totals (used for "cost of what earlier entries issued") ----
const emptyTotals = () => ({ qty: 0, amount: 0, unpricedQty: 0, estimated: false });

function addTotals(map, code, v) {
  const a = map.get(code) || emptyTotals();
  a.qty += v.qty;
  a.amount += v.amount;
  a.unpricedQty += v.unpricedQty;
  a.estimated = a.estimated || v.estimated;
  map.set(code, a);
}

// Rounded, display-ready form: average rate over the PRICED quantity only.
function finishTotals(t) {
  const priced = t.qty - t.unpricedQty;
  return {
    qty: r4(t.qty),
    amount: r2(t.amount),
    rate: priced > 1e-9 ? r4(t.amount / priced) : null,
    unpricedQty: r4(t.unpricedQty),
    estimated: !!t.estimated,
  };
}

// part code -> totals, for lines that priceLines() has already priced.
function partTotals(lines) {
  const m = new Map();
  for (const l of lines || []) {
    if (!l.pricing || !l.ttUniquePartNumber) continue;
    addTotals(m, l.ttUniquePartNumber, {
      qty: Number(l.qtyIssued) || 0,
      amount: l.pricing.amount,
      unpricedQty: l.pricing.unpricedQty,
      estimated: l.pricing.estimated,
    });
  }
  return m;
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
 *     previousTotal,  // value of the material issued on EARLIER entries of this chain (Kit 10 when viewing 10-A)
 *     cumulativeTotal,// previousTotal + total — everything issued up to and including this entry
 *   }
 *
 * and, on every line, next to this entry's own `amount` / `rate`:
 *
 *   line.pricing.previous   = { qty, amount, rate, unpricedQty, estimated }  // same part, earlier entries
 *   line.pricing.cumulative = { qty, amount, rate, unpricedQty, estimated }  // earlier entries + this one
 *
 * so an item issued on Kit 10 keeps its cost visible on Kit 10-A, 10-B …
 * ("earlier" = same edit chain, created before this entry — the same rule
 * the "Prev. issued" column uses).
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
    .select("rootIssue editedFrom quantity createdAt lines.part lines.ttUniquePartNumber lines.qtyIssued lines.batchBreakdown")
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
    d._total = t;
    d._at = d.createdAt ? new Date(d.createdAt).getTime() : 0;
    d._byPart = partTotals(d.lines);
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

    // Everything issued (and its cost) on EARLIER entries of this chain.
    const at = iss.createdAt ? new Date(iss.createdAt).getTime() : 0;
    const prevByPart = new Map();
    let previousTotal = 0;
    for (const d of chainDocs) {
      if (rootOf(d) !== rootOf(iss) || idOf(d._id) === idOf(iss._id) || d._at >= at) continue;
      previousTotal += d._total;
      for (const [code, v] of d._byPart) addTotals(prevByPart, code, v);
    }
    for (const line of iss.lines || []) {
      if (!line.pricing) continue;
      const prev = prevByPart.get(line.ttUniquePartNumber) || emptyTotals();
      const own = {
        qty: Number(line.qtyIssued) || 0,
        amount: line.pricing.amount,
        unpricedQty: line.pricing.unpricedQty,
        estimated: line.pricing.estimated,
      };
      line.pricing.previous = finishTotals(prev);
      line.pricing.cumulative = finishTotals({
        qty: prev.qty + own.qty,
        amount: prev.amount + own.amount,
        unpricedQty: prev.unpricedQty + own.unpricedQty,
        estimated: prev.estimated || own.estimated,
      });
    }

    const chainTotal = chainTotals.has(rootOf(iss)) ? chainTotals.get(rootOf(iss)) : t.total;
    const kits = chainQty.get(rootOf(iss)) || qty;
    iss.pricing = {
      total: t.total,
      // Value of ONE kit, from every version of the kit combined.
      perKit: kits > 0 ? r2(chainTotal / kits) : null,
      chainTotal,
      previousTotal: r2(previousTotal),
      cumulativeTotal: r2(previousTotal + t.total),
      unpricedLines: t.unpricedLines,
      estimatedLines: t.estimatedLines,
    };
  }
  return list;
}