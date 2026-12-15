import { Card, ChartLegendToggle, ChartTooltip, cn, useRoving, useSeriesToggle, type TipAnchor, type TipContent, type TipRow } from "@salesforce/ui";
import { useRef, useState, type KeyboardEvent } from "react";
import { amountCell, axisStep, money, monthShortTitle, monthTitle, thousands, type ManagementSellerDetail } from "../../lib/management";
import { differenceRow } from "./chart-tips";

type Evolution = ManagementSellerDetail["evolution"];
type Series = "current" | "previous" | "goal";

const WIDTH = 920;
const HEIGHT = 262;
const LEFT = 44;
const RIGHT = 900;
const TOP = 22;
const BOTTOM = 230;
const COLUMN = (RIGHT - LEFT) / 11;

const x = (index: number): number => Math.round((LEFT + (index * (RIGHT - LEFT)) / 11) * 10) / 10;

interface Point {
  x: number;
  y: number;
  month: number;
  value: string;
}

/** Consecutive months with a value; a missing month breaks the line. */
function runs(months: Evolution["months"], series: Series, y: (value: string) => number): Point[][] {
  const result: Point[][] = [];
  let run: Point[] = [];
  months.forEach((entry, index) => {
    const value = entry[series];
    if (value === null) {
      if (run.length > 0) result.push(run);
      run = [];
    } else run.push({ x: x(index), y: y(value), month: entry.month, value });
  });
  if (run.length > 0) result.push(run);
  return result;
}

const line = (run: Point[]): string =>
  // A lone month still draws a short stroke.
  run.length === 1 ? `M${run[0]!.x - 6},${run[0]!.y} L${run[0]!.x + 6},${run[0]!.y}` : `M${run.map((p) => `${p.x},${p.y}`).join(" L")}`;

const area = (run: Point[]): string => `${line(run)} L${run[run.length - 1]!.x},${BOTTOM} L${run[0]!.x},${BOTTOM} Z`;

const pct = (value: number): string => `${(value / WIDTH) * 100}%`;

/**
 * Sales per month of one representative: selected year (with area), previous year and the goal, in thousands of reais.
 *
 * Interaction: each month is a full-height column (focusable; left/right arrows move between months) that shows a guide line, the
 * highlighted point and the tooltip. The legend switches the series on and off; the axis scale is computed from every series and
 * stays the same while one is off, so switching never moves the others. `openMonth` is the one month whose composition the
 * management panel can open (the page's own month); the other months have no equivalent detail and are not clickable.
 */
export function EvolutionChart({ evolution, name, openMonth, onOpenMonth }: { evolution: Evolution; name: string; openMonth?: number; onOpenMonth?: () => void }) {
  const { months, year, previousYear } = evolution;
  const max = Math.max(0, ...months.flatMap((m) => [m.current, m.previous, m.goal].map((value) => Number(value ?? 0))));
  const step = axisStep(max);
  const top = step * 4;
  const y = (value: string): number => Math.round((BOTTOM - (Math.min(top, Math.max(0, Number(value))) / top) * (BOTTOM - TOP)) * 10) / 10;
  // Without a single month of the previous year there is no comparison: no legend, line or column for it.
  const compared = months.some((entry) => entry.previous !== null);
  const series = useSeriesToggle<Series>();
  const showCurrent = series.isOn("current");
  const showPrevious = compared && series.isOn("previous");
  const showGoal = series.isOn("goal");
  const current = runs(months, "current", y);
  const points = current.flat();
  const last = points[points.length - 1];
  const label = `Vendas por mês de ${name} em ${year}, comparadas ${compared ? `com ${previousYear} e ` : ""}com o objetivo, em reais`;

  const box = useRef<HTMLDivElement>(null);
  const item = useRoving(months.length);
  const [hover, setHover] = useState<{ index: number; anchor: TipAnchor } | null>(null);

  const rowsOf = (index: number): TipRow[] => {
    const entry = months[index]!;
    const rows: TipRow[] = [];
    if (showCurrent) rows.push({ label: "Vendas", value: money(entry.current) });
    if (showPrevious && entry.previous !== null) rows.push({ label: String(previousYear), value: money(entry.previous) });
    if (showGoal && entry.goal !== null) rows.push({ label: "Objetivo", value: money(entry.goal) });
    if (showCurrent && showGoal) {
      const difference = differenceRow(entry.current, entry.goal);
      if (difference) rows.push(difference);
    }
    return rows;
  };
  const tipOf = (index: number): TipContent => ({ title: monthTitle(months[index]!.month), rows: rowsOf(index) });
  const spoken = (index: number): string => `${tipOf(index).title}: ${rowsOf(index).map((row) => `${row.label} ${row.value}`).join("; ")}`;

  /** Next to the month's point (or the middle of the column when the month has no sales), in window coordinates. */
  const anchorOf = (index: number): TipAnchor => {
    const rect = box.current?.getBoundingClientRect();
    const value = months[index]!.current;
    const at = showCurrent && value !== null ? y(value) : (TOP + BOTTOM) / 2;
    return { x: (rect?.left ?? 0) + (x(index) / WIDTH) * (rect?.width ?? 0), y: (rect?.top ?? 0) + (at / HEIGHT) * (rect?.height ?? 0) };
  };
  const show = (index: number) => setHover({ index, anchor: anchorOf(index) });

  const activeEntry = hover === null ? undefined : months[hover.index];
  const activePoint = hover !== null && showCurrent && activeEntry?.current != null ? { x: x(hover.index), y: y(activeEntry.current) } : null;

  return (
    <Card aria-label="Evolução" className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Evolução</h2>
        <div className="flex flex-wrap items-center gap-2 text-sm text-fg-muted">
          <ChartLegendToggle pressed={showCurrent} onPressedChange={() => series.toggle("current")} swatch={<span className="inline-block h-0 w-3.5 border-t-2 border-accent" />}>
            {year}
          </ChartLegendToggle>
          {compared ? (
            <ChartLegendToggle pressed={series.isOn("previous")} onPressedChange={() => series.toggle("previous")} swatch={<span className="inline-block h-0 w-3.5 border-t-[1.5px] border-dashed border-line-strong" />}>
              {previousYear}
            </ChartLegendToggle>
          ) : null}
          <ChartLegendToggle pressed={showGoal} onPressedChange={() => series.toggle("goal")} swatch={<span className="inline-block h-0 w-3.5 border-t border-dashed border-[var(--sf-red)]" />}>
            Objetivo
          </ChartLegendToggle>
          <span className="text-fg-faint">R$ mil</span>
        </div>
      </div>
      {/* Narrow screens scroll the drawing instead of shrinking its text. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable scroll region (WCAG 2.1.1) */}
      <div className="overflow-x-auto" role="region" aria-label="Gráfico de evolução" tabIndex={0}>
        <div ref={box} className="relative min-w-[560px]" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={label} className="block h-auto w-full overflow-visible">
            <g className="fill-fg-faint text-[11px] font-medium tabular-nums">
              {[4, 3, 2, 1, 0].map((tick) => {
                const at = BOTTOM - (tick / 4) * (BOTTOM - TOP);
                return (
                  <g key={tick}>
                    <line x1={LEFT} x2={RIGHT} y1={at} y2={at} className={tick === 0 ? "stroke-line-strong" : "stroke-surface-3"} />
                    <text x={34} y={at + 4} textAnchor="end">
                      {thousands(String(step * tick))}
                    </text>
                  </g>
                );
              })}
              {months.map((entry, index) => (
                <text key={entry.month} x={x(index)} y={252} textAnchor="middle">
                  {monthShortTitle(entry.month)}
                </text>
              ))}
            </g>
            {showGoal
              ? runs(months, "goal", y).map((run) => (
                  <path key={run[0]!.month} data-series="goal" d={line(run)} fill="none" className="stroke-[var(--sf-red)]" strokeWidth={1} strokeDasharray="2 4" />
                ))
              : null}
            {showPrevious
              ? runs(months, "previous", y).map((run) => (
                  <path key={run[0]!.month} data-series="previous" d={line(run)} fill="none" className="stroke-line-strong" strokeWidth={1.5} strokeDasharray="4 4" strokeLinejoin="round" strokeLinecap="round" />
                ))
              : null}
            {showCurrent
              ? current.map((run) => (
                  <g key={run[0]!.month}>
                    <path d={area(run)} className="fill-accent" opacity={0.07} />
                    <path data-series="current" d={line(run)} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                  </g>
                ))
              : null}
            {showCurrent && last ? (
              <>
                <circle cx={last.x} cy={last.y} r={5} className="fill-accent stroke-surface" strokeWidth={2} />
                <text x={last.x} y={last.y - 14} textAnchor="middle" className="fill-fg text-[12px] font-semibold">
                  {thousands(last.value)}
                </text>
              </>
            ) : null}
            {hover ? <line data-testid="guide" x1={x(hover.index)} x2={x(hover.index)} y1={TOP} y2={BOTTOM} className="stroke-line-strong" strokeWidth={1} /> : null}
            {activePoint ? (
              <g data-testid="active-point" className="pointer-events-none">
                <circle cx={activePoint.x} cy={activePoint.y} r={11} className="fill-none stroke-accent" strokeWidth={1.5} opacity={0.35} />
                <circle cx={activePoint.x} cy={activePoint.y} r={7} className="fill-accent stroke-surface" strokeWidth={3} />
              </g>
            ) : null}
          </svg>
          {/* One full-height column per month: the pointer works anywhere in the column, not only on the point. */}
          {months.map((entry, index) => {
            const openable = onOpenMonth !== undefined && entry.month === openMonth;
            const roving = item(index);
            const common = {
              ...roving,
              "aria-label": `${openable ? "Detalhar " : ""}${spoken(index)}`,
              "data-month": entry.month,
              style: { left: pct(Math.max(0, x(index) - COLUMN / 2)), width: pct(Math.min(WIDTH, x(index) + COLUMN / 2) - Math.max(0, x(index) - COLUMN / 2)) },
              onMouseEnter: () => show(index),
              onMouseMove: () => (hover?.index === index ? undefined : show(index)),
              onFocus: () => {
                roving.onFocus();
                show(index);
              },
              onBlur: () => setHover(null),
              onKeyDown: (event: KeyboardEvent) => {
                if (event.key === "Escape") setHover(null);
                else roving.onKeyDown(event);
              },
            };
            const className = cn("absolute inset-y-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent", openable && "cursor-pointer");
            return openable ? (
              <button key={entry.month} type="button" className={className} {...common} onClick={onOpenMonth} />
            ) : (
              <div key={entry.month} role="img" className={className} {...common} />
            );
          })}
        </div>
      </div>
      {hover ? <ChartTooltip anchor={hover.anchor} content={tipOf(hover.index)} /> : null}
      {/* Hidden by a wrapper: a table ignores the 1px width of `sr-only` and would widen the page. */}
      <div className="sr-only">
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Mês</th>
            <th scope="col">{year}</th>
            {compared ? <th scope="col">{previousYear}</th> : null}
            <th scope="col">Objetivo</th>
          </tr>
        </thead>
        <tbody>
          {months.map((entry) => (
            <tr key={entry.month}>
              <th scope="row">{monthTitle(entry.month)}</th>
              <td>{amountCell(entry.current)}</td>
              {compared ? <td>{amountCell(entry.previous)}</td> : null}
              <td>{amountCell(entry.goal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </Card>
  );
}
