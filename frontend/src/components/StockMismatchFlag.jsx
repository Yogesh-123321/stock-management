import { fmtQty } from "@/lib/utils";

/*
  Small amber flag shown next to a part when its stock balance does not match
  its history (Seeded + Inward - Outward). The backend sets part.stockMismatch
  (see attachStockMismatch in partController.js). Renders nothing otherwise.

    <StockMismatchFlag part={part} />
*/
export default function StockMismatchFlag({ part, className = "" }) {
  if (!part?.stockMismatch) return null;
  const diff = Number(part.stockMismatchDiff) || 0;
  const gap = diff
    ? `${fmtQty(Math.abs(diff))} ${diff > 0 ? "extra" : "short"} vs history. `
    : "";
  const label = `Stock does not match history. ${gap}${part.stockMismatchRemark || ""}`.trim();
  return (
    <span
      className={`inline-flex h-4 w-4 shrink-0 cursor-help items-center justify-center rounded border border-amber-300 bg-amber-100 text-[10px] leading-none text-amber-800 ${className}`}
      title={label}
      role="img"
      aria-label={label}
    >
      ⚑
    </span>
  );
}