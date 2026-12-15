import type { ApiSchema } from "@salesforce/contracts/client";
import { heatClass, REGION_STATES, regionState, shareOf } from "@salesforce/domain";
import { BarTip, Card, cn, EmptyState, LoadingPanel, normalizeSearch, SearchableTitle, titleCase, type TipContent } from "@salesforce/ui";
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { callApi, type ApiClient } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { money, monthName, NONE, percent, thousands, type ManagementMonthParams, type ManagementSearch } from "../../lib/management";
import { compact } from "../../lib/search-params";
import { QueryError } from "../query-error";
import { barTip, positionText } from "./chart-tips";
import { useOpenDetail } from "./open-detail";
import { CardHit, RankBar, sellerName } from "./pieces";
import { HeatLegend, heatColor, heatText, RegionMap, useOutline, type MapShape } from "./region-map";

type Regions = ApiSchema<"ManagementRegions">;
type Area = Regions["areas"][number];
type Position = Pick<ManagementSearch, "uf" | "cidade" | "bairro">;

export interface RegionsTabProps {
  params: ManagementMonthParams;
  /** Drill-down position, kept in the URL. */
  search: Position;
  onNavigate: (next: Position) => void;
}

const TOP = 12;

const decimals = (digits: number) => new Intl.NumberFormat("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const [whole, one, two] = [decimals(0), decimals(1), decimals(2)];

/** "R$ 1,23 mi", "R$ 45 mil", "R$ 4,5 mil", "R$ 870"; nothing is "—". The exponent keeps the division exact inside `Intl`. */
export function shortMoney(value: string): string {
  const size = Number(value);
  const scaled = (format: Intl.NumberFormat, exponent: number) => format.format(`${value}E-${exponent}` as Intl.StringNumericLiteral);
  if (!(size > 0)) return NONE;
  if (size >= 1_000_000) return `R$ ${scaled(two, 6)} mi`;
  if (size >= 10_000) return `R$ ${scaled(whole, 3)} mil`;
  if (size >= 1000) return `R$ ${scaled(one, 3)} mil`;
  return `R$ ${scaled(whole, 0)}`;
}

const sold = (value: string): boolean => Number(value) > 0;
const largest = (items: readonly { value: string }[]): string =>
  items.reduce((max, item) => (Number(item.value) > Number(max) ? item.value : max), "0");

/** What the URL asks for; a deeper step without the one above it is ignored. */
export function areaQuery({ uf, cidade, bairro }: Position) {
  const state = uf === undefined ? undefined : regionState(uf)?.uf;
  const city = state === undefined ? undefined : cidade;
  return compact({ uf: state, city, neighborhood: city === undefined ? undefined : bairro });
}

function regionsQueryOptions(api: ApiClient, query: ManagementMonthParams & { uf?: string; city?: string; neighborhood?: string }) {
  return queryOptions({
    queryKey: ["management", "regions", query] as const,
    queryFn: () => callApi(() => api.GET("/management/regions", { params: { query } })),
    placeholderData: keepPreviousData,
  });
}

export function RegionsTab({ params, search, onNavigate }: RegionsTabProps) {
  const api = useApi();
  const query = useQuery(regionsQueryOptions(api, { ...params, ...areaQuery(search) }));
  if (query.isPending) return <LoadingPanel title="Carregando regiões…" lines={6} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
      </Card>
    );
  }
  if (query.data.syncedAt === null) {
    return (
      <Card>
        <EmptyState title="Sem dados ainda" />
      </Card>
    );
  }
  return (
    <div aria-busy={query.isPlaceholderData} className={cn("flex flex-col gap-4", query.isPlaceholderData && "opacity-70")}>
      <RegionsView data={query.data} onNavigate={onNavigate} />
    </div>
  );
}

interface Row {
  id: string;
  name: string;
  value: string;
  share: string | null;
  open?: () => void;
}

function Ranking({ rows, empty, onHover }: { rows: Row[]; empty: string; onHover?: (id: string | null) => void }) {
  if (rows.length === 0) return <EmptyState title={empty} />;
  const max = Number(largest(rows));
  const values = rows.map((row) => row.value);
  const grid = "grid w-full grid-cols-[minmax(0,1.4fr)_minmax(32px,1fr)_88px_52px] items-center gap-x-3 px-1 py-2 text-left text-sm";
  return (
    <ul className="m-0 list-none p-0">
      {rows.map((row, index) => {
        const cells = (
          <>
            <span className="truncate font-medium">{row.name}</span>
            <RankBar width={max > 0 ? Math.max(1.5, (Number(row.value) / max) * 100) : 0} />
            <span className="whitespace-nowrap text-right font-semibold tabular-nums">{shortMoney(row.value)}</span>
            <span className="whitespace-nowrap text-right text-fg-faint tabular-nums">{percent(row.share)}</span>
          </>
        );
        return (
          <BarTip
            as="li"
            key={row.id}
            focusable={!row.open}
            label={`${row.name}: ${money(row.value)}`}
            className="border-t border-line first:border-t-0 focus-visible:outline-2 focus-visible:outline-accent"
            content={barTip({ title: row.name, shown: money(row.value), values, index })}
          >
            {row.open ? (
              <button
                type="button"
                className={cn(grid, "cursor-pointer hover:bg-surface-2 focus-visible:outline-offset-[-2px]")}
                onClick={row.open}
                onMouseEnter={() => onHover?.(row.id)}
                onMouseLeave={() => onHover?.(null)}
                onFocus={() => onHover?.(row.id)}
                onBlur={() => onHover?.(null)}
              >
                {cells}
              </button>
            ) : (
              <div className={grid}>{cells}</div>
            )}
          </BarTip>
        );
      })}
    </ul>
  );
}

interface PanelSearch {
  value: string;
  onChange: (value: string) => void;
  label: string;
}

function Panel({ title, aside, className, search, children }: { title: string; aside?: string; className?: string; search?: PanelSearch; children: ReactNode }) {
  return (
    <Card aria-label={title} className={cn("flex min-w-0 flex-col gap-2.5 p-5", className)}>
      <div className="flex items-baseline gap-2">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">
          {search ? <SearchableTitle title={title} label={search.label} value={search.value} onChange={search.onChange} /> : title}
        </h2>
        {aside ? <span className="text-sm text-fg-faint">{aside}</span> : null}
      </div>
      {children}
    </Card>
  );
}

function Crumbs({ steps }: { steps: { label: string; open: () => void }[] }) {
  return (
    <nav aria-label="Caminho" className="flex flex-wrap items-center gap-1 text-sm">
      {steps.map((step, index) => (
        <span key={`${index}-${step.label}`} className="inline-flex items-center gap-1">
          {index > 0 ? <ChevronRight size={14} aria-hidden="true" className="text-fg-faint" /> : null}
          {index === steps.length - 1 ? (
            <span aria-current="page" className="font-semibold">
              {step.label}
            </span>
          ) : (
            <button type="button" className="cursor-pointer rounded px-1 text-fg-muted underline-offset-2 hover:underline" onClick={step.open}>
              {step.label}
            </button>
          )}
        </span>
      ))}
    </nav>
  );
}

const describe = (shape: MapShape): string | null =>
  shape.name === null ? null : `${shape.name} · ${sold(shape.value) ? shortMoney(shape.value) : "sem venda"}`;

interface MapProps {
  areas: readonly Area[];
  hover: string | null;
  onHover: (key: string | null) => void;
  onOpen: (key: string) => void;
}

/** Tooltip of an area of the map: its sales in full and its position among the areas with sales. */
function tipFor(areas: readonly Area[]) {
  const ranked = areas.filter((item) => item.key !== "" && sold(item.value));
  const values = ranked.map((item) => item.value);
  return (shape: MapShape): TipContent | null => {
    if (shape.name === null) return null;
    const index = ranked.findIndex((item) => item.key === shape.key);
    const rows: TipContent["rows"] = sold(shape.value)
      ? [{ label: "Vendas", value: money(shape.value) }, ...(positionText(values, index) ? [{ label: "Posição", value: positionText(values, index)! }] : [])]
      : [{ label: "Vendas", value: "sem venda" }];
    return { title: shape.name, rows };
  };
}

function CountryMap({ areas, ...events }: MapProps) {
  const outline = useOutline("br");
  const byUf = new Map(areas.map((item) => [item.key, item]));
  const max = largest(areas.filter((item) => item.key !== ""));
  const shapeOf = (id: string): MapShape => {
    const state = REGION_STATES.find((item) => item.ibge === id);
    const value = (state && byUf.get(state.uf)?.value) || "0";
    return { key: state?.uf ?? null, name: state?.name ?? null, value, heat: heatClass(value, max), label: state?.uf ?? null };
  };
  return <RegionMap label="Mapa do Brasil por estado" outline={outline} shapeOf={shapeOf} labelLimit={27} describe={describe} tipOf={tipFor(areas)} {...events} />;
}

function StateMap({ ibge, name, areas, ...events }: MapProps & { ibge: string; name: string }) {
  const outline = useOutline(`uf-${ibge}`);
  // The ERP's code has seven digits; a six-digit one (without the check digit) matches by prefix.
  const byCode = new Map(areas.flatMap((item) => (item.ibge ? [[item.ibge, item] as const] : [])));
  const max = largest(areas);
  const shapeOf = (id: string): MapShape => {
    const city = byCode.get(id) ?? byCode.get(id.slice(0, 6));
    const value = city?.value ?? "0";
    return { key: city?.key ?? null, name: city?.name ?? null, value, heat: heatClass(value, max), label: city?.name ?? null };
  };
  return <RegionMap label={`Mapa de ${name} por cidade`} outline={outline} shapeOf={shapeOf} labelLimit={5} describe={describe} tipOf={tipFor(areas)} {...events} />;
}

function Tiles({ areas, onOpen }: { areas: readonly Area[]; onOpen: (key: string) => void }) {
  const max = largest(areas);
  return (
    <>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(132px,1fr))] gap-1.5 p-0">
        {areas.map((item) => {
          const heat = heatClass(item.value, max);
          return (
            <li key={item.key} className="flex">
              <button
                type="button"
                disabled={!sold(item.value)}
                onClick={() => onOpen(item.key)}
                className="flex min-h-[68px] w-full cursor-pointer flex-col justify-between gap-1 rounded-lg p-2.5 text-left disabled:cursor-default"
                style={{ background: heatColor(heat), color: heatText(heat) }}
              >
                <span className="text-sm font-semibold leading-tight">{item.name}</span>
                <span className="text-xs tabular-nums">{sold(item.value) ? shortMoney(item.value) : "sem venda"}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <HeatLegend />
    </>
  );
}

const plural = (count: number, singular: string, many: string): string => `${count} ${count === 1 ? singular : many}`;

function RegionsView({ data, onNavigate }: { data: Regions; onNavigate: (next: Position) => void }) {
  const [hover, setHover] = useState<string | null>(null);
  const [listSearch, setListSearch] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const openDetail = useOpenDetail();
  const openInvoiced = () => openDetail({ detalhe: "invoiced" });
  const month = monthName(data.month);
  const empty = `Sem venda em ${month}`;
  const state = data.uf === null ? undefined : regionState(data.uf);
  const uf = data.uf ?? undefined;
  const cidade = data.city ?? undefined;

  const go = (next: Position) => {
    setHover(null);
    onNavigate({ uf: next.uf, cidade: next.cidade, bairro: next.bairro });
  };
  const openArea = (key: string) => {
    if (data.level === "country") go({ uf: key });
    else if (data.level === "state") go({ uf, cidade: key });
    else go({ uf, cidade, bairro: key });
  };

  const steps = [{ label: "Brasil", open: () => go({}) }];
  if (state) steps.push({ label: state.name, open: () => go({ uf }) });
  if (data.city !== null) steps.push({ label: data.city, open: () => go({ uf, cidade }) });
  if (data.neighborhood !== null) steps.push({ label: data.neighborhood, open: () => undefined });

  const title = steps.at(-1)?.label ?? "Brasil";
  const parent = data.level === "state" ? "do Brasil" : `de ${steps.at(-2)?.label ?? "Brasil"}`;
  const share = data.share === null ? null : `${percent(data.share)} ${parent}`;
  const withSale = data.areas.filter((item) => sold(item.value));

  const summary = {
    state: { kind: "Estado", count: `${withSale.length} de ${data.areas.length} cidades com venda` },
    city: { kind: "Cidade", count: plural(withSale.length, "bairro com venda", "bairros com venda") },
    neighborhood: { kind: "Bairro", count: plural(data.customers.length, "cliente", "clientes") },
    country: null,
  }[data.level];

  const listTitle = { country: "Estados", state: "Cidades", city: "Bairros", neighborhood: "Clientes" }[data.level];
  const listNeedle = normalizeSearch(listSearch);
  const productNeedle = normalizeSearch(productSearch);
  // Searching looks through the whole list, not only the first TOP.
  const top = <T extends { name: string }>(items: T[], needle: string): T[] =>
    needle === "" ? items.slice(0, TOP) : items.filter((item) => normalizeSearch(item.name).includes(needle));
  const rows: Row[] =
    data.level === "neighborhood"
      ? top(data.customers, listNeedle).map((customer) => ({
          id: String(customer.customerCode),
          name: customer.name,
          value: customer.value,
          share: shareOf(customer.value, data.value),
        }))
      : top(withSale, listNeedle).map((item) => ({
          id: item.key,
          name: item.name,
          value: item.value,
          share: item.share,
          // Invoicing without a state cannot be opened.
          open: item.key === "" ? undefined : () => openArea(item.key),
        }));

  const mapEvents = { areas: data.areas, hover, onHover: setHover, onOpen: openArea };

  return (
    <>
      <section className="flex flex-wrap items-stretch gap-4">
        <Card aria-label="Mapa" className="flex min-w-0 flex-[1.2_1_480px] flex-col gap-3 p-5">
          <Crumbs steps={steps} />
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="m-0 flex-1 text-xl font-semibold tracking-tight">{title}</h2>
            <span className="relative text-sm text-fg-faint">
              {[shortMoney(data.value), share].filter(Boolean).join(" · ")}
              {data.level === "country" ? <CardHit label="Brasil" value={shortMoney(data.value)} onOpen={openInvoiced} /> : null}
            </span>
          </div>
          {data.level === "country" ? (
            <>
              <CountryMap {...mapEvents} />
              <HeatLegend />
            </>
          ) : data.level === "state" && state ? (
            <>
              <StateMap ibge={state.ibge} name={state.name} {...mapEvents} />
              <HeatLegend />
            </>
          ) : data.level === "city" && sold(data.value) ? (
            <Tiles areas={data.areas} onOpen={openArea} />
          ) : data.level === "neighborhood" && data.customers.length > 0 ? (
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable scroll region (WCAG 2.1.1)
            <ul aria-label="Clientes do bairro" tabIndex={0} className="m-0 max-h-[60vh] list-none overflow-y-auto p-0">
              {data.customers.map((customer) => (
                <li key={customer.customerCode} className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 break-words font-semibold">{customer.name}</div>
                    <div className="text-sm text-fg-faint">
                      {plural(customer.orders, "pedido", "pedidos")} em {month}
                    </div>
                  </div>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{shortMoney(customer.value)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title={empty} />
          )}
        </Card>

        <div className="flex min-w-0 flex-[1_1_400px] flex-col gap-4">
          {summary === null ? (
            <Panel title="Regiões" aside="R$ mil">
              {data.macroRegions.some((item) => sold(item.value)) ? (
                <ul className="m-0 grid list-none grid-cols-[max-content_minmax(40px,1fr)_52px_52px] items-center gap-x-3 gap-y-2 p-0 text-sm">
                  {data.macroRegions.map((item, index) => (
                    <BarTip
                      as="li"
                      key={item.name}
                      focusable
                      label={`${item.name}: ${money(item.value)}`}
                      className="col-span-4 grid grid-cols-subgrid items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      content={barTip({ title: item.name, shown: money(item.value), values: data.macroRegions.map((region) => region.value), index })}
                    >
                      <span className="font-medium">{item.name}</span>
                      <RankBar width={(Number(item.value) / Number(largest(data.macroRegions))) * 100} />
                      <span className="text-right font-semibold tabular-nums">{thousands(item.value)}</span>
                      <span className="text-right text-fg-faint tabular-nums">{percent(item.share)}</span>
                    </BarTip>
                  ))}
                </ul>
              ) : (
                <EmptyState title={empty} />
              )}
            </Panel>
          ) : (
            <Card aria-label="Resumo" className="flex min-w-0 flex-col gap-1.5 p-5">
              <div className="relative flex flex-col gap-1.5 rounded-lg">
                <CardHit label={title} value={shortMoney(data.value)} onOpen={openInvoiced} />
                <span className="text-sm text-fg-muted">{summary.kind}</span>
                <span className="text-[32px] font-semibold leading-10 tracking-tight tabular-nums">{shortMoney(data.value)}</span>
                {share ? <span className="text-sm text-fg-faint">{share}</span> : null}
                <span className="text-sm text-fg-faint">{summary.count}</span>
              </div>
              {data.sellers.length > 0 ? (
                <ul aria-label="Representantes" className="m-0 mt-2 max-h-60 list-none overflow-y-auto border-t border-line p-0">
                  {data.sellers.map((seller) => (
                    <li key={seller.sellerCode} className="flex min-h-12 flex-col justify-center">
                      <span className="font-semibold">{sellerName(seller)}</span>
                      {seller.region ? <span className="text-sm text-fg-faint">{seller.region}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </Card>
          )}
          <Panel title={listTitle} className="flex-auto" search={{ value: listSearch, onChange: setListSearch, label: `Buscar em ${listTitle}` }}>
            <Ranking rows={rows} empty={empty} onHover={setHover} />
          </Panel>
        </div>
      </section>

      <Panel title="Produtos" aside={title} search={{ value: productSearch, onChange: setProductSearch, label: "Buscar em Produtos" }}>
        <Ranking
          empty={empty}
          rows={data.products.filter((product) => productNeedle === "" || normalizeSearch(`${product.name} ${product.productCode}`).includes(productNeedle)).map((product) => ({
            id: String(product.productCode),
            name: titleCase(product.name),
            value: product.value,
            share: product.share,
          }))}
        />
      </Panel>
    </>
  );
}
