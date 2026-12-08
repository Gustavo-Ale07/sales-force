import { cn } from "@salesforce/ui";
import { ArrowDown, ArrowUp, CircleCheck } from "lucide-react";
import { sellerLabel } from "../../routes/metas";
import { barWidth, NONE, percent, type ManagementSellerRow } from "../../lib/management";

/** Makes the surrounding card (a positioned box) one button without changing how it looks. */
export function CardHit({ label, value, onOpen }: { label: string; value: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`Detalhar ${label}: ${value}`}
      onClick={onOpen}
      className="absolute inset-0 z-[1] cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
    />
  );
}

export function GoalReached({ size = 16 }: { size?: number }) {
  return <CircleCheck size={size} strokeWidth={2} role="img" aria-label="Objetivo batido" className="shrink-0 text-ok" />;
}

/** Variation: arrow (carries the colour) and the number without sign; the direction is also spoken. `inverted`: a rise is bad. */
export function Delta({ value, text, inverted = false }: { value: number; text: string; inverted?: boolean }) {
  const Icon = value > 0 ? ArrowUp : value < 0 ? ArrowDown : null;
  return (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap font-semibold text-fg tabular-nums">
      {Icon ? (
        <>
          <Icon size={13} strokeWidth={2.5} aria-hidden="true" className={value > 0 !== inverted ? "text-ok" : "text-danger"} />
          <span className="sr-only">{value > 0 ? "alta de" : "queda de"}</span>
        </>
      ) : null}
      {text}
    </span>
  );
}

/** Signed percent from the server ("-3.3"); "—" when there is nothing to compare with. */
export function PercentDelta({ value }: { value: string | null }) {
  if (value === null) return <span className="text-fg-muted">{NONE}</span>;
  return <Delta value={Number(value)} text={percent(value.replace(/^-/, ""))} />;
}

/** One whole split in parts: invoiced, open orders and what is left of the goal. */
export function SplitBar({ invoiced, open, label, className }: { invoiced: string | null; open: string | null; label: string; className?: string }) {
  const first = barWidth(invoiced);
  const second = Math.min(barWidth(open), 100 - first);
  return (
    <div role="img" aria-label={label} className={cn("flex h-2 min-w-0 gap-0.5 overflow-hidden rounded-full", className)}>
      {first > 0 ? <span className="h-full shrink-0 bg-accent" style={{ width: `${first}%` }} /> : null}
      {second > 0 ? <span className="h-full shrink-0 bg-data-2" style={{ width: `${second}%` }} /> : null}
      {first + second < 100 ? <span className="h-full flex-1 bg-data-track" /> : null}
    </div>
  );
}

/** One-colour ranking bar, relative to the largest value of the list. */
export function RankBar({ width, className }: { width: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-2.5 min-w-0", className)}>
      <span className="block h-full min-w-0.5 rounded-r-[4px] bg-accent" style={{ width: `${width}%` }} />
    </span>
  );
}

export const sellerName = (row: { name: string; sellerCode: number }): string => sellerLabel(row.name, row.sellerCode);

/** "Região · Supervisor", leaving out what the ERP does not have. */
export function sellerPlace(row: Pick<ManagementSellerRow, "region" | "supervisor">): string {
  return [row.region, row.supervisor ? sellerLabel(row.supervisor.name, row.supervisor.code) : null].filter(Boolean).join(" · ");
}
