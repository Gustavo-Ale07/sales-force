import { goalAttainmentPercent } from "@salesforce/domain";
import { BarTip, cn, useTipActive, type TipContent } from "@salesforce/ui";
import { ArrowDown, ArrowUp, CircleCheck } from "lucide-react";
import { sellerLabel } from "../../routes/metas";
import { barWidth, money, NONE, percent, type ManagementSellerRow } from "../../lib/management";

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
export interface SplitParts {
  /** The goal the three parts are measured against; without a positive goal no percent is shown. */
  goal: string | null;
  invoiced: string | null;
  openOrders: string | null;
  missing: string | null;
  /** The cards that already open the same numbers: a part without one is not clickable. */
  onOpenInvoiced?: () => void;
  onOpenOrders?: () => void;
}

/**
 * One whole split in parts: invoiced, open orders and what is left of the goal. With `parts` each segment is interactive: hover or
 * focus shows the shared tooltip (value in R$ and share of the goal), the segment is highlighted, and the clickable ones open the
 * same detail as the card.
 */
export function SplitBar({ invoiced, open, label, className, parts }: { invoiced: string | null; open: string | null; label: string; className?: string; parts?: SplitParts }) {
  const first = barWidth(invoiced);
  const second = Math.min(barWidth(open), 100 - first);
  const segment = (name: string, colour: string, value: string | null, onOpen?: () => void) => {
    const plain = cn("block h-full w-full", colour);
    if (!parts || value === null) return <span className={plain} />;
    const shown = money(value);
    const attained = goalAttainmentPercent(value, parts.goal);
    const content: TipContent = { title: name, rows: [{ label: "Valor", value: shown }, ...(attained === null ? [] : [{ label: "Do objetivo", value: percent(attained) }])] };
    return (
      <BarTip
        as="span"
        content={content}
        focusable={!onOpen}
        label={`${name}: ${shown}${attained === null ? "" : `, ${percent(attained)} do objetivo`}`}
        // Above the card's own hit area, which covers the whole card.
        className="relative z-[2] block h-full w-full data-[active=true]:brightness-75"
      >
        {onOpen ? (
          <button type="button" aria-haspopup="dialog" aria-label={`Detalhar ${name}: ${shown}`} onClick={onOpen} className={cn(plain, "cursor-pointer p-0")} />
        ) : (
          <span className={plain} />
        )}
      </BarTip>
    );
  };
  const sized = (width: number) => ({ width: `${width}%` });
  return (
    <div role="group" aria-label={label} className={cn("flex h-2 min-w-0 gap-0.5 overflow-hidden rounded-full", className)}>
      {first > 0 ? <div className="h-full shrink-0" style={sized(first)}>{segment("Faturado", "bg-accent", parts?.invoiced ?? null, parts?.onOpenInvoiced)}</div> : null}
      {second > 0 ? <div className="h-full shrink-0" style={sized(second)}>{segment("Pedidos na empresa", "bg-data-2", parts?.openOrders ?? null, parts?.onOpenOrders)}</div> : null}
      {first + second < 100 ? <div className="h-full flex-1">{segment("Falta", "bg-data-track", parts?.missing ?? null)}</div> : null}
    </div>
  );
}

/** One-colour ranking bar, relative to the largest value of the list. Inside a `BarTip` it is highlighted while the tooltip shows. */
export function RankBar({ width, className }: { width: number; className?: string }) {
  const active = useTipActive();
  return (
    <span aria-hidden="true" className={cn("block h-2.5 min-w-0", className)}>
      <span data-active={active} className={cn("block h-full min-w-0.5 rounded-r-[4px] bg-accent", active && "ring-2 ring-accent/40")} style={{ width: `${width}%` }} />
    </span>
  );
}

export const sellerName = (row: { name: string; sellerCode: number }): string => sellerLabel(row.name, row.sellerCode);

/** "Região · Supervisor", leaving out what the ERP does not have. */
export function sellerPlace(row: Pick<ManagementSellerRow, "region" | "supervisor">): string {
  return [row.region, row.supervisor ? sellerLabel(row.supervisor.name, row.supervisor.code) : null].filter(Boolean).join(" · ");
}
