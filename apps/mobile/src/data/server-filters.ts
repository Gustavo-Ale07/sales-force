import { callApi, type ApiClient } from "./api";

/**
 * Filters only the server can answer (PAR-1 with the site): Clientes by Situação, Vendas and Grupo; Vendas by Empresa and Ordem de
 * carga. They exist only with internet: offline the screens hide them and never apply a previously chosen one.
 */
export type CustomerSituation = "overdue" | "current" | "no_seller";
export type CustomerPurchase = "bought" | "not_bought" | "idle_6m";

export interface CustomerServerFilters {
  readonly situations?: readonly CustomerSituation[];
  readonly purchase?: CustomerPurchase;
  /** `YYYY-MM-DD`; both required for `bought` / `not_bought`. */
  readonly purchaseFrom?: string | null;
  readonly purchaseTo?: string | null;
  readonly groupCodes?: readonly number[];
}

export interface SalesServerFilters {
  readonly companyCodes?: readonly number[];
  readonly loadOrderFrom?: number;
  readonly loadOrderTo?: number;
}

type Named = readonly { readonly code: number; readonly name: string }[];

export interface ServerFiltersPort {
  /** `showsOverdue`: the installation shows overdue titles, so the two situations about them are offered. */
  customerOptions(): Promise<{ readonly groups: Named; readonly showsOverdue: boolean }>;
  orderOptions(): Promise<{ readonly companies: Named }>;
  /** Codes of every customer (in the caller's scope) matching the filters. */
  customerCodes(filters: CustomerServerFilters): Promise<ReadonlySet<number>>;
  /** Server ids of every order (in the caller's scope) matching the filters. */
  orderIds(filters: SalesServerFilters): Promise<ReadonlySet<string>>;
}

/** The purchase mode with the period it needs; a period mode without a valid period is no filter (as on the site). */
export function purchaseFilterOf(filters: CustomerServerFilters): { purchase?: CustomerPurchase; purchaseFrom?: string; purchaseTo?: string } {
  const { purchase, purchaseFrom: from, purchaseTo: to } = filters;
  if (purchase === "idle_6m") return { purchase };
  return purchase !== undefined && from != null && to != null && from <= to ? { purchase, purchaseFrom: from, purchaseTo: to } : {};
}

export function countCustomerServerFilters(filters: CustomerServerFilters): number {
  return ((filters.situations?.length ?? 0) > 0 ? 1 : 0) + (purchaseFilterOf(filters).purchase === undefined ? 0 : 1) + ((filters.groupCodes?.length ?? 0) > 0 ? 1 : 0);
}

export function countSalesServerFilters(filters: SalesServerFilters): number {
  return ((filters.companyCodes?.length ?? 0) > 0 ? 1 : 0) + (filters.loadOrderFrom !== undefined || filters.loadOrderTo !== undefined ? 1 : 0);
}

const PAGE_SIZE = 100;

async function everyPage<T>(read: (page: number) => Promise<{ readonly items: readonly T[]; readonly total: number }>): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; ; page += 1) {
    const body = await read(page);
    all.push(...body.items);
    if (body.items.length === 0 || all.length >= body.total) return all;
  }
}

export function createServerFiltersPort(api: ApiClient): ServerFiltersPort {
  return {
    async customerOptions() {
      const [options, configuration] = await Promise.all([
        callApi(() => api.GET("/customers/filter-options")),
        // Without the configuration the overdue situations are simply not offered.
        callApi(() => api.GET("/configuration")).catch(() => null),
      ]);
      const financial = configuration?.configuration?.financial;
      return { groups: options.groups, showsOverdue: financial?.showFinancialArea === true && financial.overdueTitles === true };
    },
    async orderOptions() {
      const options = await callApi(() => api.GET("/orders/filter-options"));
      return { companies: options.companies };
    },
    async customerCodes(filters) {
      const situations = filters.situations ?? [];
      const groups = filters.groupCodes ?? [];
      const items = await everyPage((page) =>
        callApi(() =>
          api.GET("/customers", {
            params: {
              query: {
                page,
                pageSize: PAGE_SIZE,
                ...(situations.length > 0 ? { situations: situations.join(",") } : {}),
                ...purchaseFilterOf(filters),
                ...(groups.length > 0 ? { groupCodes: groups.join(",") } : {}),
              },
            },
          }),
        ),
      );
      return new Set(items.map((item) => item.code));
    },
    async orderIds(filters) {
      const companies = filters.companyCodes ?? [];
      const items = await everyPage((page) =>
        callApi(() =>
          api.GET("/orders", {
            params: {
              query: {
                page,
                pageSize: PAGE_SIZE,
                ...(companies.length > 0 ? { companyCodes: companies.join(",") } : {}),
                ...(filters.loadOrderFrom === undefined ? {} : { loadOrderFrom: filters.loadOrderFrom }),
                ...(filters.loadOrderTo === undefined ? {} : { loadOrderTo: filters.loadOrderTo }),
              },
            },
          }),
        ),
      );
      return new Set(items.map((item) => item.id));
    },
  };
}
