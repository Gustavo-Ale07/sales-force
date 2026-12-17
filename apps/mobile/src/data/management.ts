import type {
  CommissionSimulation,
  CommissionSimulationRequest,
  ManagementCommission,
  ManagementCustomers,
  ManagementDetail,
  ManagementDetailQuery,
  ManagementMonth,
  ManagementOrderCommission,
  ManagementProducts,
  ManagementProductsQuery,
  ManagementRegions,
  ManagementSellerDetail,
  CommissionOutsideSellers,
  UpdateCommissionOutsideSellersRequest,
  DaysOff,
  ManagementOutlook,
  ManagementOverdue,
  ManagementRegionEvolution,
  SetDayOffRequest,
} from "@salesforce/contracts";
import { callApi, type ApiClient } from "./api";

/** Month (`YYYY-MM`, absent = current) and the "Filtro" choices. */
export interface ManagementFilter {
  readonly month?: string;
  readonly group?: number;
  readonly supervisor?: number;
}

/** Drill-down position of "Regiões": state, then city, then neighbourhood. */
export interface ManagementArea {
  readonly uf?: string;
  readonly city?: string;
  readonly neighborhood?: string;
}

/**
 * The manager's "Gestão" panel (`/management/*`). Online only and held in memory by the screen alone: never written to the
 * local database, secure store or any file, and never part of the sync (the server also refuses it to every other profile and
 * answers `no-store`; the app's tab is a convenience, not authorization).
 */
export interface ManagementPort {
  month(filter: ManagementFilter): Promise<ManagementMonth>;
  customers(filter: ManagementFilter): Promise<ManagementCustomers>;
  seller(sellerCode: number, month: string): Promise<ManagementSellerDetail>;
  regions(filter: ManagementFilter, area: ManagementArea): Promise<ManagementRegions>;
  commission(filter: ManagementFilter): Promise<ManagementCommission>;
  /** What adds up to one number card. */
  detail(query: ManagementDetailQuery): Promise<ManagementDetail>;
  /** ABC curve of the products. */
  products(query: ManagementProductsQuery): Promise<ManagementProducts>;
  /** Commission an order or quotation (server id) generates. */
  orderCommission(orderId: string): Promise<ManagementOrderCommission>;
  /** Commission scenarios; writes nothing. */
  simulate(request: CommissionSimulationRequest): Promise<CommissionSimulation>;
  /** Sellers whose commission is calculated outside the Force (manager reads and replaces the list). */
  outsideSellers(): Promise<CommissionOutsideSellers>;
  saveOutsideSellers(body: UpdateCommissionOutsideSellersRequest): Promise<CommissionOutsideSellers>;
  /** Where the month should close (month in progress only) and days from order to invoice. */
  outlook(filter: ManagementFilter): Promise<ManagementOutlook>;
  /** Customers past their own buying interval. */
  overdue(filter: ManagementFilter): Promise<ManagementOverdue>;
  /** One state month by month and day by day. */
  regionEvolution(filter: ManagementFilter, uf: string): Promise<ManagementRegionEvolution>;
  /** Days without work (holiday, vacation, half day); `kind: null` clears one. */
  daysOff(): Promise<DaysOff>;
  setDayOff(day: string, kind: SetDayOffRequest["kind"]): Promise<DaysOff>;
}

export function createManagementPort(api: ApiClient): ManagementPort {
  return {
    month: (filter) => callApi(() => api.GET("/management/month", { params: { query: { ...filter } } })),
    customers: (filter) => callApi(() => api.GET("/management/customers", { params: { query: { ...filter } } })),
    seller: (sellerCode, month) => callApi(() => api.GET("/management/sellers/{sellerCode}", { params: { path: { sellerCode }, query: { month } } })),
    regions: (filter, area) => callApi(() => api.GET("/management/regions", { params: { query: { ...filter, ...area } } })),
    commission: (filter) => callApi(() => api.GET("/management/commission", { params: { query: { ...filter } } })),
    detail: (query) => callApi(() => api.GET("/management/detail", { params: { query: { ...query } } })),
    products: (query) => callApi(() => api.GET("/management/products", { params: { query: { ...query } } })),
    orderCommission: (id) => callApi(() => api.GET("/management/orders/{id}/commission", { params: { path: { id } } })),
    simulate: (body) => callApi(() => api.POST("/management/commission/simulate", { body })),
    outsideSellers: () => callApi(() => api.GET("/force-config/commission-outside-sellers")),
    saveOutsideSellers: (body) => callApi(() => api.PUT("/force-config/commission-outside-sellers", { body })),
    outlook: (filter) => callApi(() => api.GET("/management/outlook", { params: { query: { ...filter } } })),
    overdue: (filter) => callApi(() => api.GET("/management/overdue", { params: { query: { ...filter } } })),
    regionEvolution: (filter, uf) => callApi(() => api.GET("/management/regions/evolution", { params: { query: { ...filter, uf } } })),
    daysOff: () => callApi(() => api.GET("/management/days-off", {})),
    setDayOff: (day, kind) => callApi(() => api.PUT("/management/days-off/{day}", { params: { path: { day } }, body: { kind } })),
  };
}
