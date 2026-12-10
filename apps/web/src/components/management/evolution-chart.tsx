import { Card, cn } from "@salesforce/ui";
import { amountCell, axisStep, monthShortTitle, monthTitle, thousands, type ManagementSellerDetail } from "../../lib/management";

type Evolution = ManagementSellerDetail["evolution"];
type Series = "current" | "previous" | "goal";

const LEFT = 44;
const RIGHT = 900;
const TOP = 22;
const BOTTOM = 230;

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

function Key({ className, label }: { className: string; label: string | number }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span aria-hidden="true" className={cn("inline-block h-0 w-3.5", className)} />
      {label}
    </span>
  );
}

/** Sales per month of one representative: selected year (with area), previous year and the goal, in thousands of reais. */
export function EvolutionChart({ evolution, name }: { evolution: Evolution; name: string }) {
  const { months, year, previousYear } = evolution;
  const max = Math.max(0, ...months.flatMap((m) => [m.current, m.previous, m.goal].map((value) => Number(value ?? 0))));
  const step = axisStep(max);
  const top = step * 4;
  const y = (value: string): number => Math.round((BOTTOM - (Math.min(top, Math.max(0, Number(value))) / top) * (BOTTOM - TOP)) * 10) / 10;
  // Without a single month of the previous year there is no comparison: no legend, line or column for it.
  const compared = months.some((entry) => entry.previous !== null);
  const current = runs(months, "current", y);
  const points = current.flat();
  const last = points[points.length - 1];
  const label = `Vendas por mês de ${name} em ${year}, comparadas ${compared ? `com ${previousYear} e ` : ""}com o objetivo, em reais`;

  return (
    <Card aria-label="Evolução" className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Evolução</h2>
        <div className="flex flex-wrap items-center gap-4 text-sm text-fg-muted">
          <Key className="border-t-2 border-accent" label={year} />
          {compared ? <Key className="border-t-[1.5px] border-dashed border-line-strong" label={previousYear} /> : null}
          <Key className="border-t border-dashed border-[var(--sf-red)]" label="Objetivo" />
          <span className="text-fg-faint">R$ mil</span>
        </div>
      </div>
      {/* Narrow screens scroll the drawing instead of shrinking its text. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable scroll region (WCAG 2.1.1) */}
      <div className="overflow-x-auto" role="region" aria-label="Gráfico de evolução" tabIndex={0}>
        <svg viewBox="0 0 920 262" role="img" aria-label={label} className="block h-auto w-full min-w-[560px] overflow-visible">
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
          {runs(months, "goal", y).map((run) => (
            <path key={run[0]!.month} data-series="goal" d={line(run)} fill="none" className="stroke-[var(--sf-red)]" strokeWidth={1} strokeDasharray="2 4" />
          ))}
          {runs(months, "previous", y).map((run) => (
            <path key={run[0]!.month} data-series="previous" d={line(run)} fill="none" className="stroke-line-strong" strokeWidth={1.5} strokeDasharray="4 4" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {current.map((run) => (
            <g key={run[0]!.month}>
              <path d={area(run)} className="fill-accent" opacity={0.07} />
              <path data-series="current" d={line(run)} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          ))}
          {last ? (
            <>
              <circle cx={last.x} cy={last.y} r={5} className="fill-accent stroke-surface" strokeWidth={2} />
              <text x={last.x} y={last.y - 14} textAnchor="middle" className="fill-fg text-[12px] font-semibold">
                {thousands(last.value)}
              </text>
            </>
          ) : null}
          <g fill="transparent">
            {points.map((point) => (
              <circle key={point.month} cx={point.x} cy={point.y} r={12}>
                <title>{`${monthTitle(point.month)}: R$ ${thousands(point.value)} mil`}</title>
              </circle>
            ))}
          </g>
        </svg>
      </div>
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
