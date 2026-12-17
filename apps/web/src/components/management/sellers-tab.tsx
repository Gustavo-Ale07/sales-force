import { Avatar, BarTip, Button, Card, cn, EmptyState, LoadingPanel, normalizeSearch, SearchableTitle, StatTile, titleCase } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Activity, Package, TrendingUp, Users } from "lucide-react";
import { useState } from "react";
import { useApi } from "../../lib/app-context";
import {
  againstMonths,
  amountCell,
  bySalesDescending,
  managementSellerQueryOptions,
  money,
  monthName,
  NONE,
  percent,
  previousMonthName,
  reachedGoal,
  thousands,
  wholeAmount,
  type ManagementMonth,
  type ManagementSellerDetail,
  type ManagementSellerRow,
} from "../../lib/management";
import { QueryError } from "../query-error";
import { barTip } from "./chart-tips";
import { EvolutionChart } from "./evolution-chart";
import { useOpenDetail } from "./open-detail";
import { CardHit, Delta, GoalReached, PercentDelta, RankBar, sellerName, sellerPlace } from "./pieces";
import { count, SellerPortfolioCard } from "./portfolio-pieces";
import { PaneScroll, SplitPane } from "./split-pane";

const VISIBLE_SELLERS = 10;
const LEVELS = { high: "Alta", medium: "Média", low: "Baixa" } as const;

/** Share of the largest value of a list, for the bar only. */
const relative = (value: string, max: number): number => (max > 0 ? Math.max(0, (Number(value) / max) * 100) : 0);

function SellerList({ month, rows: allRows, selected, onSelect }: { month: string; rows: ManagementSellerRow[]; selected: number; onSelect: (code: number) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const needle = normalizeSearch(search);
  const max = Math.max(0, ...allRows.map((row) => Number(row.figures.monthSales)));
  const values = allRows.map((row) => row.figures.monthSales);
  // Searching looks through every representative; the bars and tips keep the scale of the whole list.
  const rows = needle === "" ? allRows : allRows.filter((row) => normalizeSearch(`${sellerName(row)} ${row.region ?? ""}`).includes(needle));
  // A representative chosen through the address stays visible.
  const all = expanded || needle !== "" || rows.findIndex((row) => row.sellerCode === selected) >= VISIBLE_SELLERS;
  const title = `Vendas de ${monthName(month)} (sem IPI)`;
  return (
    <Card aria-label={title} className="w-full overflow-hidden lg:flex lg:min-h-0 lg:max-w-[400px] lg:flex-[1_1_340px] lg:flex-col">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">
          <SearchableTitle title={title} label="Buscar representante" value={search} onChange={setSearch} />
        </h2>
        <span className="text-sm text-fg-faint">R$</span>
      </div>
      <PaneScroll label="Representantes">
      <ul className="m-0 list-none p-0">
        {(all ? rows : rows.slice(0, VISIBLE_SELLERS)).map((row) => {
          const on = row.sellerCode === selected;
          const index = allRows.indexOf(row);
          return (
            <BarTip
              as="li"
              key={row.sellerCode}
              className="border-t border-line first:border-t-0"
              content={barTip({ title: sellerName(row), shown: money(row.figures.monthSales), values, index, goal: row.figures.goal })}
            >
              <button
                type="button"
                aria-current={on ? "true" : undefined}
                onClick={() => onSelect(row.sellerCode)}
                className={cn(
                  "grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 px-5 pb-3 pt-2.5 text-left focus-visible:outline-offset-[-2px]",
                  on ? "bg-accent-weak" : "hover:bg-surface-2",
                )}
              >
                <span className="truncate font-semibold">{sellerName(row)}</span>
                <span className="whitespace-nowrap text-right font-semibold tabular-nums">{amountCell(row.figures.monthSales)}</span>
                <span className="truncate text-sm text-fg-faint">{row.region}</span>
                <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap text-sm text-fg-faint tabular-nums">
                  {reachedGoal(row.figures.attainedPercent) ? <GoalReached size={14} /> : null}
                  {percent(row.figures.attainedPercent)}
                </span>
                <RankBar width={relative(row.figures.monthSales, max)} className="col-span-2 mt-1.5 h-2" />
              </button>
            </BarTip>
          );
        })}
      </ul>
      </PaneScroll>
      {rows.length > VISIBLE_SELLERS && needle === "" ? (
        <div className="flex justify-center border-t border-line px-5 py-2.5">
          <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setExpanded(!all)}>
            {all ? "Ver menos" : "Ver todos"}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Comparisons({ comparisons }: { comparisons: ManagementSellerDetail["comparisons"] }) {
  const { quarter, semester, year } = comparisons;
  const lines = [
    { title: "Trimestre", sub: againstMonths(quarter.againstFrom, quarter.againstTo), data: quarter },
    { title: "Semestre", sub: againstMonths(semester.againstFrom, semester.againstTo), data: semester },
    { title: "Ano", sub: `contra ${year.againstTo.slice(0, 4)}`, data: year },
    // A comparison without data (the ERP does not cover the period) is not shown at all.
  ].filter(({ data }) => data.percent !== null);
  if (lines.length === 0) return null;
  return (
    <Card aria-label="Comparativos" className="flex flex-col gap-3 p-6">
      <h2 className="m-0 text-[15px] font-semibold">Comparativos</h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {lines.map(({ title, sub, data }) => (
          <li key={title} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{title}</div>
              <div className="text-sm text-fg-faint">{sub}</div>
            </div>
            <span className="whitespace-nowrap font-semibold tabular-nums">{`R$ ${thousands(data.value)} mil`}</span>
            <span className="flex min-w-[62px] justify-end">
              <PercentDelta value={data.percent} />
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TopProducts({ products }: { products: ManagementSellerDetail["topProducts"] }) {
  const max = Math.max(0, ...products.map((product) => Number(product.value)));
  const values = products.map((product) => product.value);
  return (
    <Card aria-label="Produtos" className="flex flex-col gap-4 p-6">
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Produtos</h2>
        <span className="text-sm text-fg-faint">R$</span>
      </div>
      {products.length === 0 ? (
        <EmptyState compact title="Sem vendas no mês" />
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {products.map((product, index) => {
            const name = titleCase(product.name);
            return (
              <BarTip
                as="li"
                key={product.productCode}
                focusable
                label={`${name}: ${money(product.value)}`}
                className="grid grid-cols-[minmax(0,1.4fr)_minmax(40px,1fr)_auto] items-center gap-3.5 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                content={barTip({ title: name, shown: money(product.value), values, index })}
              >
                <span className="truncate font-semibold" title={name}>
                  {name}
                </span>
                <RankBar width={relative(product.value, max)} />
                <span className="whitespace-nowrap text-right tabular-nums">{wholeAmount(product.value)}</span>
              </BarTip>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function SellerDetail({ sellerCode, month }: { sellerCode: number; month: string }) {
  const api = useApi();
  const query = useQuery(managementSellerQueryOptions(api, sellerCode, month));
  const open = useOpenDetail();
  if (query.isPending) return <LoadingPanel title="Carregando representante…" lines={6} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
      </Card>
    );
  }
  const { seller, figures, performance, productCount, productCountDelta, evolution, comparisons, topProducts, portfolio } = query.data;
  const name = sellerName(seller);
  const place = sellerPlace(seller);
  return (
    <>
      <div className="flex items-center gap-3.5 px-1">
        <Avatar name={name} size="xl" seed={String(seller.sellerCode)} aria-hidden="true" />
        <div className="min-w-0">
          <h2 className="m-0 text-xl font-semibold tracking-[-0.01em]">{name}</h2>
          {place ? <span className="text-sm text-fg-faint">{place}</span> : null}
        </div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(214px,1fr))] gap-4">
        <StatTile
          label={
            <>
              {`Vendas de ${monthName(query.data.month)} (sem IPI)`}
              <CardHit
                label={`Vendas de ${monthName(query.data.month)} (sem IPI)`}
                value={money(figures.monthSales)}
                onOpen={() => open({ detalhe: "monthSales", detalheVendedor: sellerCode })}
              />
            </>
          }
          value={money(figures.monthSales)}
          hint={
            <span className="flex items-center gap-1.5">
              {reachedGoal(figures.attainedPercent) ? <GoalReached /> : null}
              {`${percent(figures.attainedPercent)} do objetivo`}
            </span>
          }
          tone="success"
          icon={<TrendingUp size={15} aria-hidden="true" />}
        />
        {performance.percent === null ? null : (
          <StatTile
            label={
              <>
                Performance
                <CardHit
                  label="Performance"
                  value={performance.level === null ? NONE : LEVELS[performance.level]}
                  onOpen={() => open({ detalhe: "performance", detalheVendedor: sellerCode })}
                />
              </>
            }
            value={performance.level === null ? NONE : LEVELS[performance.level]}
            hint={
              <span className="flex items-center gap-1.5">
                <PercentDelta value={performance.percent} />
                média de 6 meses
              </span>
            }
            tone="success"
            icon={<Activity size={15} aria-hidden="true" />}
          />
        )}
        {portfolio ? (
          <StatTile
            role="group"
            aria-label="Clientes atendidos"
            label={
              <>
                Clientes atendidos
                <CardHit label="Clientes atendidos" value={count(portfolio.served)} onOpen={() => open({ detalhe: "servedCustomers", detalheVendedor: sellerCode })} />
              </>
            }
            value={
              <>
                {count(portfolio.served)}
                <span className="text-lg text-fg-faint">{` / ${count(portfolio.counts.total)}`}</span>
              </>
            }
            hint={
              <span className="flex items-center gap-1.5">
                {portfolio.servedDelta === null ? <span>{NONE}</span> : <Delta value={portfolio.servedDelta} text={count(Math.abs(portfolio.servedDelta))} />}
                {`contra ${previousMonthName(query.data.month)}`}
              </span>
            }
            icon={<Users size={15} aria-hidden="true" />}
          />
        ) : null}
        <StatTile
          label={
            <>
              Produtos vendidos
              <CardHit label="Produtos vendidos" value={productCount.toLocaleString("pt-BR")} onOpen={() => open({ detalhe: "productsSold", detalheVendedor: sellerCode })} />
            </>
          }
          value={productCount.toLocaleString("pt-BR")}
          hint={
            <span className="flex items-center gap-1.5">
              {productCountDelta === null ? <span>{NONE}</span> : <Delta value={productCountDelta} text={Math.abs(productCountDelta).toLocaleString("pt-BR")} />}
              {`contra ${previousMonthName(query.data.month)}`}
            </span>
          }
          tone="accent"
          icon={<Package size={15} aria-hidden="true" />}
        />
      </div>
      <EvolutionChart
        evolution={evolution}
        name={name}
        // Only the page's own month has a detail (the panel always opens the page's month).
        openMonth={evolution.year === Number(query.data.month.slice(0, 4)) ? Number(query.data.month.slice(5, 7)) : undefined}
        onOpenMonth={() => open({ detalhe: "monthSales", detalheVendedor: sellerCode })}
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-4">
        <Comparisons comparisons={comparisons} />
        <TopProducts products={topProducts} />
        {portfolio ? <SellerPortfolioCard portfolio={portfolio} name={name} onOpen={(detalhe) => open({ detalhe, detalheVendedor: sellerCode })} /> : null}
      </div>
    </>
  );
}

export function SellersTab({ data, selected, onSelect }: { data: ManagementMonth; selected: number | undefined; onSelect: (code: number) => void }) {
  const rows = bySalesDescending(data.sellers);
  const current = rows.find((row) => row.sellerCode === selected) ?? rows[0];
  if (!current) {
    return (
      <Card>
        <EmptyState title="Nenhum representante" />
      </Card>
    );
  }
  return (
    <SplitPane
      list={<SellerList month={data.month} rows={rows} selected={current.sellerCode} onSelect={onSelect} />}
      detail={
        <PaneScroll label="Representante selecionado" className="flex min-w-0 flex-col gap-4 lg:flex-[999_1_560px]">
          <SellerDetail sellerCode={current.sellerCode} month={data.month} />
        </PaneScroll>
      }
    />
  );
}
