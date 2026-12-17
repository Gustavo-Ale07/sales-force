import type { ApiSchema } from "@salesforce/contracts/client";
import { formatMoney, formatPercent, isDecimalString } from "@salesforce/ui";
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import { callApi, type ApiClient } from "./api";
import { asInt, compact } from "./search-params";

/**
 * Management panel ("Gestão"). Every value shown comes from the server as a decimal string; the numbers derived here
 * from them (bar widths, chart coordinates, sort order) are drawing geometry only, never money shown to anyone.
 */

export type ManagementMonth = ApiSchema<"ManagementMonth">;
export type ManagementFigures = ApiSchema<"ManagementFigures">;
export type ManagementSellerRow = ApiSchema<"ManagementSellerRow">;
export type ManagementSellerDetail = ApiSchema<"ManagementSellerDetail">;

export type ManagementDetail = ApiSchema<"ManagementDetail">;
export type ManagementDetailItem = ApiSchema<"ManagementDetailItem">;
export type ManagementDetailCard = ManagementDetail["card"];

const DETAIL_CARDS: Record<ManagementDetailCard, true> = {
  invoiced: true,
  invoicedWeek: true,
  openOrders: true,
  previousBalance: true,
  monthSales: true,
  newCustomers: true,
  reactivated: true,
  atRisk: true,
  stopped: true,
  commissionConventional: true,
  commissionPromo: true,
  commissionBilling: true,
  commissionPayable: true,
  servedCustomers: true,
  productsSold: true,
  performance: true,
  abcA: true,
  abcB: true,
  abcC: true,
};
const detailCard = (value: unknown): ManagementDetailCard | undefined =>
  typeof value === "string" && Object.hasOwn(DETAIL_CARDS, value) ? (value as ManagementDetailCard) : undefined;

export type ManagementTab = "clientes" | "representantes" | "regioes" | "comissao" | "produtos" | "simulador";

const TABS: readonly string[] = ["clientes", "representantes", "regioes", "comissao", "produtos", "simulador"];

export type ProductsPeriod = ApiSchema<"ManagementProducts">["period"];
/** Address value of each period; "month" is the default and is not written. */
export const PERIOD_ADDRESS = { month: undefined, quarter: "trimestre", semester: "semestre", year: "ano" } as const;
export type PeriodAddress = "trimestre" | "semestre" | "ano";
const PERIOD_OF: Record<PeriodAddress, ProductsPeriod> = { trimestre: "quarter", semestre: "semester", ano: "year" };
export const periodOf = (value: PeriodAddress | undefined): ProductsPeriod => (value === undefined ? "month" : PERIOD_OF[value]);
const periodAddress = (value: unknown): PeriodAddress | undefined =>
  typeof value === "string" && Object.hasOwn(PERIOD_OF, value) ? (value as PeriodAddress) : undefined;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined);

export interface ManagementSearch {
  aba?: ManagementTab;
  /** Regions drill-down. */
  uf?: string;
  cidade?: string;
  bairro?: string;
  mes?: string;
  grupo?: number;
  supervisor?: number;
  representante?: number;
  /** Open card of the side panel; `parte` is one of the lines of "Vendas do mês". */
  detalhe?: ManagementDetailCard;
  parte?: ManagementDetailCard;
  detalheGrupo?: number;
  detalheVendedor?: number;
  /** Filters of the "Produtos" tab. */
  periodo?: PeriodAddress;
  produtoGrupo?: number;
  produtoSubgrupo?: number;
  produtoVendedor?: number;
  cliente?: number;
  /** Order loaded in the simulator. */
  pedido?: string;
}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

export function parseManagementSearch(search: Record<string, unknown>): ManagementSearch {
  return compact({
    aba: typeof search.aba === "string" && TABS.includes(search.aba) ? (search.aba as ManagementTab) : undefined,
    uf: text(search.uf),
    cidade: text(search.cidade),
    bairro: text(search.bairro),
    mes: typeof search.mes === "string" && MONTH_KEY.test(search.mes) ? search.mes : undefined,
    grupo: asInt(search.grupo, 0),
    supervisor: asInt(search.supervisor, 0),
    representante: asInt(search.representante, 0),
    detalhe: detailCard(search.detalhe),
    parte: detailCard(search.parte),
    detalheGrupo: asInt(search.detalheGrupo, 0),
    detalheVendedor: asInt(search.detalheVendedor, 0),
    periodo: periodAddress(search.periodo),
    produtoGrupo: asInt(search.produtoGrupo, 0),
    produtoSubgrupo: asInt(search.produtoSubgrupo, 0),
    produtoVendedor: asInt(search.produtoVendedor, 0),
    cliente: asInt(search.cliente, 0),
    pedido: typeof search.pedido === "string" && UUID.test(search.pedido) ? search.pedido : undefined,
  });
}

/** Query of the "Produtos" tab, shared by the table, the export and the class cards' detail. */
export function productsParams(search: ManagementSearch, month: string) {
  return compact({
    month,
    period: periodOf(search.periodo),
    productGroup: search.produtoGrupo,
    productSubgroup: search.produtoSubgrupo,
    seller: search.produtoVendedor,
    customer: search.cliente,
  });
}

export function managementProductsQueryOptions(api: ApiClient, params: ReturnType<typeof productsParams>) {
  return queryOptions({
    queryKey: ["management", "products", params] as const,
    queryFn: () => callApi(() => api.GET("/management/products", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

/** `version` only keys the cache: a saved order is read again. */
export function orderCommissionQueryOptions(api: ApiClient, id: string, version?: number) {
  return queryOptions({
    queryKey: ["management", "order-commission", id, version ?? null] as const,
    queryFn: () => callApi(() => api.GET("/management/orders/{id}/commission", { params: { path: { id } } })),
  });
}

export interface ManagementMonthParams {
  month?: string;
  group?: number;
  supervisor?: number;
}

export function managementMonthQueryOptions(api: ApiClient, params: ManagementMonthParams) {
  return queryOptions({
    queryKey: ["management", "month", params] as const,
    queryFn: () => callApi(() => api.GET("/management/month", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
}

export function managementSellerQueryOptions(api: ApiClient, sellerCode: number, month: string) {
  return queryOptions({
    queryKey: ["management", "seller", sellerCode, month] as const,
    queryFn: () => callApi(() => api.GET("/management/sellers/{sellerCode}", { params: { path: { sellerCode }, query: { month } } })),
  });
}

export const NONE = "—";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

const monthIndex = (key: string): number => Number(key.slice(5, 7)) - 1;

/** "2026-11" -> "novembro". */
export const monthName = (key: string): string => MONTHS[monthIndex(key)] ?? key;

/** 1 -> "Janeiro". */
export function monthTitle(month: number): string {
  const name = MONTHS[month - 1] ?? String(month);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** 1 -> "Jan". */
export const monthShortTitle = (month: number): string => monthTitle(month).slice(0, 3);

/** "2026-11" -> "Novembro de 2026". */
export const monthOptionLabel = (key: string): string => `${monthTitle(monthIndex(key) + 1)} de ${key.slice(0, 4)}`;

export const previousMonthName = (key: string): string => MONTHS[(monthIndex(key) + 11) % 12] ?? key;

/** "2026-11-30" -> "30/11". */
export const dayMonth = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** Sub line of a comparison: "contra jun a ago". */
export function againstMonths(from: string, to: string): string {
  const short = (key: string) => monthName(key).slice(0, 3);
  return from === to ? `contra ${short(from)}` : `contra ${short(from)} a ${short(to)}`;
}

export const isZeroAmount = (value: string): boolean => /^-?0+(\.0+)?$/.test(value);

const twoDecimals = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const noDecimals = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Table cell ("Valores em R$"): "1.234,50"; zero or missing is "—". */
export function amountCell(value: string | null): string {
  if (value === null || !isDecimalString(value) || isZeroAmount(value)) return NONE;
  return twoDecimals.format(value as Intl.StringNumericLiteral);
}

/** Product list: whole reais, "28.400". */
export function wholeAmount(value: string): string {
  return isDecimalString(value) ? noDecimals.format(value as Intl.StringNumericLiteral) : NONE;
}

/** "345123.45" -> "345" (thousands). The exponent keeps the division exact inside `Intl`. */
export function thousands(value: string): string {
  return isDecimalString(value) ? noDecimals.format(`${value}E-3` as Intl.StringNumericLiteral) : NONE;
}

const oneDecimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Summarized value: "R$ 1,27M", "R$ 533K", "R$ 4,5K", "R$ 870"; nothing is "—". M = million, K = thousand, everywhere.
 * The exponent keeps the division exact inside `Intl`.
 */
export function shortMoney(value: string): string {
  const size = Number(value);
  const scaled = (format: Intl.NumberFormat, exponent: number) => format.format(`${value}E-${exponent}` as Intl.StringNumericLiteral);
  if (!(size > 0)) return NONE;
  if (size >= 1_000_000) return `R$ ${scaled(twoDecimals, 6)}M`;
  if (size >= 10_000) return `R$ ${scaled(noDecimals, 3)}K`;
  if (size >= 1000) return `R$ ${scaled(oneDecimal, 3)}K`;
  return `R$ ${scaled(noDecimals, 0)}`;
}

export const money = (value: string | null): string => formatMoney(value);
export const percent = (value: string | null): string => formatPercent(value);

/** "10.00" -> "10", "10.10" -> "10,1". Trims text only. */
export const plainDecimal = (value: string): string => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "").replace(".", ",");
/** A percent as registered, without rounding: "15.46" -> "15,46%". */
export const ratePercent = (value: string | null): string => (value === null ? "—" : `${plainDecimal(value)}%`);

/** "1.234,50" or "1234,5" -> "1234.50" / "1234.5"; null when it is not a positive-or-zero amount. Text only, no arithmetic. */
export function parseAmountText(text: string): string | null {
  const trimmed = text.trim().replace(/^R\$\s*/, "");
  if (!/^(\d{1,3}(\.\d{3})+|\d{1,15})(,\d{1,6})?$/.test(trimmed)) return null;
  return trimmed.replace(/\./g, "").replace(",", ".");
}

/** "12,5" or "12,5%" -> "12.5", 0 to 100; empty is "0"; null when invalid. */
export function parsePercentText(text: string): string | null {
  const trimmed = text.trim().replace(/\s*%$/, "");
  if (trimmed === "") return "0";
  if (!/^\d{1,3}(,\d{1,6})?$/.test(trimmed)) return null;
  const value = trimmed.replace(",", ".");
  return Number(value) <= 100 ? value : null;
}

/** Percent text as a drawing width, 0-100. */
export function barWidth(value: string | null): number {
  const number = value === null ? 0 : Number(value);
  return Number.isFinite(number) ? Math.min(100, Math.max(0, number)) : 0;
}

export type AttainmentTone = "bad" | "warn" | "good";

/** Under 80% is red, 80% to under 100% amber, 100% or more green. */
export function attainmentTone(value: string): AttainmentTone {
  const number = Number(value);
  if (number >= 100) return "good";
  return number >= 80 ? "warn" : "bad";
}

export const reachedGoal = (value: string | null): boolean => value !== null && Number(value) >= 100;

export function bySalesDescending(rows: readonly ManagementSellerRow[]): ManagementSellerRow[] {
  return [...rows].sort((a, b) => Number(b.figures.monthSales) - Number(a.figures.monthSales));
}

const NICE_STEPS = [1, 2, 2.5, 4, 5, 10];

/** Step of a four-interval axis that covers `max` (reais), at least one thousand. */
export function axisStep(max: number): number {
  const raw = Math.max(max / 4, 1000);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return (NICE_STEPS.find((step) => step * magnitude >= raw) ?? 10) * magnitude;
}
