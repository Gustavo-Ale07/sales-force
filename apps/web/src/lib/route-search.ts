import type { ApiSchema } from "@salesforce/contracts/client";
import { asAmount, asDate, asInt, asIntList, asOneOf, asOneOfList, asPageSize, asString, compact } from "./search-params";

/**
 * URL search parameters of the list screens. Kept apart from the screens so the router can validate the
 * URL without loading a screen: the screens are lazy chunks.
 */
export interface CustomersSearch {
  search?: string;
  sellerCode?: number;
  /** Several sellers (2 or more); one seller stays in sellerCode. */
  sellerCodes?: number[];
  /** Purchase segment card (also a filter). */
  segment?: (typeof CUSTOMER_SEGMENTS)[number];
  personType?: "F" | "J";
  state?: string;
  city?: string;
  financial?: "overdue";
  /** Situação (overdue title, up to date, no seller), several at once. */
  situations?: (typeof CUSTOMER_SITUATIONS)[number][];
  /** Vendas: with / without a purchase in `purchaseFrom`..`purchaseTo`, or none in the last six months. */
  purchase?: (typeof CUSTOMER_PURCHASE_MODES)[number];
  purchaseFrom?: string;
  purchaseTo?: string;
  /** Group of the customer's seller, several at once. */
  groupCodes?: number[];
  /** Column filters of the header: code range, name contains. */
  codeFrom?: number;
  codeTo?: number;
  nameContains?: string;
  hasPriceTable?: "true" | "false";
  /** A-Z index: initial letter of the name (`A`-`Z`, or `#` for any other start). */
  initial?: string;
  sort?: ApiSchema<"CustomerSort">;
  page?: number;
  pageSize?: number;
}

/** Seller filter of a URL: one seller as sellerCode, two or more as sellerCodes. */
export function sellersOf(raw: Record<string, unknown>): { sellerCode?: number; sellerCodes?: number[] } {
  const list = asIntList(raw.sellerCodes, 50);
  const codes = list ?? (asInt(raw.sellerCode, 0) === undefined ? undefined : [asInt(raw.sellerCode, 0) as number]);
  if (codes === undefined) return {};
  return codes.length > 1 ? { sellerCodes: codes } : { sellerCode: codes[0] as number };
}

/** Selected sellers of a search, as a list (empty = no seller filter). */
export function sellerListOf(search: { sellerCode?: number; sellerCodes?: number[] }): number[] {
  return search.sellerCodes ?? (search.sellerCode === undefined ? [] : [search.sellerCode]);
}

/** API query of the seller filter: one seller as sellerCode, several as the comma list sellerCodes. */
export function sellerQueryOf(search: { sellerCode?: number; sellerCodes?: number[] }): { sellerCode?: number; sellerCodes?: string } {
  const list = sellerListOf(search);
  return list.length === 0 ? {} : list.length === 1 ? { sellerCode: list[0] as number } : { sellerCodes: list.join(",") };
}

export const CUSTOMER_SEGMENTS = ["month", "week", "today", "no_orders_30d", "never"] as const;
export const CUSTOMER_SORTS = ["name", "-name", "code", "-code"] as const;
export const CUSTOMER_SITUATIONS = ["overdue", "current", "no_seller"] as const;
export const CUSTOMER_PURCHASE_MODES = ["bought", "not_bought", "idle_6m"] as const;

/** The purchase filter needs its period (except "sem compra há mais de 6 meses", which has none); an incomplete one is dropped. */
export function purchaseOf(raw: Record<string, unknown>): Pick<CustomersSearch, "purchase" | "purchaseFrom" | "purchaseTo"> {
  const purchase = asOneOf(raw.purchase, CUSTOMER_PURCHASE_MODES);
  if (purchase === "idle_6m") return { purchase };
  const from = asDate(raw.purchaseFrom);
  const to = asDate(raw.purchaseTo);
  return purchase !== undefined && from !== undefined && to !== undefined && from <= to ? { purchase, purchaseFrom: from, purchaseTo: to } : {};
}

export function parseCustomersSearch(raw: Record<string, unknown>): CustomersSearch {
  const page = asInt(raw.page, 1);
  const pageSize = asPageSize(raw.pageSize);
  return compact({
    search: asString(raw.search),
    ...sellersOf(raw),
    segment: asOneOf(raw.segment, CUSTOMER_SEGMENTS),
    personType: asOneOf(raw.personType, ["F", "J"] as const),
    state: typeof raw.state === "string" && /^[A-Za-z]{2}$/.test(raw.state) ? raw.state.toUpperCase() : undefined,
    city: asString(raw.city, 80),
    financial: asOneOf(raw.financial, ["overdue"] as const),
    situations: asOneOfList(raw.situations, CUSTOMER_SITUATIONS),
    ...purchaseOf(raw),
    groupCodes: asIntList(raw.groupCodes, 50),
    codeFrom: asInt(raw.codeFrom, 0),
    codeTo: asInt(raw.codeTo, 0),
    nameContains: asString(raw.nameContains),
    hasPriceTable: asOneOf(raw.hasPriceTable === true ? "true" : raw.hasPriceTable === false ? "false" : raw.hasPriceTable, ["true", "false"] as const),
    initial: typeof raw.initial === "string" && /^[A-Z#]$/.test(raw.initial) ? raw.initial : undefined,
    sort: asOneOf(raw.sort, CUSTOMER_SORTS),
    page: page !== undefined && page > 1 ? page : undefined,
    pageSize: pageSize !== 25 ? pageSize : undefined,
  });
}

export interface OrdersSearch {
  search?: string;
  /** Delivery statuses ("Não enviados"), several allowed; the legacy `status` link param is read into it. */
  statuses?: ApiSchema<"OrderStatus">[];
  /** Sales tab: `sent` (Enviados), `unsent` (Não enviados) or, when absent, every order (Todos). */
  group?: "sent" | "unsent";
  customerCode?: number;
  /** Seller filter of Vendas (manager and admin; owner 2026-12-03): one seller as sellerCode, two or more as sellerCodes. */
  sellerCode?: number;
  sellerCodes?: number[];
  /** Stages in Sankhya ("Enviados"), several allowed; applied by the API (`stages`), so total and pagination follow it. The legacy `stage` link param is read into it. */
  stages?: (typeof ORDER_STAGE_FILTERS)[number][];
  /** Period, inclusive, as `YYYY-MM-DD` calendar dates. */
  from?: string;
  to?: string;
  /** `all`: the user explicitly chose "Todo o período"; without it, a list opened with no period decision starts on today. */
  period?: "all";
  /** Date the period applies to; the creation date when absent. */
  dateField?: ApiSchema<"OrderDateField">;
  /** Codes of the products the orders must contain. */
  products?: number[];
  /** How several products combine; "any" when absent. */
  productMatch?: ApiSchema<"OrderProductMatch">;
  /** Text of a product description (or code) that a line of the order must contain. */
  productSearch?: string;
  /** Type: orçamento or pedido de venda. */
  kind?: "quote" | "order";
  /** Exact ERP order number and invoice number. */
  orderNumber?: number;
  invoiceNumber?: number;
  /** Operations (by name in the screen) and companies of the order. */
  topCodes?: number[];
  companyCodes?: number[];
  /** Column filters of the header, applied by the API: ranges of the order number, load order and total; customer name contains. */
  orderNumberFrom?: number;
  orderNumberTo?: number;
  loadOrderFrom?: number;
  loadOrderTo?: number;
  totalFrom?: string;
  totalTo?: string;
  customerName?: string;
  sort?: ApiSchema<"OrderSort">;
  page?: number;
  pageSize?: number;
}

export const ORDER_STATUSES = ["draft", "awaiting_approval", "approved", "approval_rejected", "queued", "sent", "rejected", "unknown"] as const;
export const ORDER_STAGE_FILTERS = ["sent_to_force", "send_error", "quotation", "received", "in_review", "financial_check", "in_dispatch", "in_invoicing", "invoiced", "barred", "awaiting_release"] as const;
/** Statuses a not-yet-sent order can be in (tab "Não enviados"); the other two belong to "Enviados". */
export const UNSENT_ORDER_STATUSES = ["draft", "awaiting_approval", "approved", "approval_rejected", "queued", "rejected", "unknown"] as const;
/** Stages that only exist for an order that already reached Sankhya ("Enviados"); the two delivery stages belong to "Não enviados". */
/** "Aguardando liberação" (owner 2026-12-03) comes first: it is not a stage but every order with a pending release line; the menu item that listed them was removed. */
export const SENT_ORDER_STAGES = ["awaiting_release" as const, ...ORDER_STAGE_FILTERS.filter((stage) => stage !== "sent_to_force" && stage !== "send_error" && stage !== "awaiting_release")];
export const MAX_ORDER_PRODUCTS = 20;
export const ORDER_DATE_FIELDS = ["createdAt", "updatedAt"] as const;
export const ORDER_PRODUCT_MATCHES = ["any", "all"] as const;
export const ORDER_SORTS = ["updatedAt", "-updatedAt", "draftNumber", "-draftNumber", "nunota", "-nunota", "customer", "-customer", "createdAt", "-createdAt", "stage", "-stage"] as const;

export function parseOrdersSearch(raw: Record<string, unknown>): OrdersSearch {
  const page = asInt(raw.page, 1);
  const pageSize = asPageSize(raw.pageSize);
  const from = asDate(raw.from);
  const to = asDate(raw.to);
  const products = asIntList(raw.products, MAX_ORDER_PRODUCTS);
  const dateField = asOneOf(raw.dateField, ORDER_DATE_FIELDS);
  const productMatch = asOneOf(raw.productMatch, ORDER_PRODUCT_MATCHES);
  // Older links carry one `status`/`stage`; they are read as a one-item list.
  const statuses = asOneOfList(raw.statuses ?? raw.status, ORDER_STATUSES);
  const stages = asOneOfList(raw.stages ?? raw.stage, ORDER_STAGE_FILTERS);
  // A link that names a sent status or a Sankhya stage lands on "Enviados"; one that names a not-sent status (or delivery stage)
  // or `group=unsent` on "Não enviados", as before; otherwise "Todos".
  const sent =
    raw.group === "sent" ||
    (statuses !== undefined && statuses.some((status) => !(UNSENT_ORDER_STATUSES as readonly string[]).includes(status))) ||
    (stages !== undefined && stages.some((stage) => stage !== "sent_to_force" && stage !== "send_error"));
  const unsent = raw.group === "unsent" || statuses !== undefined || stages !== undefined;
  return compact({
    search: asString(raw.search),
    group: sent ? ("sent" as const) : unsent ? ("unsent" as const) : undefined,
    statuses,
    customerCode: asInt(raw.customerCode, 0),
    ...sellersOf(raw),
    stages,
    from,
    // An inverted period would be rejected by the API: keep the start and drop the impossible end.
    to: from !== undefined && to !== undefined && to < from ? undefined : to,
    // The marker only means something while no dates are in the URL.
    period: raw.period === "all" && from === undefined && to === undefined ? ("all" as const) : undefined,
    // Defaults stay out of the URL; the choices only mean something next to what they qualify.
    dateField: dateField !== undefined && dateField !== "createdAt" && (from !== undefined || to !== undefined) ? dateField : undefined,
    products,
    productMatch: productMatch === "all" && products !== undefined && products.length > 1 ? productMatch : undefined,
    productSearch: asString(raw.productSearch),
    kind: asOneOf(raw.kind, ["quote", "order"] as const),
    orderNumber: asInt(raw.orderNumber, 0),
    invoiceNumber: asInt(raw.invoiceNumber, 0),
    topCodes: asIntList(raw.topCodes, 50),
    companyCodes: asIntList(raw.companyCodes, 50),
    orderNumberFrom: asInt(raw.orderNumberFrom, 0),
    orderNumberTo: asInt(raw.orderNumberTo, 0),
    loadOrderFrom: asInt(raw.loadOrderFrom, 0),
    loadOrderTo: asInt(raw.loadOrderTo, 0),
    totalFrom: asAmount(raw.totalFrom),
    totalTo: asAmount(raw.totalTo),
    customerName: asString(raw.customerName),
    sort: asOneOf(raw.sort, ORDER_SORTS),
    page: page !== undefined && page > 1 ? page : undefined,
    pageSize: pageSize !== 25 ? pageSize : undefined,
  });
}

/**
 * Vendas opens on today (owner 2026-12-14) when the address carries no period decision (`from`, `to`, `period=all`) and no
 * filter from a link (customer, status, stage, search, seller, product, tab); those links keep showing every period.
 */
export function ordersNeedDefaultPeriod(params: OrdersSearch): boolean {
  return (
    params.from === undefined &&
    params.to === undefined &&
    params.period === undefined &&
    params.search === undefined &&
    params.group === undefined &&
    params.statuses === undefined &&
    params.stages === undefined &&
    params.customerCode === undefined &&
    params.sellerCode === undefined &&
    params.sellerCodes === undefined &&
    params.products === undefined &&
    params.productSearch === undefined &&
    params.kind === undefined &&
    params.orderNumber === undefined &&
    params.invoiceNumber === undefined
  );
}

export interface ProductsSearch {
  search?: string;
  /** One group (or `0` = "Sem grupo"); the form older links carry. */
  group?: number;
  /** Two or more groups (each with its descendants). */
  groups?: number[];
  customerCode?: number;
  sort?: ApiSchema<"ProductSort">;
  page?: number;
  pageSize?: number;
  /** Product open in the detail panel. */
  product?: number;
}

export interface ReleaseQueueSearch {
  sector?: string;
  sellerCode?: number;
  sellerCodes?: number[];
  page?: number;
  pageSize?: number;
}

export function parseReleaseQueueSearch(raw: Record<string, unknown>): ReleaseQueueSearch {
  const page = asInt(raw.page, 1);
  const pageSize = asPageSize(raw.pageSize);
  return compact({
    sector: asString(raw.sector, 60),
    ...sellersOf(raw),
    page: page !== undefined && page > 1 ? page : undefined,
    pageSize: pageSize !== 25 ? pageSize : undefined,
  });
}

export const MAX_PRODUCT_GROUPS = 50;
export const PRODUCT_SORTS =["description", "-description", "code", "-code"] as const;

export function parseProductsSearch(raw: Record<string, unknown>): ProductsSearch {
  const page = asInt(raw.page, 1);
  const pageSize = asPageSize(raw.pageSize);
  const groups = asIntList(raw.groups, MAX_PRODUCT_GROUPS);
  return compact({
    search: asString(raw.search),
    group: groups !== undefined && groups.length > 1 ? undefined : (groups?.[0] ?? asInt(raw.group, 0)),
    groups: groups !== undefined && groups.length > 1 ? groups : undefined,
    customerCode: asInt(raw.customerCode, 0),
    sort: asOneOf(raw.sort, PRODUCT_SORTS),
    page: page !== undefined && page > 1 ? page : undefined,
    pageSize: pageSize !== 25 ? pageSize : undefined,
    product: asInt(raw.product, 0),
  });
}
