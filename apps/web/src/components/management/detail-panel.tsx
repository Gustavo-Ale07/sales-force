import { regionState } from "@salesforce/domain";
import { BarTip, Button, Drawer, DrawerContent, EmptyState, formatDate, LoadingPanel, normalizeSearch, SearchInput, titleCase } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import {
  money,
  monthName,
  monthOptionLabel,
  percent,
  previousMonthName,
  productsParams,
  shortMoney,
  type ProductsPeriod,
  type ManagementDetail,
  type ManagementDetailCard,
  type ManagementDetailItem,
  type ManagementMonth,
  type ManagementMonthParams,
  type ManagementSearch,
} from "../../lib/management";
import { compact } from "../../lib/search-params";
import { QueryError } from "../query-error";
import { barTip } from "./chart-tips";
import { useCloseDetail, useOpenDetail } from "./open-detail";
import { PercentDelta, RankBar } from "./pieces";
import { count } from "./portfolio-pieces";
import { areaQuery } from "./regions-tab";

const PAGE = 50;

const cardName = (card: ManagementDetailCard, month: string): string =>
  ({
    invoiced: `Faturado em ${monthName(month)} (sem IPI)`,
    invoicedWeek: "Faturado na semana",
    openOrders: "Pedidos na empresa",
    previousBalance: `Saldo anterior (pedidos até ${previousMonthName(month)})`,
    monthSales: `Vendas de ${monthName(month)} (sem IPI)`,
    newCustomers: "Novos",
    reactivated: "Reativados",
    atRisk: "Em risco",
    stopped: "Parados",
    commissionConventional: "Convencional",
    commissionPromo: "Promo",
    commissionBilling: "Faturamento",
    commissionPayable: "A pagar",
    servedCustomers: "Clientes atendidos",
    productsSold: "Produtos vendidos",
    performance: "Performance",
    abcA: "Classe A",
    abcB: "Classe B",
    abcC: "Classe C",
  })[card];

const PART_NAMES: Partial<Record<ManagementDetailCard, string>> = { invoiced: "Faturado", openOrders: "Na empresa", previousBalance: "Saldo anterior" };

/** Server text shown as received: money in BRL, counts as integers, percent signed. */
const amount = (unit: ManagementDetail["unit"], value: string): string =>
  unit === "count" ? count(Number(value)) : unit === "percent" ? percent(value) : money(value);

/** `YYYY-MM-DD` of a document, `YYYY-MM` of a last purchase. */
const itemDate = (date: string): string => (date.length === 7 ? `${date.slice(5, 7)}/${date.slice(0, 4)}` : formatDate(date));

function SellerBars({ unit, rows }: { unit: ManagementDetail["unit"]; rows: ManagementDetail["bySeller"] }) {
  const max = Math.max(0, ...rows.map((row) => Number(row.value)));
  return (
    <ul aria-label="Por representante" className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
      {rows.map((row, index) => (
        <BarTip
          as="li"
          key={`${row.sellerCode}-${row.name}`}
          focusable
          label={`${row.name}: ${amount(unit, row.value)}`}
          className="grid grid-cols-[minmax(0,1fr)_minmax(40px,1fr)_auto] items-center gap-3 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          content={barTip({ title: row.name, label: unit === "count" ? "Quantidade" : unit === "percent" ? "Variação" : "Vendas", shown: amount(unit, row.value), values: rows.map((item) => item.value), index })}
        >
          <span className="line-clamp-2 min-w-0 break-words font-medium" title={row.name}>
            {row.name}
          </span>
          <RankBar width={max > 0 ? Math.max(0, (Number(row.value) / max) * 100) : 0} />
          <span className="whitespace-nowrap text-right font-semibold tabular-nums">{amount(unit, row.value)}</span>
        </BarTip>
      ))}
    </ul>
  );
}

function Parts({ parts }: { parts: ManagementDetail["parts"] }) {
  const open = useOpenDetail();
  return (
    <ul aria-label="Composição" className="m-0 list-none border-y border-line p-0">
      {parts.map((part, index) => (
        <li key={part.card} className="border-t border-line first:border-t-0">
          <button
            type="button"
            onClick={() => open({ parte: part.card })}
            className="flex w-full cursor-pointer items-center gap-2 py-2.5 text-left hover:bg-surface-2 focus-visible:outline-offset-[-2px]"
          >
            <span className="w-3 text-center font-semibold">{part.sign < 0 ? "−" : index > 0 ? "+" : ""}</span>
            <span className="flex-1 font-medium">{PART_NAMES[part.card] ?? part.card}</span>
            <span className="whitespace-nowrap font-semibold tabular-nums">{money(part.value)}</span>
            <ChevronRight size={16} aria-hidden="true" className="text-fg-faint" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function ItemRow({ item }: { item: ManagementDetailItem }) {
  const customer = item.customerName === null ? null : titleCase(item.customerName);
  const month = item.kind === "month" && item.date !== null ? monthOptionLabel(item.date) : null;
  const product = item.kind === "product" && item.label ? titleCase(item.label) : null;
  const title = month ?? product ?? [item.number === null ? null : String(item.number), customer].filter(Boolean).join(" · ");
  const sub = month ? "" : [item.sellerName, item.date === null ? null : itemDate(item.date)].filter(Boolean).join(" · ");
  const content: ReactNode = (
    <>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 break-words font-semibold" title={title || sub}>
          {title || sub}
        </span>
        {title && sub ? <span className="block truncate text-sm text-fg-faint">{sub}</span> : null}
      </span>
      <span className="whitespace-nowrap font-semibold tabular-nums">{money(item.value)}</span>
    </>
  );
  const row = "flex items-center gap-3 py-2.5 text-fg no-underline";
  const link = `${row} hover:bg-surface-2 focus-visible:outline-offset-[-2px]`;
  if (item.kind === "customer" && item.customerCode !== null) {
    return (
      <Link to="/clientes/$code" params={{ code: String(item.customerCode) }} className={link}>
        {content}
      </Link>
    );
  }
  if (item.orderId !== null) {
    return (
      <Link to="/pedidos/$id" params={{ id: item.orderId }} className={link}>
        {content}
      </Link>
    );
  }
  return <div className={row}>{content}</div>;
}

function Items({ items }: { items: readonly ManagementDetailItem[] }) {
  const [text, setText] = useState("");
  const [visible, setVisible] = useState(PAGE);
  const wanted = normalizeSearch(text);
  const found = wanted
    ? items.filter((item) => normalizeSearch([item.number, item.label, item.customerName, item.sellerName].filter(Boolean).join(" ")).includes(wanted))
    : items;
  const kind = items[0]?.kind;
  return (
    <div className="flex flex-col gap-2">
      {/* The six months of "Performance" need no search. */}
      {kind === "month" ? null : (
        <SearchInput
          aria-label={kind === "product" ? "Buscar produto" : "Buscar número, cliente ou representante"}
          placeholder="Buscar"
          value={text}
          onValueChange={(value) => {
            setText(value);
            setVisible(PAGE);
          }}
        />
      )}
      {found.length === 0 ? (
        <EmptyState compact title="Nada encontrado" />
      ) : (
        <ul aria-label="Itens" className="m-0 list-none p-0">
          {found.slice(0, visible).map((item) => (
            <li key={item.key} className="border-t border-line first:border-t-0">
              <ItemRow item={item} />
            </li>
          ))}
        </ul>
      )}
      {found.length > visible ? (
        <div className="flex justify-center">
          <Button variant="ghost" size="sm" onClick={() => setVisible(visible + PAGE)}>
            Ver mais
          </Button>
        </div>
      ) : null}
    </div>
  );
}

type DetailQuery = ManagementMonthParams & {
  card: ManagementDetailCard;
  scope?: "region";
  seller?: number;
  uf?: string;
  city?: string;
  neighborhood?: string;
  period?: ProductsPeriod;
  productGroup?: number;
  productSubgroup?: number;
  customer?: number;
};

const isAbc = (card: ManagementDetailCard): boolean => card === "abcA" || card === "abcB" || card === "abcC";

function Body({ query: params, area }: { query: DetailQuery; area: boolean }) {
  const api = useApi();
  const query = useQuery({
    queryKey: ["management", "detail", params] as const,
    queryFn: () => callApi(() => api.GET("/management/detail", { params: { query: params } })),
  });
  if (query.isPending) return <LoadingPanel title="Carregando…" lines={6} />;
  if (query.isError) return <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />;
  const { unit, total, average, bySeller, parts, items } = query.data;
  // The area cards of "Regiões" show the short form; the panel repeats it.
  const shown = area && Number(total) > 0 ? shortMoney(total) : amount(unit, total);
  const sum = params.card === "monthSales";
  return (
    <div className="flex flex-col gap-5">
      <span data-testid="detail-total" className="text-[28px] font-semibold leading-9 tracking-[-0.02em] tabular-nums">
        {unit === "percent" ? <PercentDelta value={total === "" ? null : total} /> : shown}
      </span>
      {average === null || average === undefined ? null : (
        <div className="flex items-baseline gap-3 border-y border-line py-2.5">
          <span className="flex-1 font-medium">Média de 6 meses</span>
          <span className="whitespace-nowrap font-semibold tabular-nums">{money(average)}</span>
        </div>
      )}
      {sum ? <Parts parts={parts} /> : null}
      {bySeller.length > 0 ? <SellerBars unit={unit} rows={bySeller} /> : null}
      {sum ? null : items.length === 0 ? <EmptyState compact title="Nada no período" /> : <Items items={items} />}
    </div>
  );
}

export function DetailPanel({ data, search, params }: { data: ManagementMonth; search: ManagementSearch; params: ManagementMonthParams }) {
  const { close, back } = useCloseDetail();
  const opener = useRef<HTMLElement | null>(null);
  const card = search.detalhe === undefined ? undefined : (search.parte ?? search.detalhe);
  const month = params.month ?? data.month;

  let content: ReactNode = null;
  if (card !== undefined) {
    const area = search.aba === "regioes" && card === "invoiced" ? areaQuery(search) : null;
    const group = data.groups.find((item) => item.code === search.detalheGrupo);
    const place = area ? (area.neighborhood ?? area.city ?? (area.uf ? regionState(area.uf)?.name : "Brasil")) : undefined;
    const title = [cardName(card, month), group ? titleCase(group.name) : place].filter(Boolean).join(" · ");
    // The class cards of "Produtos" follow that tab's own filters, not the sales group and supervisor.
    const query: DetailQuery = isAbc(card)
      ? { card, ...productsParams(search, month) }
      : {
          card,
          ...params,
          month,
          ...compact({ group: search.detalheGrupo ?? params.group, seller: search.detalheVendedor }),
          ...area,
          ...(area ? { scope: "region" as const } : {}),
        };
    content = (
      <DrawerContent
        title={title}
        className="[--drawer-w:540px]"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement as HTMLElement | null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
      >
        <div className="flex flex-col gap-3 px-6 py-4">
          {search.parte ? (
            <div>
              <Button variant="ghost" size="sm" leftIcon={<ChevronLeft size={16} aria-hidden="true" />} onClick={back}>
                {cardName(search.detalhe ?? card, month)}
              </Button>
            </div>
          ) : null}
          <Body key={JSON.stringify(query)} query={query} area={area !== null} />
        </div>
      </DrawerContent>
    );
  }

  return (
    <Drawer open={card !== undefined} onOpenChange={(open) => (open ? undefined : close())}>
      {content}
    </Drawer>
  );
}
