import { BarTip, Card, cn, EmptyState, LoadingPanel, useRoving } from "@salesforce/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { money, monthName, monthOptionLabel, monthShortTitle, shortMoney, type ManagementMonthParams } from "../../lib/management";
import { NoData } from "./no-data";

interface Column {
  key: string;
  /** Under the column. */
  short: string;
  /** Tooltip and hidden table. */
  name: string;
  value: string;
}

const HEIGHT = 140;

/** One-colour columns on the scale of the largest one. Geometry only: the values shown are the server's. */
function Columns({ title, columns, empty }: { title: string; columns: Column[]; empty: string }) {
  const item = useRoving(columns.length);
  const max = columns.reduce((found, column) => (Number(column.value) > Number(found) ? column.value : found), "0");
  return (
    <Card aria-label={title} className="flex min-w-0 flex-col gap-3 p-5">
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">{title}</h2>
        {Number(max) > 0 ? <span className="text-sm text-fg-faint tabular-nums">{`máx. ${shortMoney(max)}`}</span> : null}
      </div>
      {columns.length === 0 ? (
        <EmptyState compact title={empty} />
      ) : (
        <>
          <div role="group" aria-label={title} className="flex items-stretch gap-0.5">
            {columns.map((column, index) => (
              <BarTip
                key={column.key}
                roving={item(index)}
                label={`${column.name}: ${money(column.value)}`}
                content={{ title: column.name, rows: [{ label: "Vendas", value: money(column.value) }] }}
                className="group flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded data-[active=true]:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
              >
                <div className="flex w-full items-end justify-center border-b border-line-strong" style={{ height: HEIGHT }}>
                  <span
                    className={cn("block w-3/5 max-w-6 rounded-t-[4px] bg-accent")}
                    style={{ height: Number(max) > 0 ? (Math.max(0, Number(column.value)) / Number(max)) * HEIGHT : 0 }}
                  />
                </div>
                <span aria-hidden="true" className="text-[10px] leading-3 text-fg-faint tabular-nums">
                  {column.short}
                </span>
              </BarTip>
            ))}
          </div>
          <div className="sr-only">
            <table>
              <caption>{title}</caption>
              <tbody>
                {columns.map((column) => (
                  <tr key={column.key}>
                    <th scope="row">{column.name}</th>
                    <td>{money(column.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  );
}

/** One state: month by month up to the selected one, and each day of the selected month. */
export function RegionEvolution({ params, uf }: { params: ManagementMonthParams; uf: string }) {
  const api = useApi();
  const query = useQuery({
    queryKey: ["management", "region-evolution", params, uf] as const,
    queryFn: () => callApi(() => api.GET("/management/regions/evolution", { params: { query: { ...params, uf } } })),
    placeholderData: keepPreviousData,
  });
  if (query.isPending) return <LoadingPanel title="Carregando evolução…" lines={4} />;
  if (query.isError) return <NoData title="Evolução" onRetry={() => void query.refetch()} retrying={query.isRefetching} />;
  const data = query.data;
  return (
    <div aria-busy={query.isPlaceholderData} className={cn("grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4", query.isPlaceholderData && "opacity-70")}>
      <Columns
        title="Mês a mês"
        empty="Sem venda no período"
        columns={data.months.map((entry) => ({
          key: entry.month,
          short: monthShortTitle(Number(entry.month.slice(5, 7))),
          name: monthOptionLabel(entry.month),
          value: entry.value,
        }))}
      />
      <Columns
        title="Dia a dia"
        empty={`Sem venda em ${monthName(data.month)}`}
        columns={data.days.map((entry) => ({
          key: entry.day,
          short: entry.day.slice(8, 10),
          name: `${entry.day.slice(8, 10)}/${entry.day.slice(5, 7)}`,
          value: entry.value,
        }))}
      />
    </div>
  );
}
