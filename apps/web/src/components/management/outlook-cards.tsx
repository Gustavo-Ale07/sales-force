import type { ApiSchema } from "@salesforce/contracts/client";
import { BarTip, Card, cn, EmptyState, LoadingPanel, useRoving, type TipRow } from "@salesforce/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { axisStep, money, monthName, monthShortTitle, NONE, percent, previousMonthName, shortMoney, thousands, type ManagementMonthParams } from "../../lib/management";
import { NoData } from "./no-data";
import { RankBar } from "./pieces";

type Outlook = ApiSchema<"ManagementOutlook">;
type Forecast = NonNullable<Outlook["forecast"]>;

const DRAWING_WIDTH = 920;
const HEIGHT = 222;
const LEFT = 44;
const DRAWING_RIGHT = 900;
const TOP = 12;
const BOTTOM = 192;

/** Accumulated invoicing by worked day: this month solid, the previous one muted. */
export function ForecastChart({ curve, month, fit = false }: { curve: Forecast["curve"]; month: string; fit?: boolean }) {
  const item = useRoving(curve.length);
  // `fit` draws at the width it has (owner view: no sideways scroll on a phone), so the text keeps its size.
  const box = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  useEffect(() => {
    const element = box.current;
    if (!fit || !element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setMeasured(Math.round(entry?.contentRect.width ?? 0)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);
  const WIDTH = fit && measured > 0 ? measured : DRAWING_WIDTH;
  const RIGHT = WIDTH - (DRAWING_WIDTH - DRAWING_RIGHT);
  const labelEvery = Math.max(1, Math.ceil((curve.length * 22) / (RIGHT - LEFT)));
  const max = Math.max(0, ...curve.flatMap((point) => [Number(point.current ?? 0), Number(point.previous ?? 0)]));
  const step = axisStep(max);
  const columns = Math.max(1, curve.length - 1);
  const x = (index: number): number => LEFT + (index * (RIGHT - LEFT)) / columns;
  const y = (value: string): number => BOTTOM - (Math.min(step * 4, Math.max(0, Number(value))) / (step * 4)) * (BOTTOM - TOP);
  const path = (series: "current" | "previous"): string =>
    curve
      .flatMap((point, index) => (point[series] === null ? [] : [`${x(index)},${y(point[series])}`]))
      .map((at, index) => `${index === 0 ? "M" : "L"}${at}`)
      .join(" ");
  const names = { current: monthName(month), previous: previousMonthName(month) };
  const label = `Faturado acumulado por dia trabalhado, ${names.current} comparado com ${names.previous}`;
  const rowsOf = (point: Forecast["curve"][number]): TipRow[] => [
    ...(point.current === null ? [] : [{ label: names.current, value: money(point.current) }]),
    ...(point.previous === null ? [] : [{ label: names.previous, value: money(point.previous) }]),
  ];
  const width = (RIGHT - LEFT) / columns;
  const pct = (value: number): string => `${(value / WIDTH) * 100}%`;
  return (
    <>
      <div className="flex flex-wrap items-center gap-4 text-sm text-fg-muted">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-0 w-3.5 border-t-2 border-accent" />
          {names.current}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-0 w-3.5 border-t-[1.5px] border-dashed border-line-strong" />
          {names.previous}
        </span>
        <span className="flex-1" />
        <span className="text-fg-faint">R$ K por dia trabalhado</span>
      </div>
      {/* Narrow screens scroll the drawing instead of shrinking its text. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable scroll region (WCAG 2.1.1) */}
      <div ref={box} className={fit ? "min-w-0" : "overflow-x-auto"} role="region" aria-label="Gráfico da previsão" tabIndex={0}>
        <div className={fit ? "relative" : "relative min-w-[560px]"}>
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
              {curve.map((point, index) =>
                index % labelEvery === 0 ? (
                  <text key={point.workDay} x={x(index)} y={212} textAnchor="middle">
                    {point.workDay}
                  </text>
                ) : null,
              )}
            </g>
            <path data-series="previous" d={path("previous")} fill="none" className="stroke-line-strong" strokeWidth={1.5} strokeDasharray="4 4" strokeLinejoin="round" />
            <path data-series="current" d={path("current")} fill="none" className="stroke-accent" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          {curve.map((point, index) => {
            const rows = rowsOf(point);
            const title = `${point.workDay}º dia trabalhado`;
            return (
              <div
                key={point.workDay}
                className="absolute inset-y-0"
                style={{ left: pct(Math.max(0, x(index) - width / 2)), width: pct(Math.min(width, WIDTH - x(index) + width / 2)) }}
              >
                <BarTip
                  roving={item(index)}
                  label={`${title}: ${rows.map((row) => `${row.label} ${row.value}`).join("; ")}`}
                  content={{ title, rows }}
                  className="block size-full data-[active=true]:bg-accent/10 focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <span className="block size-full" />
                </BarTip>
              </div>
            );
          })}
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <thead>
            <tr>
              <th scope="col">Dia trabalhado</th>
              <th scope="col">{names.current}</th>
              <th scope="col">{names.previous}</th>
            </tr>
          </thead>
          <tbody>
            {curve.map((point) => (
              <tr key={point.workDay}>
                <th scope="row">{point.workDay}</th>
                <td>{point.current === null ? NONE : money(point.current)}</td>
                <td>{point.previous === null ? NONE : money(point.previous)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function ForecastCard({ forecast, month }: { forecast: Forecast; month: string }) {
  return (
    <Card aria-label="Deve fechar em" className="flex min-w-0 flex-[2_1_520px] flex-col gap-4 p-6">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div className="flex flex-auto flex-col gap-0.5">
          <h2 className="m-0 text-sm font-medium text-fg-muted">Deve fechar em</h2>
          <span className="whitespace-nowrap text-[26px] font-semibold leading-[34px] tracking-[-0.02em] tabular-nums">{shortMoney(forecast.expected)}</span>
          {forecast.low === null || forecast.high === null ? null : (
            <span className="text-sm text-fg-faint tabular-nums">{`entre ${shortMoney(forecast.low)} e ${shortMoney(forecast.high)}`}</span>
          )}
        </div>
        {forecast.goalPercent === null ? null : (
          <div className="flex flex-col items-end">
            <span className="text-[32px] font-semibold leading-10 tracking-tight tabular-nums">{percent(forecast.goalPercent)}</span>
            <span className="text-sm text-fg-faint">do objetivo</span>
          </div>
        )}
      </div>
      <ForecastChart curve={forecast.curve} month={month} />
    </Card>
  );
}

const days = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const daysText = (value: number): string => `${days.format(value)} ${value === 1 ? "dia" : "dias"}`;

function LeadTimesCard({ leadTimes }: { leadTimes: Outlook["leadTimes"] }) {
  const max = Math.max(0, ...leadTimes.map((entry) => entry.medianDays));
  return (
    <Card aria-label="Do pedido à nota" className="flex min-w-0 flex-[1_1_320px] flex-col gap-2.5 p-6">
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Do pedido à nota</h2>
        <span className="text-sm text-fg-faint">mediana</span>
      </div>
      {leadTimes.length === 0 ? (
        <EmptyState compact title="Nenhuma nota" />
      ) : (
        <ul className="m-0 flex list-none flex-col p-0 text-sm">
          {leadTimes.map((entry) => (
            <li key={entry.month} className="grid grid-cols-[64px_minmax(40px,1fr)_64px] items-center gap-x-3 py-1">
              <span className="font-medium">{`${monthShortTitle(Number(entry.month.slice(5, 7)))}/${entry.month.slice(2, 4)}`}</span>
              <RankBar width={max > 0 ? (entry.medianDays / max) * 100 : 0} />
              <span className="whitespace-nowrap text-right font-semibold tabular-nums">{daysText(entry.medianDays)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** "Deve fechar em" (month in progress only) and days from order to invoice. */
export function OutlookCards({ params, month }: { params: ManagementMonthParams; month: string }) {
  const api = useApi();
  const query = useQuery({
    queryKey: ["management", "outlook", params] as const,
    queryFn: () => callApi(() => api.GET("/management/outlook", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
  if (query.isPending) return <LoadingPanel title="Carregando previsão…" lines={4} />;
  if (query.isError) return <NoData title="Previsão e prazo" onRetry={() => void query.refetch()} retrying={query.isRefetching} />;
  return (
    <div aria-busy={query.isPlaceholderData} className={cn("flex flex-wrap gap-4", query.isPlaceholderData && "opacity-70")}>
      {query.data.forecast ? <ForecastCard forecast={query.data.forecast} month={month} /> : null}
      <LeadTimesCard leadTimes={query.data.leadTimes} />
    </div>
  );
}
