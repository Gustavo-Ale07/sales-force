import type { ApiSchema } from "@salesforce/contracts/client";
import { BarTip, Card, cn, useRoving, type TipContent } from "@salesforce/ui";
import { monthName, monthShortTitle, monthTitle } from "../../lib/management";
import { count, Legend, Metric } from "./portfolio-pieces";

type Movement = ApiSchema<"ManagementCustomers">["movement"];

/** Pixel layout: two steps above the zero line, at most 1.6 below it, on one scale. */
const UP = 130;
const DOWN = 100;
const STEP = 51;

/** Smallest "round" step (1, 2, 3, 4, 5, 6, 8 x 10^n) that is at least `raw`. */
function niceStep(raw: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, raw)));
  return ([1, 2, 3, 4, 5, 6, 8, 10].find((step) => step * magnitude >= raw) ?? 10) * magnitude;
}

const monthOf = (key: string): number => Number(key.slice(5, 7));

/** Diverging columns of the last twelve months: who came in above the line, who stopped below it. */
export function MovementChart({ movement, onOpen }: { movement: Movement; onOpen?: (card: "newCustomers" | "reactivated" | "stopped") => void }) {
  const item = useRoving(movement.length);
  const last = movement.at(-1);
  if (!last) return null;
  const entered = last.newCustomers + last.reactivated;
  const result = entered - last.stopped;
  const step = niceStep(Math.max(...movement.map((m) => Math.max((m.newCustomers + m.reactivated) / 2, m.stopped / 1.6)), 1));
  const height = (value: number) => (value / step) * STEP;
  const grid = [2, 1, -1].map((n) => ({ top: UP - n * STEP, label: Math.abs(n) * step }));
  return (
    <Card aria-label="Movimento" className="flex min-w-0 flex-col justify-between gap-3.5 p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Movimento</h2>
        <Legend
          items={[
            { label: "Novos", colour: "bg-accent" },
            { label: "Reativados", colour: "bg-data-2" },
            { label: "Pararam", colour: "bg-danger" },
          ]}
        />
      </div>
      <div className="flex flex-wrap gap-x-10 gap-y-3">
        <Metric label={`Entraram em ${monthName(last.month)}`} value={count(entered)} />
        <Metric label="Pararam" value={count(last.stopped)} />
        <Metric label="Resultado" value={`${result > 0 ? "+" : ""}${count(result)}`} />
      </div>
      <div role="img" aria-label="Movimento da carteira nos últimos 12 meses" className="relative flex items-stretch pl-8">
        {[...grid, { top: UP, label: 0 }].map((line) => (
          <span key={line.top} aria-hidden="true">
            {line.label > 0 ? <span className="absolute left-8 right-0 h-px bg-line" style={{ top: line.top }} /> : null}
            <span className="absolute left-0 w-6 text-right text-[11px] leading-3 text-fg-faint tabular-nums" style={{ top: line.top - 6 }}>
              {count(line.label)}
            </span>
          </span>
        ))}
        {movement.map((month, index) => {
          const name = monthTitle(monthOf(month.month));
          const labelled = index === movement.length - 1;
          const result = month.newCustomers + month.reactivated - month.stopped;
          const tip: TipContent = {
            title: name,
            rows: [
              { label: "Novos", value: count(month.newCustomers), swatch: "bg-accent" },
              { label: "Reativados", value: count(month.reactivated), swatch: "bg-data-2" },
              { label: "Pararam", value: count(month.stopped), swatch: "bg-danger" },
              { label: "Resultado", value: `${result > 0 ? "+" : ""}${count(result)}`, tone: result > 0 ? "positive" : result < 0 ? "negative" : "neutral" },
            ],
          };
          // The panel opens the page's own month, which is the last column; older months have no equivalent detail.
          const segment = (card: "newCustomers" | "reactivated" | "stopped", value: number, label: string, className: string, style: { height: number }) =>
            labelled && onOpen && value > 0 ? (
              <button type="button" aria-haspopup="dialog" aria-label={`Detalhar ${label} no gráfico, ${monthName(month.month)}: ${count(value)}`} onClick={() => onOpen(card)} className={cn(className, "cursor-pointer p-0")} style={style} />
            ) : (
              <span className={className} style={style} />
            );
          return (
            <BarTip
              key={month.month}
              roving={item(index)}
              label={`${name}: ${count(month.newCustomers)} novos, ${count(month.reactivated)} reativados, ${count(month.stopped)} pararam`}
              content={tip}
              className="relative flex min-w-0 flex-1 flex-col items-center rounded data-[active=true]:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <div className="flex w-full flex-col items-center justify-end gap-0.5 border-b border-line-strong" style={{ height: UP }}>
                {labelled ? <span className="text-[11px] font-semibold leading-[14px] tabular-nums">{count(month.newCustomers + month.reactivated)}</span> : null}
                {segment("reactivated", month.reactivated, "Reativados", "block w-3/5 max-w-5 shrink-0 rounded-t-[4px] bg-data-2", { height: height(month.reactivated) })}
                {segment("newCustomers", month.newCustomers, "Novos", "block w-3/5 max-w-5 shrink-0 bg-accent", { height: height(month.newCustomers) })}
              </div>
              <div className="flex w-full flex-col items-center" style={{ height: DOWN }}>
                {segment("stopped", month.stopped, "Pararam", "block w-3/5 max-w-5 shrink-0 rounded-b-[4px] bg-danger", { height: height(month.stopped) })}
                {labelled ? <span className="mt-0.5 text-[11px] font-semibold leading-[14px] tabular-nums">{count(month.stopped)}</span> : null}
              </div>
              <span className="mt-1.5 text-[11px] leading-[14px] text-fg-faint">{monthShortTitle(monthOf(month.month))}</span>
            </BarTip>
          );
        })}
      </div>
      <table className="sr-only">
        <caption>Movimento da carteira por mês</caption>
        <thead>
          <tr>
            <th scope="col">Mês</th>
            <th scope="col">Novos</th>
            <th scope="col">Reativados</th>
            <th scope="col">Pararam</th>
          </tr>
        </thead>
        <tbody>
          {movement.map((month) => (
            <tr key={month.month}>
              <th scope="row">{`${monthTitle(monthOf(month.month))} de ${month.month.slice(0, 4)}`}</th>
              <td>{month.newCustomers}</td>
              <td>{month.reactivated}</td>
              <td>{month.stopped}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
