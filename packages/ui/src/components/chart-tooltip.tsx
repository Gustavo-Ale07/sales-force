import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "../lib/cn";

/** One "label  value" line of the chart tooltip. Short labels only ("Vendas", "Objetivo", "Diferença", "Posição"). */
export interface TipRow {
  label: string;
  value: string;
  /** Colours the value (green above, red below); neutral or missing keeps the text colour. */
  tone?: "positive" | "negative" | "neutral";
  /** Arrow before the value: it also carries the direction when colour is not seen. */
  trend?: "up" | "down" | "flat";
  /** A colour key before the label (series of a chart with several lines). */
  swatch?: string;
}

export interface TipContent {
  title: string;
  rows: readonly TipRow[];
}

/** Viewport coordinates (pixels) the tooltip is placed next to. */
export interface TipAnchor {
  x: number;
  y: number;
}

const GAP = 14;
const MARGIN = 8;

export interface TipPlacement {
  left: number;
  top: number;
  side: "right" | "left";
}

/** Next to the anchor, on the right; on the left when the right does not fit; always inside the viewport. */
export function placeTip(anchor: TipAnchor, size: { width: number; height: number }, viewport: { width: number; height: number }): TipPlacement {
  const fitsRight = anchor.x + GAP + size.width + MARGIN <= viewport.width;
  const side = fitsRight ? "right" : "left";
  const rawLeft = fitsRight ? anchor.x + GAP : anchor.x - GAP - size.width;
  const left = Math.max(MARGIN, Math.min(rawLeft, viewport.width - size.width - MARGIN));
  const rawTop = anchor.y - size.height / 2;
  const top = Math.max(MARGIN, Math.min(rawTop, viewport.height - size.height - MARGIN));
  return { left, top, side };
}

const toneClass = { positive: "text-ok", negative: "text-danger", neutral: "text-fg" } as const;
const trendIcon = { up: ArrowUp, down: ArrowDown, flat: Minus } as const;

/** The white box: theme tokens, light shadow, subtle border, right-aligned tabular figures. Same on every chart. */
export function ChartTipCard({ title, rows, className }: TipContent & { className?: string }) {
  return (
    <div className={cn("min-w-[9rem] rounded-md border border-line bg-surface px-3 py-2 text-xs text-fg shadow-card", className)}>
      <div className="mb-1 font-semibold">{title}</div>
      <dl className="m-0 grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
        {rows.map((row) => {
          const Icon = row.trend ? trendIcon[row.trend] : null;
          return (
            <div key={row.label} className="contents">
              <dt className="inline-flex items-center gap-1.5 whitespace-nowrap text-fg-muted">
                {row.swatch ? <span aria-hidden="true" className={cn("inline-block size-2 rounded-full", row.swatch)} /> : null}
                {row.label}
              </dt>{" "}
              <dd className={cn("m-0 inline-flex items-center justify-end gap-0.5 whitespace-nowrap text-right font-semibold tabular-nums", toneClass[row.tone ?? "neutral"])}>
                {Icon ? <Icon size={12} strokeWidth={2.5} aria-hidden="true" /> : null}
                {row.value}
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

/**
 * The tooltip of every chart: a white card drawn in a portal (so no card with `overflow-hidden` clips it), placed next to the
 * anchor, flipped to the other side near the edge of the window, never capturing the mouse.
 */
export function ChartTooltip({ anchor, content }: { anchor: TipAnchor; content: TipContent }) {
  const ref = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<TipPlacement>({ left: anchor.x + GAP, top: anchor.y, side: "right" });
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    setPlacement(placeTip(anchor, { width: box?.width ?? 0, height: box?.height ?? 0 }, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchor, content]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      data-side={placement.side}
      className="pointer-events-none fixed z-[100]"
      style={{ left: placement.left, top: placement.top }}
    >
      <ChartTipCard {...content} />
    </div>,
    document.body,
  );
}

/** "12.3" -> "+12,3%"; "-3.3" -> "−3,3%"; "0.0" -> "0,0%". Text only: the arithmetic comes from the domain. */
export function formatSignedPercent(percent: string): string {
  const negative = percent.startsWith("-");
  const digits = (negative ? percent.slice(1) : percent).replace(".", ",");
  const zero = /^0(,0+)?$/.test(digits);
  return `${zero ? "" : negative ? "−" : "+"}${digits}%`;
}
