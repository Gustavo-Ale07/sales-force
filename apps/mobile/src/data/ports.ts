import type { ApiSchema } from "@salesforce/contracts/client";
import type { ProductGroupTree } from "./group-cascade";
import type { PricesOrigin } from "./prices-origin";

/** Wire shapes: the generated OpenAPI types are the source of truth for what the API returns (STACK-4). */
export type CustomerListItem = ApiSchema<"CustomerListItem"> & {
  /**
   * Present only on a customer registered on this device that the ERP has not mirrored yet. Its `code` is a negative local one until
   * the Sankhya code arrives (then the real one); it has no price table or credit data. Never delivered by the API.
   */
  readonly pending?: {
    readonly clientRequestId: string;
    readonly state: "queued" | "sending" | "awaiting_erp" | "confirmed" | "rejected";
    /** Short reason of a refusal (`state === "rejected"`), shown on the row. */
    readonly rejectionReason?: string | null;
    /** Saved without a seller (manager/admin): the ficha asks for one, then it is sent. */
    readonly needsSeller: boolean;
  };
};
/**
 * List price as the typed client delivers it. openapi-fetch's `Readable` helper drops properties typed exactly
 * `null` (`noPriceReason` on priced/zero, `unitPrice` on none), so response types lack them although the server
 * sends them (the same known contract-typing gap the web app works around in `price-types.ts`).
 */
export type ListPriceContext =
  | { state: "priced" | "zero"; unitPrice: string; tableCode: number; versionId: number }
  | { state: "none"; tableCode: number | null; versionId: number | null; noPriceReason: ApiSchema<"NoPriceReason"> };

export type ProductListItem = Omit<ApiSchema<"ProductListItem">, "listPrice"> & { listPrice: ListPriceContext };

/**
 * Repository ports: the only way screens read business data.
 *
 * Today the only adapters are online (`remote-repositories.ts`, the scoped read endpoints). When spike S7
 * (V-09) selects the encrypted local database (MOB-2), a local adapter reads `packages/mobile-db` behind the
 * same ports, and the sync engine (Round 5, still PROPOSED) fills it. Screens do not change. Nothing here may
 * carry cost or margin (P-20).
 */
export interface PageRequest {
  /** Free-text filter typed by the user; empty means "no filter". */
  readonly search: string;
  readonly page: number;
  readonly pageSize: number;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
}

export type CustomerDetail = ApiSchema<"CustomerDetail">;
export type CustomerFinancial = ApiSchema<"CustomerFinancial">;

/** Same meaning as the API query. There is no status filter: the Force lists only active, unblocked customers (D-AQ). */
export interface CustomerFilters {
  /** One or more sellers (multi-select); the device cache matches any of them. Absent/empty = every seller. */
  readonly sellerCodes?: readonly number[];
  readonly hasPriceTable?: boolean;
  /** Name order, "desc" = Z-A. Honored by the device cache only (the API has no sort). Absent = A-Z. */
  readonly sort?: "asc" | "desc";
}

export interface CustomerPageRequest extends PageRequest {
  readonly filters?: CustomerFilters;
  /** Zero-based row the list starts from (alphabetical jump). Only repositories that implement `letters` honor it. */
  readonly startAt?: number;
}

export interface CustomerLetter {
  /** `#` groups names that do not start with a letter. */
  readonly letter: string;
  readonly count: number;
  readonly offset: number;
}

export interface CustomerSellerOption {
  readonly code: number;
  readonly name: string | null;
  readonly count: number;
}

export interface CustomerRepository {
  list(request: CustomerPageRequest): Promise<Page<CustomerListItem>>;
  /** Detail fields that are not in the list item (price table name, credit limit when configured). Online only. */
  get?(code: number): Promise<CustomerDetail>;
  /** Open titles and credit information as the server delivers them (read-only, informational). `null` = the installation does not show the financial area (404). Online only. */
  financial?(code: number): Promise<CustomerFinancial | null>;
  /** Alphabetical index of the searched/filtered list. Only where it can run in the local database. */
  letters?(request: Pick<CustomerPageRequest, "search" | "filters">): Promise<readonly CustomerLetter[]>;
  /** The customer as stored on this device (registry data included), `null` when absent. Only where a local cache exists. */
  cached?(code: number): Promise<CustomerListItem | null>;
  /** Sellers present in the portfolio available on this device (for the seller filter). */
  sellers?(): Promise<readonly CustomerSellerOption[]>;
}

/** Catalog filters, available only where they can run in the local database (`groups` present). */
export interface ProductFilters {
  /** Codes the list matches: the subtree of the deepest cascade level chosen (`[0]` = Sem grupo). Empty/absent = Todos. */
  readonly groupCodes?: readonly number[];
  /** The cascade selection (Grupo, Subgrupo, Linha) the codes came from; UI state, not sent to the repository's query. */
  readonly groupPath?: readonly number[];
  /** Groups and subgroups ticked in the filter sheet (UI state; `groupCodes` is what the query uses). */
  readonly groups?: readonly number[];
  readonly subgroups?: readonly number[];
}

export interface ProductPageRequest extends PageRequest {
  readonly filters?: ProductFilters;
  /**
   * The order customer: the catalog shows only products with a price above zero in this customer's price table (no table =
   * the catalog reference table). Absent = the catalog without a customer (reference table).
   */
  readonly customerCode?: number;
}

export interface ProductRepository {
  list(request: ProductPageRequest): Promise<Page<ProductListItem>>;
  /**
   * Group tree of the catalog on this device (Grupo > Subgrupo > Linha; flat when `hierarchical` is false). Only where the local
   * cache can compute it: its presence turns the group filter on.
   */
  groupTree?(): Promise<ProductGroupTree>;
  /** Where the prices of the list come from (table, name, kind) for this order customer; `null` when the device does not know it. */
  pricesOrigin?(customerCode?: number): Promise<PricesOrigin | null>;
  /**
   * A single product by code, detail fields included. Used to resolve the catalog group (`groupCode`/`groupName`)
   * of a cart line reopened from a saved draft (`lineFromOrderItem`), which does not carry it — mirrors
   * `apps/web`'s `productQueryOptions` lookup used by `GroupDiscountDialog` (MOB-4a).
   */
  get(code: number): Promise<ProductListItem>;
}

export type OrderEntryConfiguration = ApiSchema<"OrderEntryConfiguration">;
export type OrderDetail = ApiSchema<"OrderDetail">;
export type OrderItem = ApiSchema<"OrderItemDetail">;
export type CreateOrderRequest = ApiSchema<"CreateOrderRequest">;
export type ConvertQuoteRequest = ApiSchema<"ConvertQuoteRequest">;
export type DuplicateAsOrderRequest =ApiSchema<"DuplicateAsOrderRequest">;
/** `{ order, skippedLines }`: lines the server could not carry over are reported, never priced by guess. */
export type DuplicateAsOrderResult = ApiSchema<"RepeatLastOrderResponse">;
export type Carrier = ApiSchema<"Carrier">;
export type ReplaceOrderRequest = ApiSchema<"ReplaceOrderRequest">;
export type EditOrderRequest = ApiSchema<"EditOrderRequest">;

/**
 * Online-only draft order writes (MOB-4). Save always goes to the server; there is no local outbox in this
 * slice (MOB-2/V-09 still gates `packages/mobile-db`). Prices, totals and validation are always server-side.
 *
 * `replace` mirrors the web app's `PUT /orders/{id}` usage exactly: optimistic concurrency via
 * `expectedVersion`, no separate client-generated idempotency key (a stale retry surfaces `version_conflict`,
 * same as web). `get` reopens a previously-saved draft (its own version and lines) for editing.
 */
export interface OrderRepository {
  getEntryConfiguration(): Promise<OrderEntryConfiguration>;
  create(request: CreateOrderRequest): Promise<OrderDetail>;
  get(id: string): Promise<OrderDetail>;
  replace(id: string, request: ReplaceOrderRequest): Promise<OrderDetail>;
  /** `POST /orders/{id}/edit` (EDIT-1): edits an order already sent to Sankhya. ONLINE only (the server reads the ERP live); never queued offline. */
  edit(id: string, request: EditOrderRequest): Promise<OrderDetail>;
  /** `POST /orders/{id}/duplicate-as-order` (D-B): a new draft with the default order TOP from a quotation. Online only. */
  duplicateAsOrder(id: string, request: DuplicateAsOrderRequest): Promise<DuplicateAsOrderResult>;
  /** `POST /orders/{id}/convert`: turns a quotation into an order under the chosen operation. Online only. */
  convert(id: string, request: ConvertQuoteRequest): Promise<OrderDetail>;
  /** Active carriers (`GET /carriers`, D-C), ordered by name. Offline-first adapters answer from the last list they stored. */
  listCarriers(): Promise<readonly Carrier[]>;
  /** `DELETE /orders/{id}`: deletes a draft the device had sent (the server refuses anything with a Sankhya number). Online only. */
  remove(id: string): Promise<void>;
}

export type ShareLinkView = ApiSchema<"ShareLinkView">;
export type ShareLinkState = ApiSchema<"ShareLinkState">;

/**
 * "Enviar para o cliente" (SHARE-1), online only. `create` returns the one-use `path` (`/p/<token>`) ONCE: the token is held in memory
 * only until the share sheet opens and is never logged, stored or put in an error. The list never carries it.
 */
export interface ShareLinkRepository {
  create(customerCode: number, kind?: "usual"): Promise<{ readonly link: ShareLinkView; readonly path: string }>;
  /** "Mandar itens de sempre": whether the customer has the order history for it. Online read. */
  usualAvailable(customerCode: number): Promise<boolean>;
  list(customerCode: number): Promise<readonly ShareLinkView[]>;
  revoke(id: string): Promise<ShareLinkView>;
}

export interface Repositories {
  readonly customers: CustomerRepository;
  readonly products: ProductRepository;
  readonly orders: OrderRepository;
}
