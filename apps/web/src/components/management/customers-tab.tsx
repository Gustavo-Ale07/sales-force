import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Button,
  Card,
  ClearTableFilters,
  ColumnHead,
  type ColumnDef,
  EmptyState,
  LoadingPanel,
  normalizeSearch,
  SearchableTitle,
  StatTile,
  titleCase,
  useTableControls,
} from "@salesforce/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { CirclePause, RotateCcw, TriangleAlert, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { money, NONE, previousMonthName, shortMoney, wholeAmount, type ManagementMonthParams } from "../../lib/management";
import { sellerLabel } from "../../routes/metas";
import { QueryError } from "../query-error";
import { MovementChart } from "./movement-chart";
import { useOpenDetail } from "./open-detail";
import { OverdueCard } from "./overdue-card";
import { CardHit, Delta } from "./pieces";
import { count, PortfolioHeading, SituationBar } from "./portfolio-pieces";

type Customers = ApiSchema<"ManagementCustomers">;
type CustomerList = Customers["atRiskList"];
type Item = ApiSchema<"PortfolioCustomer">;

const VISIBLE_SELLERS = 8;
const VISIBLE_CUSTOMERS = 5;

function ExpandButton({ expanded, onToggle, of }: { expanded: boolean; onToggle: () => void; of: string }) {
  return (
    <Button variant="ghost" size="sm" aria-expanded={expanded} aria-label={`${expanded ? "Ver menos" : "Ver todos"}: ${of}`} onClick={onToggle}>
      {expanded ? "Ver menos" : "Ver todos"}
    </Button>
  );
}

function Kpi({
  card,
  label,
  figure,
  month,
  inverted,
  tone,
  icon,
}: {
  card: "newCustomers" | "reactivated" | "atRisk" | "stopped";
  label: string;
  figure: Customers["atRisk"];
  month: string;
  inverted?: boolean;
  tone: "accent" | "success" | "warning" | "danger";
  icon: ReactNode;
}) {
  const delta = figure.previous === null ? null : figure.value - figure.previous;
  const open = useOpenDetail();
  return (
    <StatTile
      role="group"
      aria-label={label}
      label={
        <>
          {label}
          <CardHit label={label} value={count(figure.value)} onOpen={() => open({ detalhe: card })} />
        </>
      }
      value={count(figure.value)}
      hint={
        <span className="flex items-center gap-1.5">
          {delta === null ? <span>{NONE}</span> : <Delta value={delta} text={count(Math.abs(delta))} inverted={inverted} />}
          {`contra ${previousMonthName(month)}`}
        </span>
      }
      tone={tone}
      icon={icon}
    />
  );
}

type PortfolioSeller = Customers["bySeller"][number];
const PORTFOLIO_COLUMNS: ColumnDef<PortfolioSeller>[] = [
  { key: "seller", type: "text", value: (row) => sellerLabel(row.name, row.sellerCode) },
  { key: "active", type: "number", value: (row) => row.activePercent },
];
const portfolioSearchText = (row: PortfolioSeller) => sellerLabel(row.name, row.sellerCode);
const portfolioHead = "h-auto border-0 px-0 pb-1 text-xs";

function Portfolio({ counts, sellers }: { counts: Customers["counts"]; sellers: Customers["bySeller"] }) {
  const [expanded, setExpanded] = useState(false);
  const controls = useTableControls(sellers, { columns: PORTFOLIO_COLUMNS, searchText: portfolioSearchText });
  const filtering = controls.hasActive || controls.search !== "";
  return (
    <Card aria-label="Carteira" className="flex min-w-0 flex-col gap-3.5 p-5">
      <PortfolioHeading counts={counts} />
      {sellers.length > 0 ? (
        <div className="flex items-center gap-2">
          <SearchableTitle title="Representantes" titleClassName="text-xs text-fg-muted" label="Buscar representante" value={controls.search} onChange={controls.setSearch} />
          <span className="flex-1" />
          <ClearTableFilters controls={controls} />
        </div>
      ) : null}
      {sellers.length > 0 ? (
        <table className="w-full table-fixed border-collapse">
          <thead>
            <tr className="text-xs text-fg-muted">
              <ColumnHead controls={controls} column="seller" className={`w-[150px] ${portfolioHead}`}>
                Representante
              </ColumnHead>
              <th scope="col">
                <span className="sr-only">Situação</span>
              </th>
              <ColumnHead controls={controls} column="active" numeric className={`w-14 ${portfolioHead}`}>
                Ativos
              </ColumnHead>
            </tr>
          </thead>
          <tbody>
            {(expanded || filtering ? controls.rows : controls.rows.slice(0, VISIBLE_SELLERS)).map((seller) => (
              <tr key={seller.sellerCode}>
                <th scope="row" className="truncate py-1.5 pr-3 text-left font-semibold">
                  {sellerLabel(seller.name, seller.sellerCode)}
                </th>
                <td className="py-1.5">
                  <SituationBar counts={seller} />
                </td>
                <td className="py-1.5 text-right font-semibold tabular-nums">{seller.activePercent === null ? NONE : `${Math.round(Number(seller.activePercent))}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {sellers.length > VISIBLE_SELLERS && !filtering ? (
        <div className="flex justify-center">
          <ExpandButton expanded={expanded} onToggle={() => setExpanded(!expanded)} of="representantes" />
        </div>
      ) : null}
    </Card>
  );
}

/** Header total: summarized ("R$ 214K") from one hundred thousand up, whole reais below. */
const headerTotal = (value: string): string => (Number(value) >= 100_000 ? shortMoney(value) : `R$ ${wholeAmount(value)}`);

function CustomerCard({
  title,
  list,
  summary,
  detail,
  value,
}: {
  title: string;
  list: CustomerList;
  summary: string;
  detail: (item: Item) => string;
  value: (item: Item) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const needle = normalizeSearch(search);
  const matching = needle === "" ? list.items : list.items.filter((item) => normalizeSearch(`${item.name} ${item.customerCode} ${item.city ?? ""} ${item.sellerName ?? ""}`).includes(needle));
  const showAll = expanded || needle !== "";
  return (
    <Card aria-label={title} className="min-w-0 overflow-hidden">
      <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3">
        <h2 className="m-0 text-[15px] font-semibold">
          <SearchableTitle title={title} label={`Buscar em ${title}`} value={search} onChange={setSearch} />
        </h2>
        <span className="text-fg-muted tabular-nums">{count(list.total)}</span>
        <span className="flex-1" />
        {list.total > 0 ? <span className="text-xs text-fg-muted">{summary}</span> : null}
      </div>
      {matching.length === 0 ? (
        <EmptyState compact title="Nenhum cliente" />
      ) : (
        <ul className={`m-0 list-none p-0${showAll ? " max-h-[420px] overflow-y-auto" : ""}`}>
          {(showAll ? matching : matching.slice(0, VISIBLE_CUSTOMERS)).map((item) => (
            <li key={item.customerCode} className="flex items-center gap-3 border-t border-line px-5 py-2.5 first:border-t-0">
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 break-words font-semibold">{titleCase(item.name)}</div>
                <div className="truncate text-sm text-fg-faint">
                  {[item.city ? titleCase(item.city) : null, detail(item), item.sellerName].filter(Boolean).join(" · ")}
                </div>
              </div>
              <span className="whitespace-nowrap font-semibold tabular-nums">{value(item)}</span>
            </li>
          ))}
        </ul>
      )}
      {list.items.length > VISIBLE_CUSTOMERS && needle === "" ? (
        <div className="flex items-center justify-center gap-3 border-t border-line px-5 py-2.5">
          <ExpandButton expanded={expanded} onToggle={() => setExpanded(!expanded)} of={title} />
          {expanded && list.total > list.items.length ? (
            <span className="text-xs text-fg-faint tabular-nums">{`${count(list.items.length)} de ${count(list.total)}`}</span>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

const monthsText = (months: number): string => `${months} ${months === 1 ? "mês" : "meses"}`;
const away = (item: Item): string => `há ${monthsText(item.months)}`;
const perMonth = (item: Item): string => `R$ ${wholeAmount(item.value)}/mês`;

export function CustomersTab({ params }: { params: ManagementMonthParams }) {
  const api = useApi();
  const openDetail = useOpenDetail();
  const query = useQuery({
    queryKey: ["management", "customers", params] as const,
    queryFn: () => callApi(() => api.GET("/management/customers", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
  if (query.isPending) return <LoadingPanel title="Carregando clientes…" lines={6} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
      </Card>
    );
  }
  const data = query.data;
  if (data.syncedAt === null) {
    return (
      <Card>
        <EmptyState title="Sem dados ainda" />
      </Card>
    );
  }
  return (
    <div aria-busy={query.isPlaceholderData} className={`flex flex-col gap-4${query.isPlaceholderData ? " opacity-70" : ""}`}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(250px,100%),1fr))] gap-4">
        <Kpi card="newCustomers" label="Novos" figure={data.newCustomers} month={data.month} tone="accent" icon={<UserPlus size={15} />} />
        <Kpi card="reactivated" label="Reativados" figure={data.reactivated} month={data.month} tone="success" icon={<RotateCcw size={15} />} />
        <Kpi card="atRisk" label="Em risco · 3 a 6 meses sem comprar" figure={data.atRisk} month={data.month} inverted tone="warning" icon={<TriangleAlert size={15} />} />
        <Kpi card="stopped" label="Parados · mais de 6 meses sem comprar" figure={data.stopped} month={data.month} inverted tone="danger" icon={<CirclePause size={15} />} />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(420px,100%),1fr))] gap-4">
        <Portfolio counts={data.counts} sellers={data.bySeller} />
        <MovementChart movement={data.movement} onOpen={(card) => openDetail({ detalhe: card })} />
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(340px,100%),1fr))] items-start gap-4">
        <CustomerCard
          title="Reativações"
          list={data.reactivations}
          summary={`${headerTotal(data.reactivations.value)} em pedidos`}
          detail={(item) => `${monthsText(item.months)} parado`}
          value={(item) => money(item.value)}
        />
        <CustomerCard title="Em risco" list={data.atRiskList} summary={`Compravam ${headerTotal(data.atRiskList.value)} por mês`} detail={away} value={perMonth} />
        <CustomerCard title="Parados" list={data.stoppedList} summary={`Compravam ${headerTotal(data.stoppedList.value)} por mês`} detail={away} value={perMonth} />
      </div>
      <OverdueCard params={params} />
    </div>
  );
}
