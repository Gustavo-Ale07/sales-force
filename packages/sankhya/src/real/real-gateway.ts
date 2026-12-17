import type {
  Carrier,
  City,
  Neighborhood,
  Street,
  PostalCodeEntry,
  ForceConfig,
  ForceDiscountLimit,
  SellerGoal,
  PositivationOrder,
  SaleOrderTotal,
  Customer,
  InstallationConfiguration,
  ListPrice,
  PriceTable,
  PriceTableVersion,
  Product,
  ProductGroup,
} from '@salesforce/domain';
import { isReleaseLineDenied } from '@salesforce/domain';
import { assertSafeScope, type ReadScope } from '../read-scope.js';

/** D-V: columns of TGFPAR in the connected schema (names only). */
const CUSTOMER_COLUMN_DISCOVERY_SQL = "SELECT COLUMN_NAME FROM USER_TAB_COLUMNS WHERE TABLE_NAME = 'TGFPAR'";
import {
  MEDIA_CHUNK_BYTES,
  assertBytesOptions,
  assertSignaturesOptions,
  mediaChangedDuringRead,
  mediaFingerprint,
  mediaSampleOffsets,
  mediaSampleWidth,
  type ProductMediaSignature,
  type ReadProductMediaBytesOptions,
  type ReadProductMediaSignaturesOptions,
} from '../media.js';
import {
  assertUserPhotoBytesOptions,
  assertUserPhotoSignaturesOptions,
  userPhotoChangedDuringRead,
  type ReadUserPhotoBytesOptions,
  type ReadUserPhotoSignaturesOptions,
  type UserPhotoSignature,
} from '../user-photo.js';
import {
  UnavailableConfigurationSource,
  type ConfigurationSource,
} from '../configuration-source.js';
import {
  NotImplementedError,
  AmbiguousOriginError,
  GatewayConfigError,
  SankhyaGatewayError,
  classifyHttpFailure,
  parseRetryAfterMs,
} from '../errors.js';
import {
  READ_ENTITIES,
  type EnvironmentKind,
  type GatewayDescription,
  type ReadOptions,
  type SankhyaGateway,
  type Snapshot,
  ORDER_WRITE_NOT_ENABLED_MESSAGE,
} from '../gateway.js';
import {
  PARTNER_WRITE_NOT_ENABLED_MESSAGE,
  type EnsuredAddressEntry,
  type ErpPartnerRef,
  type PartnerCallOptions,
  type PartnerEditableFields,
  type PartnerUpdateRequest,
  type PartnerWriteRequest,
  type PartnerWriteResult,
} from '../write/partner-contract.js';
import {
  PARTNER_SAVE_RECORD_PATH,
  buildPartnerCreateRequestText,
  buildPartnerEditRequestText,
  documentCandidates,
  parsePartnerSaveResponse,
} from '../write/partner-wire.js';
import {
  NEIGHBORHOOD_LOOKUP_COLUMNS,
  REGISTRY_SAVE_RECORD_PATH,
  STREET_LOOKUP_COLUMNS,
  buildNeighborhoodCreateText,
  buildStreetCreateText,
  erpDate,
  neighborhoodLookupSql,
  neighborhoodName,
  parseRegistrySaveResponse,
  streetLookupSql,
  streetName,
} from '../write/registry-wire.js';
import { CUSTOMER_WRITE_DISABLED, type CustomerWriteSettings } from '../write/customer-write-config.js';
import { PROFILE_PHOTO_WRITE_DISABLED, type ProfilePhotoWriteSettings } from '../write/profile-photo-config.js';
import {
  PROFILE_PHOTO_WRITE_NOT_ENABLED_MESSAGE,
  type UserPhotoCallOptions,
  type UserPhotoWriteRequest,
} from '../write/profile-photo-contract.js';
import { USER_PHOTO_UPLOAD_PATH, USER_SAVE_RECORD_PATH, buildUserPhotoRequestText, buildUserPhotoUpload, parseUserPhotoResponse, parseUserPhotoUploadResponse } from '../write/profile-photo-wire.js';
import { decimalFromCell } from '../decimal.js';
import { validateExternalOrderSince, type ExternalOrder, type ExternalOrderItem, type ExternalOrderReadOptions } from '../external-orders.js';
import {
  validateSalesHistoryConfig,
  validateSaleOrderConfig,
  type SaleOrderReadOptions,
  type SalesHistoryCustomerProductRow,
  type SalesHistoryMonthlyRow,
  type SalesHistoryReadOptions,
} from '../sales-history.js';
import { ORDER_WRITE_DISABLED, isValidOriginField, type OrderWriteSettings } from '../write/order-write-config.js';
import { assertProductionWriteHost, assertSandboxHost } from '../write/host-allowlist.js';
import { INCLUIR_NOTA_PATH, buildIncluirNotaRequestText, parseIncluirNotaResponse } from '../write/incluir-nota.js';
import { CONFIRMAR_NOTA_PATH, buildConfirmarNotaRequestText, parseConfirmarNotaResponse } from '../write/confirmar-nota.js';
import type { ConfirmOrderResult } from '../write/confirmar-nota.js';
import { EXCLUIR_NOTAS_PATH, buildExcluirNotasRequestText, parseExcluirNotasResponse, type DeleteOrderResult } from '../write/excluir-notas.js';
import type {
  ErpOrderRef,
  IncludeOrderResult,
  OrderCallOptions,
  OrderWriteRequest,
  WrittenOrder,
  ErpOrderStatusReading,
  ErpOrderReleaseReading,
  ErpOrderStageReading,
  ErpOrderEditReading,
  ErpBillingItemReading,
  ErpBillingReading,
  ErpReleaseLineReading,
  WrittenOrderItem,
} from '../write/order-contract.js';
import { assertBaseUrlAllowed, assertRequestUrlAllowed } from './host-guard.js';
import type { ConfigQueryResult, ConfigurationFacts, GeneralParametersRow } from '../configuration-facts.js';
import {
  CONFIG_QUERIES,
  Q1_COLUMN_DISCOVERY_COLUMNS,
  Q1_COLUMN_DISCOVERY_SQL,
  buildQ1,
  type ConfigQueryDef,
} from './configuration-queries.js';
import {
  CUSTOMER_SPEC,
  customerSpec,
  PRODUCT_GROUP_SPEC,
  listPriceSpec,
  priceTableSpec,
  priceTableVersionSpec,
  PRODUCT_MEDIA_CHUNK_COLUMNS,
  PRODUCT_MEDIA_LENGTH_COLUMNS,
  PRODUCT_MEDIA_SIGNATURE_COLUMNS,
  USER_PHOTO_CHUNK_COLUMNS,
  USER_PHOTO_LENGTH_COLUMNS,
  USER_PHOTO_SIGNATURE_COLUMNS,
  userPhotoChunkSql,
  userPhotoLengthSql,
  userPhotoSignaturesSql,
  productMediaChunkSql,
  productMediaLengthSql,
  productMediaSignaturesSql,
  productSpec,
  RowReader,
  SELLER_SPEC,
  DIRECTORY_USER_SPEC,
  carrierSpec,
  citySpec,
  NEIGHBORHOOD_SPEC,
  STATE_SPEC,
  STREET_SPEC,
  POSTAL_CODE_SPEC,
  FORCE_CONFIG_SPEC,
  FORCE_DISCOUNT_LIMIT_SPEC,
  SELLER_GOAL_SPEC,
  POSITIVATION_ORDER_SPEC,
  saleOrderTotalsSpec,
  externalOrderSpec,
  externalOrderItemSpec,
  IPI_RATE_SPEC,
  OPEN_TITLE_SPEC,
  salesHistoryCustomerProductSpec,
  salesHistoryMonthlySpec,
  compareKeys,
  isRowDiscard,
  type EntitySpec,
} from './mapping.js';
import { TokenProvider, type SankhyaCredentials } from './token-provider.js';
import type { HttpResponse, HttpTransport } from './transport.js';

export const DEFAULT_PAGE_SIZE = 500;
/** Largest page size measured (F-23: 500 and 1,000). The 5,000-row silent cap (F-19) stays far away. */
export const MAX_PAGE_SIZE = 1000;
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
/** CACSP.incluirNota runs the ERP's own business rules and can take longer than a read (live Sandbox, 2026-11-09: timeouts at 30 s). Writes only; reads keep `DEFAULT_REQUEST_TIMEOUT_MS`. */
export const DEFAULT_INCLUDE_TIMEOUT_MS = 120_000;
/** Sandbox DB clock is UTC-03:00 (F-39). Production NEEDS VALIDATION; override per installation. */
import {
  MANAGEMENT_PRODUCT_WINDOW_MONTHS,
  MANAGEMENT_WINDOW_MONTHS,
  managementWindowStart,
  managementMonthRanges,
  validateManagementFunction,
  validateOptionalManagementTops,
  type ManagementCommissionBilling,
  type ManagementCommissionBillingReadOptions,
  type ManagementCommissionLine,
  type ManagementCommissionReadOptions,
  type ManagementCommissionRule,
  type ManagementCommissionRuleReadOptions,
  type ManagementItemSale,
  type ManagementProductName,
  type ManagementOpenCommissionReadOptions,
  validateManagementRuleTable,
  type ManagementCustomerProductMonth,
  type ManagementPurchaseMonth,
  type ManagementPurchaseReadOptions,
  validateManagementSellerConfig,
  validateManagementTops,
  type ManagementDocument,
  type ManagementOrderReadOptions,
  type ManagementProductBucket,
  type ManagementSellerProfile,
  type ManagementSellerReadOptions,
  type ManagementWindowReadOptions,
} from '../management.js';
import { OWNER_ORDER_WINDOW_MONTHS, OWNER_SOLD_WINDOW_DAYS } from '../owner.js';
import {
  managementCommissionBillingSpec,
  commissionRuleBandSpec,
  commissionRuleGroupSpec,
  commissionRuleHeaderSpec,
  commissionRuleSellerSpec,
  managementCommissionSpec,
  managementItemSaleSpec,
  ownerExcludedItemSpec,
  ownerOrderLineSpec,
  ownerSoldProductSpec,
  ownerStockSpec,
  managementProductNameSpec,
  managementOpenCommissionSpec,
  managementCustomerProductSpec,
  managementInvoicedSpec,
  managementOrderSpec,
  managementProductSpec,
  managementPurchaseSpec,
  managementSellerSpec,
} from './management-specs.js';

export const DEFAULT_DB_UTC_OFFSET_MINUTES = -180;

const GATEWAY_PATH = '/gateway/v1/mge/service.sbr';
const QUERY_SERVICE = 'DbExplorerSP.executeQuery';

export interface RealSankhyaGatewayOptions {
  readonly baseUrl: string;
  /** Exact hosts this installation may call; no default (SNK-3). Re-checked on every request. */
  readonly allowedHosts: readonly string[];
  /** Production write hosts of this installation (PROD-GL-5); default: only the shared production API host. */
  readonly productionWriteHosts?: readonly string[];
  readonly environmentKind: Exclude<EnvironmentKind, 'demo'>;
  readonly credentials: SankhyaCredentials;
  readonly transport: HttpTransport;
  /** Injected clock, ms since epoch. */
  readonly now?: () => number;
  readonly pageSize?: number;
  readonly requestTimeoutMs?: number;
  /** Timeout of the order write (`includeOrder`) only; default `DEFAULT_INCLUDE_TIMEOUT_MS`. */
  readonly includeTimeoutMs?: number;
  readonly dbUtcOffsetMinutes?: number;
  /** Bootstrap file source for `readConfiguration()`; without it the read raises `NotImplementedError` (U-10). */
  readonly configurationSource?: ConfigurationSource;
  /** SNK-7 D-1; absent = writes disabled. Only `live` (Sandbox, validated by the factory) can write. */
  readonly orderWrite?: OrderWriteSettings;
  /** D-AR customer write switch; absent = closed (every partner operation refuses without a network call). */
  readonly customerWrite?: CustomerWriteSettings;
  /** Profile photo write switch (spike S1.8); absent = closed (the write refuses without a network call). */
  readonly profilePhotoWrite?: ProfilePhotoWriteSettings;
}

/**
 * Read-only ERP adapter (P-02, P-03, STACK-2). Live use is opt-in (`createGateway`), credentials come
 * from the worker environment, and its only write path is `includeOrder`, active solely in the
 * `live` order-write mode against the Sandbox (SNK-7; SNK-4, SNK-5, SNK-6); otherwise it rejects
 * without any HTTP call.
 *
 * Reads use `DbExplorerSP.executeQuery` with `ORDER BY <full key>` + `OFFSET ... FETCH` (F-23, F-30;
 * VALIDATED (env) in the Sandbox, Oracle dialect F-19). Requests are serialized (limits unmeasured,
 * S0.2). Snapshot completeness is verified with a row count and strictly increasing keys; a mismatch
 * is a retryable `temporary` error (data may have changed between pages), never silent.
 * NOT implemented (NEEDS VALIDATION): installation configuration from Sankhya (U-10), derived-table
 * percentages (S2.3), CODTABALT, submitOrder.
 */
export class RealSankhyaGateway implements SankhyaGateway {
  readonly #origin: string;
  readonly #host: string;
  readonly #allowedHosts: readonly string[];
  readonly #productionWriteHosts: readonly string[] | undefined;
  readonly #environmentKind: Exclude<EnvironmentKind, 'demo'>;
  readonly #transport: HttpTransport;
  readonly #tokens: TokenProvider;
  readonly #pageSize: number;
  readonly #requestTimeoutMs: number;
  readonly #includeTimeoutMs: number;
  readonly #dbUtcOffsetMinutes: number;
  readonly #configurationSource: ConfigurationSource;
  readonly #now: () => number;
  readonly #orderWrite: OrderWriteSettings;
  readonly #customerWrite: CustomerWriteSettings;
  readonly #profilePhotoWrite: ProfilePhotoWriteSettings;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: RealSankhyaGatewayOptions) {
    const checked = assertBaseUrlAllowed(options.baseUrl, options.allowedHosts);
    this.#origin = checked.origin;
    this.#host = checked.host;
    this.#allowedHosts = options.allowedHosts;
    this.#productionWriteHosts = options.productionWriteHosts;
    this.#environmentKind = options.environmentKind;
    this.#transport = options.transport;
    this.#pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
    if (!Number.isInteger(this.#pageSize) || this.#pageSize < 1 || this.#pageSize > MAX_PAGE_SIZE) {
      throw new RangeError(`pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`);
    }
    this.#requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.#includeTimeoutMs = options.includeTimeoutMs ?? DEFAULT_INCLUDE_TIMEOUT_MS;
    this.#dbUtcOffsetMinutes = options.dbUtcOffsetMinutes ?? DEFAULT_DB_UTC_OFFSET_MINUTES;
    this.#configurationSource = options.configurationSource ?? new UnavailableConfigurationSource();
    this.#now = options.now ?? Date.now;
    this.#orderWrite = options.orderWrite ?? ORDER_WRITE_DISABLED;
    this.#customerWrite = options.customerWrite ?? CUSTOMER_WRITE_DISABLED;
    this.#profilePhotoWrite = options.profilePhotoWrite ?? PROFILE_PHOTO_WRITE_DISABLED;
    this.#tokens = new TokenProvider({
      origin: this.#origin,
      credentials: options.credentials,
      transport: options.transport,
      now: options.now ?? Date.now,
      requestTimeoutMs: this.#requestTimeoutMs,
    });
  }

  describe(): GatewayDescription {
    const reads = Object.fromEntries(
      READ_ENTITIES.map((entity) => {
        const supported =
          entity === 'configuration' ? !(this.#configurationSource instanceof UnavailableConfigurationSource) : true;
        return [entity, supported ? 'supported' : 'not_implemented'];
      }),
    ) as GatewayDescription['capabilities']['reads'];
    return {
      mode: 'live',
      environmentKind: this.#environmentKind,
      host: this.#host,
      capabilities: {
        reads,
        configurationSource: this.#configurationSource instanceof UnavailableConfigurationSource ? null : this.#configurationSource.kind,
        readMechanism: 'sql_ordered_paging',
        // The partner mapper is NEEDS VALIDATION (Sandbox test T1-T9) and stays closed unless the worker opened the customer switch.
        writes: {
          submitOrder: this.#orderWrite.mode === 'live' ? (this.#environmentKind === 'production' ? 'production' : 'sandbox_only') : 'not_implemented',
          upsertPartner: this.#customerWrite.enabled ? 'sandbox_only' : 'not_implemented',
        },
      },
    };
  }

  readConfiguration(options?: ReadOptions): Promise<InstallationConfiguration> {
    return this.#configurationSource.read(options);
  }

  /**
   * Q1-Q8 of the Vidya configuration inside Sankhya (CFG-8, spike §9.49), through the same serialized
   * `DbExplorerSP.executeQuery` path as the mirrors. Each query yields a typed result or a per-query
   * failure marker (permanent/validation/temporary, or Q1 != 1 row), so a partial read is never
   * silent. Auth, unavailable and rate-limit failures stop the run and are thrown as classified errors
   * (every remaining query would fail the same way).
   */
  async readConfigurationFacts(options?: ReadOptions): Promise<ConfigurationFacts> {
    const signal = options?.signal;
    const readAt = new Date(this.#now()).toISOString();
    const run = async <T>(def: ConfigQueryDef<T>): Promise<ConfigQueryResult<T>> => {
      signal?.throwIfAborted();
      try {
        const page = await this.#query(def.sql, def.columns, signal);
        if (def.exactlyOneRow === true && page.rows.length !== 1) {
          throw new SankhyaGatewayError('validation', {
            code: 'configuration_row_count',
            message: `${def.id}: expected exactly one configuration row (NUCFG = 1) and the ERP returned ${page.rows.length}.`,
          });
        }
        const rows = page.rows.map((cells, index) => def.map(new RowReader('configuration', def.columns, cells, index)));
        return { ok: true, source: def.source, rows };
      } catch (error) {
        if (!(error instanceof SankhyaGatewayError)) throw error;
        if (error.kind === 'auth' || error.kind === 'unavailable' || error.kind === 'rate_limit') throw error;
        return {
          ok: false,
          source: def.source,
          error: {
            kind: error.kind,
            code: error.code,
            message: error.message,
            retryable: error.retryable,
            ...(error.code === 'sql_error' ? oracleDetail(error.message) : {}),
          },
        };
      }
    };
    const q1GeneralParameters = await this.#readQ1(run, signal);
    const q2Companies = await run(CONFIG_QUERIES.Q2);
    const q3EnabledTops = await run(CONFIG_QUERIES.Q3);
    const q4TopGroups = await run(CONFIG_QUERIES.Q4);
    const q5NegotiationTypes = await run(CONFIG_QUERIES.Q5);
    const q6PriceTables = await run(CONFIG_QUERIES.Q6);
    const q7OrderStatuses = await run(CONFIG_QUERIES.Q7);
    const q8ProductMobility = await run(CONFIG_QUERIES.Q8);
    return {
      readAt,
      q1GeneralParameters,
      q2Companies,
      q3EnabledTops,
      q4TopGroups,
      q5NegotiationTypes,
      q6PriceTables,
      q7OrderStatuses,
      q8ProductMobility,
    };
  }

  /**
   * Q1 over the columns that exist in this schema (the Sandbox copy of AD_TVDYCFGFRC has fewer columns than the
   * production one). The discovery reads names only; a required column that is absent fails Q1 closed.
   */
  async #readQ1(
    run: <T>(def: ConfigQueryDef<T>) => Promise<ConfigQueryResult<T>>,
    signal: AbortSignal | undefined,
  ): Promise<ConfigQueryResult<GeneralParametersRow>> {
    const fullSource = CONFIG_QUERIES.Q1.source;
    const discovery = await run<string>({
      id: 'Q1',
      sql: Q1_COLUMN_DISCOVERY_SQL,
      columns: Q1_COLUMN_DISCOVERY_COLUMNS,
      source: { tables: ['USER_TAB_COLUMNS'], columns: Q1_COLUMN_DISCOVERY_COLUMNS, filter: "TABLE_NAME = 'AD_TVDYCFGFRC'" },
      map: (row) => row.nullableText('COLUMN_NAME') ?? '',
    });
    signal?.throwIfAborted();
    if (!discovery.ok) return { ok: false, source: fullSource, error: discovery.error };
    const built = buildQ1(discovery.rows);
    if (!built.ok) {
      const names = built.missingRequired.join(', ');
      return {
        ok: false,
        source: fullSource,
        error: {
          kind: 'validation',
          code: 'configuration_column_missing',
          message: `Q1: required column(s) ${names} do not exist in AD_TVDYCFGFRC of this ERP schema.`,
          retryable: false,
          detail: names,
        },
      };
    }
    return run(built.def);
  }

  readSellers(options?: ReadOptions) {
    return this.#paged(SELLER_SPEC, options);
  }
  readDirectoryUsers(options?: ReadOptions) {
    return this.#paged(DIRECTORY_USER_SPEC, options);
  }
  readCities(options?: ReadOptions): Snapshot<City> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        // The state table is tiny (29 rows): read in full first, then resolve each city's numeric state to its abbreviation.
        const states = new Map<number, string>();
        for await (const batch of gateway.#paged(STATE_SPEC, options)) for (const state of batch) states.set(state.code, state.uf);
        yield* gateway.#paged(citySpec(states), options);
      },
    };
  }
  readNeighborhoods(options?: ReadOptions): Snapshot<Neighborhood> {
    return this.#paged(NEIGHBORHOOD_SPEC, options);
  }
  readStreets(options?: ReadOptions): Snapshot<Street> {
    return this.#paged(STREET_SPEC, options);
  }
  readPostalCodes(options?: ReadOptions): Snapshot<PostalCodeEntry> {
    return this.#paged(POSTAL_CODE_SPEC, options);
  }
  readForceConfig(options?: ReadOptions): Snapshot<ForceConfig> {
    return this.#pagedOrEmptyWhenTableMissing(FORCE_CONFIG_SPEC, options);
  }
  readForceDiscountLimits(options?: ReadOptions): Snapshot<ForceDiscountLimit> {
    return this.#pagedOrEmptyWhenTableMissing(FORCE_DISCOUNT_LIMIT_SPEC, options);
  }
  /**
   * An AD_ table the manager has not created yet (ORA-00942) is an installation with nothing registered, not an error:
   * the read is an empty snapshot. Only a missing table before any batch is tolerated; every other failure still surfaces.
   */
  #pagedOrEmptyWhenTableMissing<T>(spec: EntitySpec<T>, options?: ReadOptions): Snapshot<T> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        let yielded = false;
        try {
          for await (const batch of gateway.#paged(spec, options)) {
            yielded = true;
            yield batch;
          }
        } catch (error) {
          if (!yielded && error instanceof SankhyaGatewayError && error.code === 'sql_error' && error.message.includes('ORA-00942')) return;
          throw error;
        }
      },
    };
  }
  readSellerGoals(options?: ReadOptions): Snapshot<SellerGoal> {
    return this.#paged(SELLER_GOAL_SPEC, options);
  }
  readPositivationOrders(options?: ReadOptions): Snapshot<PositivationOrder> {
    return this.#paged(POSITIVATION_ORDER_SPEC, options);
  }
  readCarriers(options?: ReadOptions): Snapshot<Carrier> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        const tally: Record<string, number> = {};
        // D-V: partners that are not flagged TRANSPORTADORA = 'S' (null included) = all real partners minus the flagged ones.
        const total = await gateway.#countOf("SELECT COUNT(*) AS TOTAL FROM TGFPAR WHERE CODPARC > 0", options?.signal);
        const flagged = await gateway.#countOf("SELECT COUNT(*) AS TOTAL FROM TGFPAR WHERE TRANSPORTADORA = 'S' AND CODPARC > 0", options?.signal);
        tally['flag:TRANSPORTADORA'] = Math.max(total - flagged, 0);
        yield* gateway.#paged(carrierSpec(tally), options, tally);
      },
    };
  }

  async #countOf(sql: string, signal?: AbortSignal): Promise<number> {
    const result = await this.#query(sql, ['TOTAL'], signal);
    const value = new RowReader('carriers', ['TOTAL'], result.rows[0] ?? [], 0).nullableInt('TOTAL');
    if (result.rows.length !== 1 || value === null) {
      throw new SankhyaGatewayError('temporary', { code: 'incomplete_snapshot', message: 'carriers: the ERP row count could not be read. Retry.' });
    }
    return value;
  }
  readIpiRates(options?: ReadOptions) {
    return this.#paged(IPI_RATE_SPEC, options);
  }
  readOpenTitles(options?: ReadOptions) {
    return this.#paged(OPEN_TITLE_SPEC, options);
  }
  readSaleOrderTotals(options: SaleOrderReadOptions): Snapshot<SaleOrderTotal> {
    const config = validateSaleOrderConfig(options.config, new Date(this.#now()).toISOString());
    return this.#paged(saleOrderTotalsSpec(config), options);
  }
  readManagementInvoiced(options: ManagementWindowReadOptions): Snapshot<ManagementDocument> {
    return this.#paged(managementInvoicedSpec(managementWindowStart(options.config, MANAGEMENT_WINDOW_MONTHS, this.#nowIso())), options);
  }
  readManagementOrders(options: ManagementOrderReadOptions): Snapshot<ManagementDocument> {
    const since = managementWindowStart(options.config, MANAGEMENT_WINDOW_MONTHS, this.#nowIso());
    return this.#paged(managementOrderSpec(validateManagementTops(options.config.topCodes), since), options);
  }
  readOwnerStock(options?: ReadOptions) {
    return this.#paged(ownerStockSpec(), options);
  }
  readOwnerSoldProducts(options?: ReadOptions) {
    const since = new Date(Date.parse(this.#nowIso()) - OWNER_SOLD_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    return this.#paged(ownerSoldProductSpec(since), options);
  }
  readOwnerExcludedItems(options: ManagementOrderReadOptions) {
    const since = managementWindowStart(options.config, OWNER_ORDER_WINDOW_MONTHS, this.#nowIso());
    return this.#paged(ownerExcludedItemSpec(validateManagementTops(options.config.topCodes), since), options);
  }
  readOwnerOrderLines(options: ManagementOrderReadOptions) {
    const since = managementWindowStart(options.config, OWNER_ORDER_WINDOW_MONTHS, this.#nowIso());
    return this.#paged(ownerOrderLineSpec(validateManagementTops(options.config.topCodes), since), options);
  }
  readManagementProducts(options: ManagementWindowReadOptions): Snapshot<ManagementProductBucket> {
    return this.#paged(managementProductSpec(managementWindowStart(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso())), options);
  }
  readManagementSellers(options: ManagementSellerReadOptions): Snapshot<ManagementSellerProfile> {
    return this.#paged(managementSellerSpec(validateManagementSellerConfig(options.config)), options);
  }
  readManagementPurchases(options: ManagementPurchaseReadOptions): Snapshot<ManagementPurchaseMonth> {
    return this.#paged(managementPurchaseSpec(validateOptionalManagementTops(options.config.legacyTopCodes)), options);
  }
  readManagementCustomerProducts(options: ManagementWindowReadOptions): Snapshot<ManagementCustomerProductMonth> {
    const months = managementMonthRanges(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso());
    return this.#sequence(months.map((m) => managementCustomerProductSpec(m.from, m.to)), options);
  }
  readManagementItemSales(options: ManagementWindowReadOptions): Snapshot<ManagementItemSale> {
    const months = managementMonthRanges(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso());
    return this.#sequence(months.map((m) => managementItemSaleSpec(m.from, m.to)), options);
  }
  readManagementProductNames(options: ManagementWindowReadOptions): Snapshot<ManagementProductName> {
    const months = managementMonthRanges(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso());
    // The window always has at least one month (validated by `managementMonthRanges`).
    const from = months[0]?.from ?? '';
    const to = months[months.length - 1]?.to ?? '';
    return this.#paged(managementProductNameSpec(from, to), options);
  }
  readManagementOpenCommission(options: ManagementOpenCommissionReadOptions): Snapshot<ManagementCommissionLine> {
    const commissionFunction = validateManagementFunction(options.config.commissionFunction);
    const promoTops = validateOptionalManagementTops(options.config.promoTopCodes);
    const tops = validateOptionalManagementTops(options.config.topCodes);
    const specs = tops.length === 0 ? [] : [managementOpenCommissionSpec(commissionFunction, promoTops, tops)];
    return this.#sequence(specs, options);
  }
  /** The four rule tables are read in full and assembled; delivered as one batch, never partially. */
  readManagementCommissionRules(options: ManagementCommissionRuleReadOptions): Snapshot<ManagementCommissionRule> {
    const { ruleTable } = options.config;
    if (ruleTable === null) return this.#sequence<ManagementCommissionRule>([], options);
    const table = validateManagementRuleTable(ruleTable);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        const all = async <T>(spec: EntitySpec<T>): Promise<T[]> => {
          const rows: T[] = [];
          for await (const batch of gateway.#paged(spec, options)) rows.push(...batch);
          return rows;
        };
        const headers = await all(commissionRuleHeaderSpec(table));
        const bands = await all(commissionRuleBandSpec(table));
        const groups = await all(commissionRuleGroupSpec(table));
        const sellers = await all(commissionRuleSellerSpec(table));
        if (headers.length === 0) return;
        yield headers.map((rule) => ({
          ...rule,
          bands: bands.filter((b) => b.ruleCode === rule.code).map(({ ruleCode: _rule, ...band }) => band),
          groups: groups.filter((g) => g.ruleCode === rule.code).map((g) => g.code),
          sellers: sellers.filter((s) => s.ruleCode === rule.code).map((s) => s.code),
        }));
      },
    };
  }
  readManagementCommission(options: ManagementCommissionReadOptions): Snapshot<ManagementCommissionLine> {
    const commissionFunction = validateManagementFunction(options.config.commissionFunction);
    const promoTops = validateOptionalManagementTops(options.config.promoTopCodes);
    const months = managementMonthRanges(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso());
    return this.#sequence(months.map((m) => managementCommissionSpec(commissionFunction, promoTops, m.from, m.to)), options);
  }
  readManagementCommissionBilling(options: ManagementCommissionBillingReadOptions): Snapshot<ManagementCommissionBilling> {
    const { billingFunction } = options.config;
    if (billingFunction === null) return this.#sequence<ManagementCommissionBilling>([], options);
    const since = managementWindowStart(options.config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, this.#nowIso());
    return this.#paged(managementCommissionBillingSpec(validateManagementFunction(billingFunction), since), options);
  }
  /** Several complete paged reads one after the other (one query per month), each with its own count check. */
  #sequence<T>(specs: readonly EntitySpec<T>[], options?: ReadOptions): Snapshot<T> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        for (const spec of specs) yield* gateway.#paged(spec, options);
      },
    };
  }
  #nowIso(): string {
    return new Date(this.#now()).toISOString();
  }
  readExternalOrders(options: ExternalOrderReadOptions): Snapshot<ExternalOrder> {
    // Validated synchronously, before any request: a bad date never reaches SQL text.
    return this.#paged(externalOrderSpec(validateExternalOrderSince(options.since)), options);
  }
  readExternalOrderItems(options: ExternalOrderReadOptions): Snapshot<ExternalOrderItem> {
    return this.#paged(externalOrderItemSpec(validateExternalOrderSince(options.since)), options);
  }
  readSalesHistoryMonthly(options: SalesHistoryReadOptions): Snapshot<SalesHistoryMonthlyRow> {
    // Validated synchronously, before any request: a bad configuration never reaches SQL text.
    const config = validateSalesHistoryConfig(options.config, new Date(this.#now()).toISOString());
    return this.#paged(salesHistoryMonthlySpec(config), options);
  }
  readSalesHistoryCustomerProduct(options: SalesHistoryReadOptions): Snapshot<SalesHistoryCustomerProductRow> {
    const config = validateSalesHistoryConfig(options.config, new Date(this.#now()).toISOString());
    return this.#paged(salesHistoryCustomerProductSpec(config), options);
  }
  readCustomers(options?: ReadOptions): Snapshot<Customer> {
    assertSafeScope(options?.scope);
    const rules = options?.scope?.customers;
    if (rules === undefined) return this.#paged(CUSTOMER_SPEC, options);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        await gateway.#assertCustomerColumns(rules, options?.signal);
        const tally: Record<string, number> = {};
        yield* gateway.#paged(customerSpec(options?.scope, tally), options, tally);
      },
    };
  }

  /** D-V: the eligibility columns must exist in this ERP schema (USER_TAB_COLUMNS, as the adaptive Q1); a missing one fails closed. */
  async #assertCustomerColumns(rules: NonNullable<ReadScope['customers']>, signal?: AbortSignal): Promise<void> {
    const wanted = [...new Set([...rules.requiredFlags, ...rules.columnIn.map((r) => r.column)])];
    if (wanted.length === 0) return;
    const found = await this.#query(CUSTOMER_COLUMN_DISCOVERY_SQL, ['COLUMN_NAME'], signal);
    const present = new Set(found.rows.map((cells, index) => new RowReader('customers', ['COLUMN_NAME'], cells, index).nullableText('COLUMN_NAME') ?? ''));
    const missing = wanted.filter((c) => !present.has(c));
    if (missing.length > 0) {
      throw new SankhyaGatewayError('validation', {
        code: 'customer_eligibility_column_missing',
        message: `Customer eligibility column(s) ${missing.join(', ')} do not exist in TGFPAR of this ERP schema.`,
      });
    }
  }
  readProducts(options?: ReadOptions): Snapshot<Product> {
    assertSafeScope(options?.scope);
    if (options?.scope?.products?.usageValues.length === 0) return emptySnapshot();
    const filter = options?.scope?.products;
    const mobilityOn = filter !== undefined && (filter.mobilitySourceField ?? null) !== null && (filter.mobilityAllowedValues ?? []).length > 0;
    if (!mobilityOn) return this.#paged(productSpec(options?.scope), options);
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        // J2: products that pass every other rule but are not mobile-enabled = the same count without the mobility term minus with it.
        const withMobility = productSpec(options?.scope);
        const withoutMobility = productSpec({ ...options?.scope, products: { usageValues: filter.usageValues, activeOnly: filter.activeOnly, mobilitySourceField: filter.mobilitySourceField } });
        const all = await gateway.#countOf(`SELECT COUNT(*) AS TOTAL FROM ${withoutMobility.table} WHERE ${withoutMobility.where}`, options?.signal);
        const kept = await gateway.#countOf(`SELECT COUNT(*) AS TOTAL FROM ${withMobility.table} WHERE ${withMobility.where}`, options?.signal);
        const tally: Record<string, number> = { mobility: Math.max(all - kept, 0) };
        yield* gateway.#paged(withMobility, options, tally);
      },
    };
  }

  readProductGroups(options?: ReadOptions): Snapshot<ProductGroup> {
    return this.#paged(PRODUCT_GROUP_SPEC, options);
  }

  readPriceTables(options?: ReadOptions): Snapshot<PriceTable> {
    assertSafeScope(options?.scope);
    if (options?.scope?.priceTableCodes?.length === 0) return emptySnapshot();
    return this.#paged(priceTableSpec(options?.scope), options);
  }

  /**
   * Without `scope.priceTableCodes`: every stored version. With it: every version of the configured tables,
   * superseded ones included (PRICEVER-1: a customer can be pinned to an older version); the server picks the
   * effective version by date and prices are always read by version id, so old and current prices never mix.
   */
  readPriceTableVersions(options?: ReadOptions): Snapshot<PriceTableVersion> {
    assertSafeScope(options?.scope);
    const codes = options?.scope?.priceTableCodes;
    if (codes?.length === 0) return emptySnapshot();
    if (codes === undefined) return this.#paged(priceTableVersionSpec(undefined), options);
    return this.#paged(priceTableVersionSpec(options?.scope), options);
  }

  /**
   * Prices are delivered only once the WHOLE snapshot was read and validated: a row that breaks the
   * contract (for example a negative `VLRVENDA`) or a count mismatch rejects the snapshot before the
   * caller sees any batch, so a price run never replaces prices partially. The set is small (one
   * current version per mobile table), so buffering it is cheap.
   */
  readListPrices(options?: ReadOptions): Snapshot<ListPrice> {
    assertSafeScope(options?.scope);
    const codes = options?.scope?.priceTableCodes;
    if (codes?.length === 0) return emptySnapshot();
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        let spec = listPriceSpec(undefined);
        if (codes !== undefined) {
          const versions = await gateway.#configuredVersions(options);
          if (versions.length === 0) return;
          spec = listPriceSpec(versions.map((v) => v.versionId));
        }
        const batches: (readonly ListPrice[])[] = [];
        for await (const batch of gateway.#paged(spec, options)) batches.push(batch);
        yield* batches;
      },
    };
  }

  async #configuredVersions(options: ReadOptions | undefined): Promise<PriceTableVersion[]> {
    const all: PriceTableVersion[] = [];
    for await (const batch of this.#paged(priceTableVersionSpec(options?.scope), options)) all.push(...batch);
    return all;
  }

  // ---- product photos (F-54, F-55) --------------------------------------------------------------

  /** One batched SELECT per page (keyset on the product code); the image itself is never selected. */
  async readProductMediaSignatures(options: ReadProductMediaSignaturesOptions): Promise<readonly ProductMediaSignature[]> {
    const after = assertSignaturesOptions(options);
    assertSafeScope(options.scope);
    options.signal?.throwIfAborted();
    if (options.scope?.products?.usageValues.length === 0) return [];
    const page = await this.#query(
      productMediaSignaturesSql(options.scope, after, options.limit),
      PRODUCT_MEDIA_SIGNATURE_COLUMNS,
      options.signal,
    );
    if (page.rows.length > options.limit) {
      throw new SankhyaGatewayError('validation', {
        code: 'invalid_gateway_response',
        message: 'The ERP returned more product photo rows than requested.',
      });
    }
    const result: ProductMediaSignature[] = [];
    let previous = after;
    for (const [index, cells] of page.rows.entries()) {
      const row = new RowReader('products', PRODUCT_MEDIA_SIGNATURE_COLUMNS, cells, index);
      const productCode = row.int('CODPROD');
      const byteLength = row.int('LEN');
      if (productCode <= previous) {
        throw new SankhyaGatewayError('temporary', {
          code: 'snapshot_inconsistent',
          message: 'products: photo rows came back duplicated or out of order. The page was rejected; retry.',
        });
      }
      previous = productCode;
      if (byteLength < 1) row.reject('LEN', 'is not a positive size');
      const windows = mediaSampleOffsets(byteLength).map((offset, i) => {
        const hex = row.text(`W${i}`);
        if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length !== mediaSampleWidth(byteLength, offset) * 2) {
          row.reject(`W${i}`, 'is not the expected hex window');
        }
        return hex;
      });
      result.push({ productCode, byteLength, fingerprint: mediaFingerprint(byteLength, windows) });
    }
    return result;
  }

  /**
   * Sequential 2000-byte hex chunks through the serialized request path, verified against the announced
   * length and re-checked against the ERP length at the end. Nothing partial is ever returned.
   */
  async readProductMediaBytes(options: ReadProductMediaBytesOptions): Promise<Uint8Array> {
    assertBytesOptions(options);
    const { productCode, expectedLength, signal } = options;
    signal?.throwIfAborted();
    const bytes = new Uint8Array(expectedLength);
    let filled = 0;
    while (filled < expectedLength) {
      signal?.throwIfAborted();
      const want = Math.min(MEDIA_CHUNK_BYTES, expectedLength - filled);
      const page = await this.#query(productMediaChunkSql(productCode, filled + 1, want), PRODUCT_MEDIA_CHUNK_COLUMNS, signal);
      const cell = page.rows.length === 1 ? page.rows[0]?.[0] : undefined;
      if (page.rows.length > 1) {
        throw new SankhyaGatewayError('validation', {
          code: 'invalid_gateway_response',
          message: `Product ${productCode}: the ERP returned more than one row for a single image chunk (offset ${filled + 1}).`,
        });
      }
      if (typeof cell !== 'string') throw mediaChangedDuringRead(productCode, `no data at offset ${filled + 1}`);
      if (cell.length !== want * 2 || !/^[0-9a-fA-F]*$/.test(cell)) {
        if (cell.length < want * 2 && /^[0-9a-fA-F]*$/.test(cell) && cell.length % 2 === 0) {
          throw mediaChangedDuringRead(productCode, `short chunk at offset ${filled + 1}`);
        }
        throw new SankhyaGatewayError('validation', {
          code: 'invalid_media_chunk',
          message: `Product ${productCode}: the image chunk at offset ${filled + 1} is not hex data of the expected size.`,
        });
      }
      for (let i = 0; i < want; i += 1) bytes[filled + i] = Number.parseInt(cell.slice(i * 2, i * 2 + 2), 16);
      filled += want;
    }
    signal?.throwIfAborted();
    const check = await this.#query(productMediaLengthSql(productCode), PRODUCT_MEDIA_LENGTH_COLUMNS, signal);
    const length = new RowReader('products', PRODUCT_MEDIA_LENGTH_COLUMNS, check.rows[0] ?? [], 0).nullableInt('LEN');
    if (check.rows.length !== 1 || length !== expectedLength) {
      throw mediaChangedDuringRead(productCode, 'the stored length differs after reading');
    }
    return bytes;
  }

  // ---- ERP user photos, READ ONLY (owner item 1b) -----------------------------------------------

  /** One keyset page of users that hold a photo (user 0 included); the image itself is never selected. */
  async readUserPhotoSignatures(options: ReadUserPhotoSignaturesOptions): Promise<readonly UserPhotoSignature[]> {
    const after = assertUserPhotoSignaturesOptions(options);
    options.signal?.throwIfAborted();
    const page = await this.#query(userPhotoSignaturesSql(after, options.limit), USER_PHOTO_SIGNATURE_COLUMNS, options.signal);
    if (page.rows.length > options.limit) {
      throw new SankhyaGatewayError('validation', {
        code: 'invalid_gateway_response',
        message: 'The ERP returned more user photo rows than requested.',
      });
    }
    const result: UserPhotoSignature[] = [];
    let previous = after;
    for (const [index, cells] of page.rows.entries()) {
      const row = new RowReader('directoryUsers', USER_PHOTO_SIGNATURE_COLUMNS, cells, index);
      const userCode = row.int('CODUSU');
      const byteLength = row.int('LEN');
      if (userCode <= previous || userCode < 0) {
        throw new SankhyaGatewayError('temporary', {
          code: 'snapshot_inconsistent',
          message: 'users: photo rows came back duplicated or out of order. The page was rejected; retry.',
        });
      }
      previous = userCode;
      if (byteLength < 1) row.reject('LEN', 'is not a positive size');
      const windows = mediaSampleOffsets(byteLength).map((offset, i) => {
        const hex = row.text(`W${i}`);
        if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length !== mediaSampleWidth(byteLength, offset) * 2) {
          row.reject(`W${i}`, 'is not the expected hex window');
        }
        return hex;
      });
      result.push({ userCode, byteLength, fingerprint: mediaFingerprint(byteLength, windows) });
    }
    return result;
  }

  /** Sequential 2000-byte hex chunks, verified against the announced length and re-checked at the end. Nothing partial is returned. */
  async readUserPhotoBytes(options: ReadUserPhotoBytesOptions): Promise<Uint8Array> {
    assertUserPhotoBytesOptions(options);
    const { userCode, expectedLength, signal } = options;
    signal?.throwIfAborted();
    const bytes = new Uint8Array(expectedLength);
    let filled = 0;
    while (filled < expectedLength) {
      signal?.throwIfAborted();
      const want = Math.min(MEDIA_CHUNK_BYTES, expectedLength - filled);
      const page = await this.#query(userPhotoChunkSql(userCode, filled + 1, want), USER_PHOTO_CHUNK_COLUMNS, signal);
      if (page.rows.length > 1) {
        throw new SankhyaGatewayError('validation', {
          code: 'invalid_gateway_response',
          message: `User ${userCode}: the ERP returned more than one row for a single photo chunk (offset ${filled + 1}).`,
        });
      }
      const cell = page.rows.length === 1 ? page.rows[0]?.[0] : undefined;
      if (typeof cell !== 'string') throw userPhotoChangedDuringRead(userCode, `no data at offset ${filled + 1}`);
      if (cell.length !== want * 2 || !/^[0-9a-fA-F]*$/.test(cell)) {
        if (cell.length < want * 2 && /^[0-9a-fA-F]*$/.test(cell) && cell.length % 2 === 0) {
          throw userPhotoChangedDuringRead(userCode, `short chunk at offset ${filled + 1}`);
        }
        throw new SankhyaGatewayError('validation', {
          code: 'invalid_media_chunk',
          message: `User ${userCode}: the photo chunk at offset ${filled + 1} is not hex data of the expected size.`,
        });
      }
      for (let i = 0; i < want; i += 1) bytes[filled + i] = Number.parseInt(cell.slice(i * 2, i * 2 + 2), 16);
      filled += want;
    }
    signal?.throwIfAborted();
    const check = await this.#query(userPhotoLengthSql(userCode), USER_PHOTO_LENGTH_COLUMNS, signal);
    const length = new RowReader('directoryUsers', USER_PHOTO_LENGTH_COLUMNS, check.rows[0] ?? [], 0).nullableInt('LEN');
    if (check.rows.length !== 1 || length !== expectedLength) {
      throw userPhotoChangedDuringRead(userCode, 'the stored length differs after reading');
    }
    return bytes;
  }

  // ---- order delivery (SNK-7) ---------------------------------------------------------------

  /**
   * CACSP.incluirNota (F-44). Refuses without any HTTP call unless the worker configuration is `live`
   * (Sandbox, gates marker, origin field: validated at boot). The caller has ALREADY proven by
   * `findOrderByOrigin` that the order is absent (SNK-4).
   */
  async includeOrder(request: OrderWriteRequest, options?: OrderCallOptions): Promise<IncludeOrderResult> {
    if (this.#orderWrite.mode !== 'live' || this.#orderWrite.originField !== request.originField) {
      throw new NotImplementedError(ORDER_WRITE_NOT_ENABLED_MESSAGE);
    }
    const body = buildIncluirNotaRequestText(request);
    const response = await this.#write(INCLUIR_NOTA_PATH, body, options?.signal);
    return parseIncluirNotaResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
  }

  /**
   * CACSP.confirmarNota. NEEDS VALIDATION: the request shape comes from an unofficial community SDK, not from the
   * Sandbox. Same gate as `includeOrder` (live Sandbox configuration only); the caller enables it with
   * `erp.confirmAfterInclude`, off by default.
   */
  async confirmOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<ConfirmOrderResult> {
    if (this.#orderWrite.mode !== 'live') throw new NotImplementedError(ORDER_WRITE_NOT_ENABLED_MESSAGE);
    const response = await this.#write(CONFIRMAR_NOTA_PATH, buildConfirmarNotaRequestText(erpOrderNumber), options?.signal);
    return parseConfirmarNotaResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
  }

  /**
   * CACSP.excluirNotas (F-51, edit = delete and recreate). Same gate as `includeOrder`: live Sandbox configuration only, no HTTP
   * call otherwise. The caller has ALREADY re-read `readOrderEditFacts` live and the domain predicate allowed it.
   */
  async deleteOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<DeleteOrderResult> {
    if (this.#orderWrite.mode !== 'live') throw new NotImplementedError(ORDER_WRITE_NOT_ENABLED_MESSAGE);
    const response = await this.#write(EXCLUIR_NOTAS_PATH, buildExcluirNotasRequestText(erpOrderNumber), options?.signal);
    return parseExcluirNotasResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
  }

  /**
   * Edit eligibility facts, SELECT only, batched. Reuses the stage read (header, release lines, invoicing link) and adds the
   * financial records: a TGFFIN row is DEFINITIVE when PROVISAO is not 'S' or DHBAIXA is filled (an unconfirmed order already
   * carries one provisional title, F-51/§9.69). Any failed query fails the whole call: fail-closed, nothing is guessed.
   */
  async readOrderEditFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderEditReading[]> {
    const stages = await this.readOrderStageFacts(erpOrderNumbers, options);
    const definitive = new Set<number>();
    for (let start = 0; start < erpOrderNumbers.length; start += RELEASE_READ_CHUNK) {
      const list = erpOrderNumbers.slice(start, start + RELEASE_READ_CHUNK).join(',');
      const columns = ['NUNOTA', 'DHBAIXA', 'PROVISAO'] as const;
      const found = await this.#query(`SELECT NUNOTA, DHBAIXA, PROVISAO FROM TGFFIN WHERE NUNOTA IN (${list})`, columns, options?.signal);
      found.rows.forEach((cells, index) => {
        const row = new RowReader('orders', columns, cells, index);
        if (textCell(cells[1]) !== null || textCell(cells[2]) !== 'S') definitive.add(row.int('NUNOTA'));
      });
    }
    return stages.map((stage): ErpOrderEditReading => ({
      erpOrderNumber: stage.erpOrderNumber,
      found: stage.found,
      codtipoper: stage.codtipoper,
      statusNota: stage.statusNota,
      orderCargo: stage.orderCargo,
      hasReleaseLines: (stage.releaseLines ?? []).length > 0 || stage.pendingReleases.length > 0,
      hasInvoiceLink: stage.hasInvoiceLink,
      hasDefinitiveFinancial: definitive.has(stage.erpOrderNumber),
    }));
  }

  // ---- profile photo write (spike S1.8) ----------------------------------------------------------
  //
  // Refuses with `NotImplementedError` and NO network call unless the worker configuration opened the switch (validated at boot:
  // staging + live + sandbox + Sandbox host). The wire format lives in `write/profile-photo-wire.ts` (NEEDS VALIDATION).

  async writeUserPhoto(request: UserPhotoWriteRequest, options?: UserPhotoCallOptions): Promise<void> {
    if (!this.#profilePhotoWrite.enabled) throw new NotImplementedError(PROFILE_PHOTO_WRITE_NOT_ENABLED_MESSAGE);
    const upload = buildUserPhotoUpload(request); // validation errors leave here, before any call
    const body = buildUserPhotoRequestText(request);
    // Binary path: the file goes to the session first, then the save references it (the ERP stored base64 and hex JSON text as text).
    const uploaded = await this.#write(USER_PHOTO_UPLOAD_PATH, '', options?.signal, { contentType: upload.contentType, binary: upload.body });
    parseUserPhotoUploadResponse(uploaded.status, uploaded.body, parseRetryAfterMs(uploaded.headers['retry-after']));
    const response = await this.#write(USER_SAVE_RECORD_PATH, body, options?.signal);
    parseUserPhotoResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
  }

  // ---- customer (partner) write (D-AR) ----------------------------------------------------------
  //
  // Every partner operation (reads included, so a closed gateway cannot be probed by accident) refuses with
  // `NotImplementedError` and NO network call unless the worker configuration is the customer-write switch of the Sandbox
  // (`customerWrite.enabled`, validated at boot: staging + live + sandbox + Sandbox host + dedicated origin column).
  // The wire format lives in `write/partner-wire.ts` and is NEEDS VALIDATION until the Sandbox test (plan T1-T9).

  #assertCustomerWrite(originField?: string): string {
    const field = this.#customerWrite.originField;
    if (!this.#customerWrite.enabled || field === null || (originField !== undefined && originField !== field)) {
      throw new NotImplementedError(PARTNER_WRITE_NOT_ENABLED_MESSAGE);
    }
    return field;
  }

  /** The caller has ALREADY proven by `findPartnerByOrigin` and `findPartnerByDocument` that the partner is absent (SNK-4). */
  async upsertPartner(request: PartnerWriteRequest, options?: PartnerCallOptions): Promise<PartnerWriteResult> {
    this.#assertCustomerWrite(request.originField);
    const body = buildPartnerCreateRequestText(request); // validation errors leave here, before any call
    const response = await this.#write(PARTNER_SAVE_RECORD_PATH, body, options?.signal);
    return parsePartnerSaveResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
  }

  /**
   * Address registry creation (owner instruction 2026-11-26: Sandbox only, TSIBAI/TSIEND only). Idempotent (SNK-4): the live lookup by
   * name (no accents, no case) runs first and a hit is returned as is; the row is created only when absent. When the save answer
   * carries no key, the row is read back by name, never guessed. NEEDS VALIDATION: entity names, and key generation
   * (see `write/registry-wire.ts`); the end-to-end Sandbox registration test validates the real write.
   * The guard `#assertCustomerWrite` limits every write to the customer-write switch of the Sandbox (SNK-3).
   */
  // Concurrency guarantee: customer delivery is one pg-boss queue worked with localConcurrency 1 and a sequential batch in the single
  // Worker process (STACK-2), so two registrations never create the same name at once; the live lookup by normalized name before
  // each save then makes a retry find, never duplicate, the row.
  async ensureNeighborhood(text: string, options?: PartnerCallOptions): Promise<EnsuredAddressEntry> {
    this.#assertCustomerWrite();
    const name = neighborhoodName(text);
    const lookup = async (): Promise<number | null> => {
      const found = await this.#query(neighborhoodLookupSql(name), NEIGHBORHOOD_LOOKUP_COLUMNS, options?.signal);
      const row = found.rows[0];
      return row === undefined ? null : new RowReader('neighborhoods', NEIGHBORHOOD_LOOKUP_COLUMNS, row, 0).int('CODBAI');
    };
    const existing = await lookup();
    if (existing !== null) return { code: existing, created: false };
    const date = erpDate(new Date(this.#now()), this.#dbUtcOffsetMinutes);
    const response = await this.#write(REGISTRY_SAVE_RECORD_PATH, buildNeighborhoodCreateText(name, date), options?.signal);
    const key = parseRegistrySaveResponse('neighborhood', response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
    return { code: key ?? (await this.#readBackOrFail(lookup, 'neighborhood')), created: true };
  }

  async ensureStreet(text: string, options?: PartnerCallOptions): Promise<EnsuredAddressEntry> {
    this.#assertCustomerWrite();
    const name = streetName(text);
    const lookup = async (): Promise<number | null> => {
      const found = await this.#query(streetLookupSql(name), STREET_LOOKUP_COLUMNS, options?.signal);
      const row = found.rows[0];
      return row === undefined ? null : new RowReader('streets', STREET_LOOKUP_COLUMNS, row, 0).int('CODEND');
    };
    const existing = await lookup();
    if (existing !== null) return { code: existing, created: false };
    const date = erpDate(new Date(this.#now()), this.#dbUtcOffsetMinutes);
    const response = await this.#write(REGISTRY_SAVE_RECORD_PATH, buildStreetCreateText(name, date), options?.signal);
    const key = parseRegistrySaveResponse('street', response.status, response.body, parseRetryAfterMs(response.headers['retry-after']));
    return { code: key ?? (await this.#readBackOrFail(lookup, 'street')), created: true };
  }

  /** The save succeeded without a key: the row must exist by name; if it does not, the answer is ambiguous and is retried (re-checked first). */
  async #readBackOrFail(lookup: () => Promise<number | null>, kind: string): Promise<number> {
    const code = await lookup();
    if (code === null) {
      throw new SankhyaGatewayError('temporary', {
        code: 'missing_registry_code',
        message: `The ERP accepted the ${kind} but the row was not found by name; it is looked up again before any new write.`,
      });
    }
    return code;
  }

  async findPartnerByOrigin(originField: string, originKey: string, options?: PartnerCallOptions): Promise<ErpPartnerRef | null> {
    this.#assertCustomerWrite(originField);
    if (!isValidOriginField(originField)) throw invalidPartnerQuery('the origin field name is not valid');
    if (!PARTNER_ORIGIN_KEY_PATTERN.test(originKey)) throw invalidPartnerQuery("the origin key is not 'force:<uuid>'");
    const columns = ['CODPARC', 'CGC_CPF'] as const;
    // Both values are strictly validated above: nothing external reaches the SQL text unchecked.
    const result = await this.#query(`SELECT CODPARC, CGC_CPF FROM TGFPAR WHERE ${originField} = '${originKey}'`, columns, options?.signal);
    if (result.rows.length === 0) return null;
    const rows = result.rows.map((cells, index) => new RowReader('customers', columns, cells, index));
    const codes = [...new Set(rows.map((row) => row.int('CODPARC')))];
    if (codes.length > 1) throw ambiguousPartner('ambiguous_origin', codes, 'origin key');
    const row = rows[0] as RowReader;
    return { code: row.int('CODPARC'), originKey, document: documentDigits(row.nullableText('CGC_CPF')) };
  }

  async findPartnerByDocument(document: string, options?: PartnerCallOptions): Promise<ErpPartnerRef | null> {
    const originField = this.#assertCustomerWrite();
    if (!isValidOriginField(originField)) throw invalidPartnerQuery('the configured origin field name is not valid');
    const digits = document.replace(/\D/g, '');
    if (document !== digits || !/^(\d{11}|\d{13,14})$/.test(digits)) throw invalidPartnerQuery('the document must be 11 digits (CPF) or 13/14 digits (CNPJ, with or without the leading zero)');
    const candidates = documentCandidates(digits);
    const columns = ['CODPARC', 'CGC_CPF', 'ORIGEM'] as const;
    const list = candidates.map((candidate) => `'${candidate}'`).join(', ');
    const result = await this.#query(`SELECT CODPARC, CGC_CPF, ${originField} AS ORIGEM FROM TGFPAR WHERE CGC_CPF IN (${list})`, columns, options?.signal);
    if (result.rows.length === 0) return null;
    const rows = result.rows.map((cells, index) => new RowReader('customers', columns, cells, index));
    const codes = [...new Set(rows.map((row) => row.int('CODPARC')))];
    if (codes.length > 1) throw ambiguousPartner('ambiguous_document', codes, 'document');
    const row = rows[0] as RowReader;
    const stored = documentDigits(row.nullableText('CGC_CPF'));
    // A stored 13-digit CNPJ is the same company as its 14-digit form (lost leading zero): report the form that was asked.
    const same = stored !== null && candidates.includes(stored);
    return { code: row.int('CODPARC'), originKey: row.nullableText('ORIGEM'), document: same ? digits : stored };
  }

  async readWrittenPartner(code: number, options?: PartnerCallOptions): Promise<Customer | null> {
    this.#assertCustomerWrite();
    if (!Number.isInteger(code) || code < 1) throw invalidPartnerQuery('the partner code is not a positive integer');
    const result = await this.#query(
      `SELECT ${CUSTOMER_SPEC.select.join(', ')} FROM TGFPAR WHERE CODPARC = ${code}`,
      CUSTOMER_SPEC.columns,
      options?.signal,
    );
    if (result.rows.length === 0) return null;
    if (result.rows.length > 1) throw ambiguousPartner('ambiguous_origin', [code], 'code');
    const mapped = CUSTOMER_SPEC.map(new RowReader(CUSTOMER_SPEC.entity, CUSTOMER_SPEC.columns, result.rows[0] ?? [], 0), {
      dbUtcOffsetMinutes: this.#dbUtcOffsetMinutes,
    });
    if (isRowDiscard(mapped)) return null;
    // Only a CNPJ can have 13 digits (lost leading zero): compared with the zero restored.
    const document = mapped.document === null ? null : mapped.document.replace(/\D/g, '');
    return document !== null && document.length === 13 ? { ...mapped, document: `0${document}` } : mapped;
  }

  /**
   * Edit of an existing customer (D-AP, Sandbox only): the same closed switch as the create. The wire is NEEDS VALIDATION (T5): the
   * edit builder allows phone, e-mail and notes only and refuses contacts/addresses before any call.
   */
  async updatePartner(request: PartnerUpdateRequest, options?: PartnerCallOptions): Promise<void> {
    this.#assertCustomerWrite();
    const body = buildPartnerEditRequestText({ code: request.code, changes: { ...request.changes } }); // validation errors leave here
    const response = await this.#write(PARTNER_SAVE_RECORD_PATH, body, options?.signal);
    parsePartnerSaveResponse(response.status, response.body, parseRetryAfterMs(response.headers['retry-after']), false);
  }

  /** The reread of an edit. `OBSERVACOES` is NEEDS VALIDATION (not in the spike): a missing column surfaces as an ERP error, never a guess. */
  async readPartnerEditableFields(code: number, options?: PartnerCallOptions): Promise<PartnerEditableFields | null> {
    this.#assertCustomerWrite();
    if (!Number.isInteger(code) || code < 1) throw invalidPartnerQuery('the partner code is not a positive integer');
    const columns = ['CODPARC', 'TELEFONE', 'EMAIL', 'OBSERVACOES', 'CODTAB', 'CODVEND'] as const;
    const result = await this.#query(`SELECT CODPARC, TELEFONE, EMAIL, OBSERVACOES, CODTAB, CODVEND FROM TGFPAR WHERE CODPARC = ${code}`, columns, options?.signal);
    if (result.rows.length === 0) return null;
    if (result.rows.length > 1) throw ambiguousPartner('ambiguous_origin', [code], 'code');
    const row = new RowReader('customers', columns, result.rows[0] ?? [], 0);
    return { phone: row.nullableText('TELEFONE'), email: row.nullableText('EMAIL'), notes: row.nullableText('OBSERVACOES'), priceTableCode: row.nullableInt('CODTAB'), sellerCode: row.nullableInt('CODVEND') };
  }

  async findOrderByOrigin(originField: string, originId: string, options?: OrderCallOptions): Promise<ErpOrderRef | null> {
    // Both values reach the SQL text: strictly validated, never escaped-and-hoped.
    if (!isValidOriginField(originField)) throw invalidOrderQuery('the origin field name is not valid');
    if (!UUID_PATTERN.test(originId)) throw invalidOrderQuery('the origin id is not a UUID');
    const columns = ['NUNOTA', 'STATUSNOTA'] as const;
    const result = await this.#query(
      `SELECT NUNOTA, STATUSNOTA FROM TGFCAB WHERE ${originField} = '${originId.toLowerCase()}'`,
      columns,
      options?.signal,
    );
    if (result.rows.length === 0) return null;
    if (result.rows.length > 1) {
      // A duplicate already exists: the worker must stop and escalate, never pick one (K2).
      const numbers = result.rows.map((row, index) => new RowReader('orders', columns, row, index).int('NUNOTA'));
      throw new AmbiguousOriginError(numbers);
    }
    const reader = new RowReader('orders', columns, result.rows[0] ?? [], 0);
    return { erpOrderNumber: reader.int('NUNOTA'), confirmed: reader.nullableText('STATUSNOTA') === 'L' };
  }

  /**
   * Release facts of notes already included (NUNOTA known). SELECT only. Names validated by the owner in DBExplorer
   * (`sankhya-spike.md` 9.53); access of the integration user is still NEEDS VALIDATION in the Sandbox:
   * TGFCAB (STATUSNOTA, AD_STATUS, PENDENTE), TSILIB (TABELA = 'TGFCAB', NUCHAVE = NUNOTA: EVENTO, DHLIB, REPROVADO, VLRLIBERADO) and
   * VGFLIBEVE.DESCRICAO. The releasing user is never selected. Every number is validated as a positive integer before it
   * reaches the SQL text.
   */
  async readOrderReleaseFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderReleaseReading[]> {
    for (const number of erpOrderNumbers) {
      if (!Number.isInteger(number) || number < 1) throw invalidOrderQuery('the order number is not a positive integer');
    }
    const headers = new Map<number, { statusNota: string | null; adStatus: string | null; pending: string | null }>();
    const lines = new Map<number, Array<{ event: number; released: boolean; denied: boolean }>>();
    for (let start = 0; start < erpOrderNumbers.length; start += RELEASE_READ_CHUNK) {
      const list = erpOrderNumbers.slice(start, start + RELEASE_READ_CHUNK).join(',');
      const headerColumns = ['NUNOTA', 'STATUSNOTA', 'AD_STATUS', 'PENDENTE'] as const;
      const header = await this.#query(
        `SELECT NUNOTA, STATUSNOTA, AD_STATUS, PENDENTE FROM TGFCAB WHERE NUNOTA IN (${list})`,
        headerColumns,
        options?.signal,
      );
      header.rows.forEach((cells, index) => {
        const row = new RowReader('orders', headerColumns, cells, index);
        headers.set(row.int('NUNOTA'), { statusNota: textCell(cells[1]), adStatus: textCell(cells[2]), pending: textCell(cells[3]) });
      });
      const lineColumns = ['NUCHAVE', 'EVENTO', 'DHLIB', 'REPROVADO', 'VLRLIBERADO'] as const;
      const released = await this.#query(
        `SELECT NUCHAVE, EVENTO, DHLIB, REPROVADO, VLRLIBERADO FROM TSILIB WHERE TABELA = 'TGFCAB' AND NUCHAVE IN (${list})`,
        lineColumns,
        options?.signal,
      );
      released.rows.forEach((cells, index) => {
        const row = new RowReader('orders', lineColumns, cells, index);
        const key = row.int('NUCHAVE');
        const bucket = lines.get(key) ?? [];
        const releasedAt = textCell(cells[2]);
        const amountText = textCell(cells[4]);
        const amount = amountText === null ? Number.NaN : Number(amountText.replace(',', '.'));
        bucket.push({
          event: row.int('EVENTO'),
          released: releasedAt !== null,
          // Vidya rule: REPROVADO = 'S', or released (dated) with VLRLIBERADO = 0.
          denied: isReleaseLineDenied({ released: releasedAt !== null, reproved: textCell(cells[3]) === 'S', releasedAmount: Number.isFinite(amount) ? amount : null }),
        });
        lines.set(key, bucket);
      });
    }
    const descriptions = await this.#releaseEventDescriptions([...lines.values()].flatMap((bucket) => bucket.map((line) => line.event)), options);
    const { facts: billing, failed: billingFailed } = await this.#billingFacts(erpOrderNumbers, new Set(headers.keys()), options);
    return erpOrderNumbers.map((erpOrderNumber): ErpOrderReleaseReading => {
      const header = headers.get(erpOrderNumber);
      const billingPart = billing.get(erpOrderNumber);
      const billingErrorCode = billingFailed.get(erpOrderNumber);
      const mapped: ErpReleaseLineReading[] = (lines.get(erpOrderNumber) ?? []).map((line) => ({
        ...line,
        description: descriptions.get(line.event) ?? null,
      }));
      return {
        erpOrderNumber,
        found: header !== undefined,
        statusNota: header?.statusNota ?? null,
        adStatus: header?.adStatus ?? null,
        pending: header?.pending ?? null,
        lines: mapped,
        ...(billingPart === undefined ? {} : { billing: billingPart }),
        ...(billingErrorCode === undefined ? {} : { billingErrorCode }),
      };
    });
  }

  /**
   * Order stage facts (owner production survey 2026-11-23), SELECT only, batched by note number: TGFCAB header
   * (CODTIPOPER, STATUSNOTA, PENDENTE, ORDEMCARGA), pending TSILIB lines (TABELA = 'TGFCAB', DHLIB IS NULL: EVENTO, SEQCASCATA) and
   * the TGFVAR link with the NUMNOTA of the linked note. Column names come from the owner's production survey; the integration
   * user's access to them in the Sandbox is NEEDS VALIDATION (docs/sankhya-spike.md, order stage block). Any failed query fails
   * the whole call (a gateway error): the caller keeps what it stored; nothing is guessed from a partial read.
   */
  async readOrderStageFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStageReading[]> {
    for (const number of erpOrderNumbers) {
      if (!Number.isInteger(number) || number < 1) throw invalidOrderQuery('the order number is not a positive integer');
    }
    const signal = options?.signal;
    const headers = new Map<number, { codtipoper: number | null; statusNota: string | null; pending: string | null; orderCargo: number | null }>();
    const releases = new Map<number, Array<{ event: number; cascadeSequence: number | null; assignedUserCode?: number | null }>>();
    const assigneeErrors = new Map<number, string>();
    const reprovedNotes = new Set<number>();
    const releaseLines = new Map<number, Array<{ event: number; cascadeSequence: number | null; released: boolean; reproved: boolean }>>();
    const links = new Map<number, Set<number>>();
    const numbers = new Map<number, number | null>();
    const extras = new Map<number, NonNullable<ErpOrderStageReading['header']>>();
    for (let start = 0; start < erpOrderNumbers.length; start += RELEASE_READ_CHUNK) {
      const list = erpOrderNumbers.slice(start, start + RELEASE_READ_CHUNK).join(',');
      const headerColumns = ['NUNOTA', 'CODTIPOPER', 'STATUSNOTA', 'PENDENTE', 'ORDEMCARGA'] as const;
      const header = await this.#query(`SELECT NUNOTA, CODTIPOPER, STATUSNOTA, PENDENTE, ORDEMCARGA FROM TGFCAB WHERE NUNOTA IN (${list})`, headerColumns, signal);
      header.rows.forEach((cells, index) => {
        const row = new RowReader('orders', headerColumns, cells, index);
        headers.set(row.int('NUNOTA'), {
          codtipoper: row.nullableInt('CODTIPOPER'),
          statusNota: textCell(cells[2]),
          pending: textCell(cells[3]),
          orderCargo: row.nullableInt('ORDEMCARGA'),
        });
      });
      // Header of the note (operation is above): negotiation, values and last change. SOFT: a refused query keeps the stage valid.
      const extraColumns = ['NUNOTA', 'CODTIPVENDA', 'VLRNOTA', 'VLRIPI', 'DTALTER', 'CODEMP'] as const;
      try {
        const extra = await this.#query(
          `SELECT NUNOTA, CODTIPVENDA, VLRNOTA, VLRIPI, TO_CHAR(DTALTER, 'YYYY-MM-DD HH24:MI:SS') DTALTER, CODEMP FROM TGFCAB WHERE NUNOTA IN (${list})`,
          extraColumns,
          signal,
        );
        extra.rows.forEach((cells, index) => {
          const row = new RowReader('orders', extraColumns, cells, index);
          const changed = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(textCell(cells[4]) ?? '');
          extras.set(row.int('NUNOTA'), {
            negotiationTypeCode: row.nullableInt('CODTIPVENDA'),
            totalAmount: row.nullableDecimal('VLRNOTA'),
            ipiAmount: row.nullableDecimal('VLRIPI'),
            changedAt: changed === null ? null : `${changed[1]}T${changed[2]}-03:00`,
            companyCode: ((code) => (code !== null && code > 0 ? code : null))(row.nullableInt('CODEMP')),
          });
        });
      } catch (error) {
        if (!(error instanceof SankhyaGatewayError)) throw error;
      }
      const releaseColumns = ['NUCHAVE', 'EVENTO', 'SEQCASCATA'] as const;
      const pending = await this.#query(
        `SELECT NUCHAVE, EVENTO, SEQCASCATA FROM TSILIB WHERE TABELA = 'TGFCAB' AND DHLIB IS NULL AND NUCHAVE IN (${list})`,
        releaseColumns,
        signal,
      );
      pending.rows.forEach((cells, index) => {
        const row = new RowReader('orders', releaseColumns, cells, index);
        const key = row.int('NUCHAVE');
        const bucket = releases.get(key) ?? [];
        bucket.push({ event: row.int('EVENTO'), cascadeSequence: row.nullableInt('SEQCASCATA') });
        releases.set(key, bucket);
      });
      // Release queue: the assigned releaser (CODUSULIB) is read apart and SOFT. The column is NEEDS VALIDATION in the Sandbox
      // (docs/sankhya-spike.md 9.61); if the ERP refuses this one query the stage above stays valid, only the assignee is unknown.
      const assigneeColumns = ['NUCHAVE', 'EVENTO', 'SEQCASCATA', 'CODUSULIB'] as const;
      try {
        const assignees = await this.#query(
          `SELECT NUCHAVE, EVENTO, SEQCASCATA, CODUSULIB FROM TSILIB WHERE TABELA = 'TGFCAB' AND DHLIB IS NULL AND NUCHAVE IN (${list})`,
          assigneeColumns,
          signal,
        );
        assignees.rows.forEach((cells, index) => {
          const row = new RowReader('orders', assigneeColumns, cells, index);
          const event = row.int('EVENTO');
          const sequence = row.nullableInt('SEQCASCATA');
          const line = releases.get(row.int('NUCHAVE'))?.find((candidate) => candidate.event === event && candidate.cascadeSequence === sequence && candidate.assignedUserCode === undefined);
          if (line !== undefined) line.assignedUserCode = row.nullableInt('CODUSULIB');
        });
      } catch (error) {
        if (!(error instanceof SankhyaGatewayError)) throw error;
        for (const number of erpOrderNumbers.slice(start, start + RELEASE_READ_CHUNK)) assigneeErrors.set(number, error.code);
      }
      const linkColumns = ['NUNOTAORIG', 'NUNOTA'] as const;
      const linked = await this.#query(`SELECT NUNOTAORIG, NUNOTA FROM TGFVAR WHERE NUNOTAORIG IN (${list})`, linkColumns, signal);
      linked.rows.forEach((cells, index) => {
        const row = new RowReader('orders', linkColumns, cells, index);
        const bucket = links.get(row.int('NUNOTAORIG')) ?? new Set<number>();
        bucket.add(row.int('NUNOTA'));
        links.set(row.int('NUNOTAORIG'), bucket);
      });
      // Every TSILIB line of the note, released or not, in one hard read: "Barrado" (owner rule 2026-11-24: any line with REPROVADO = 'S')
      // and the awaited release level (owner decision 2026-11-25: lowest SEQCASCATA of a pending EVENTO 44 line; no line at all = not
      // confirmed in Sankhya yet). A failure fails the call, nothing is guessed (DHLIB and REPROVADO already read by readOrderReleaseFacts).
      const allLineColumns = ['NUCHAVE', 'EVENTO', 'SEQCASCATA', 'DHLIB', 'REPROVADO'] as const;
      const allLines = await this.#query(
        `SELECT NUCHAVE, EVENTO, SEQCASCATA, DHLIB, REPROVADO FROM TSILIB WHERE TABELA = 'TGFCAB' AND NUCHAVE IN (${list})`,
        allLineColumns,
        signal,
      );
      allLines.rows.forEach((cells, index) => {
        const row = new RowReader('orders', allLineColumns, cells, index);
        const key = row.int('NUCHAVE');
        const reprovedLine = textCell(cells[4]) === 'S';
        if (reprovedLine) reprovedNotes.add(key);
        const bucket = releaseLines.get(key) ?? [];
        bucket.push({ event: row.int('EVENTO'), cascadeSequence: row.nullableInt('SEQCASCATA'), released: textCell(cells[3]) !== null, reproved: reprovedLine });
        releaseLines.set(key, bucket);
      });
    }
    const saleNotes = [...new Set([...links.values()].flatMap((set) => [...set]))];
    for (let start = 0; start < saleNotes.length; start += RELEASE_READ_CHUNK) {
      const list = saleNotes.slice(start, start + RELEASE_READ_CHUNK).join(',');
      const numberColumns = ['NUNOTA', 'NUMNOTA'] as const;
      const found = await this.#query(`SELECT NUNOTA, NUMNOTA FROM TGFCAB WHERE NUNOTA IN (${list})`, numberColumns, signal);
      found.rows.forEach((cells, index) => {
        const row = new RowReader('orders', numberColumns, cells, index);
        numbers.set(row.int('NUNOTA'), row.nullableInt('NUMNOTA'));
      });
    }
    return erpOrderNumbers.map((erpOrderNumber): ErpOrderStageReading => {
      const header = headers.get(erpOrderNumber);
      // The earliest linked note that has a number (lowest NUNOTA) gives the invoice number.
      const linkedNotes = [...(links.get(erpOrderNumber) ?? [])].sort((a, b) => a - b);
      const invoiceNumber = linkedNotes.map((note) => numbers.get(note) ?? null).find((value) => value !== null && value > 0) ?? null;
      return {
        erpOrderNumber,
        found: header !== undefined,
        codtipoper: header?.codtipoper ?? null,
        ...(extras.has(erpOrderNumber) ? { header: extras.get(erpOrderNumber) as NonNullable<ErpOrderStageReading['header']> } : {}),
        statusNota: header?.statusNota ?? null,
        pending: header?.pending ?? null,
        orderCargo: header?.orderCargo ?? null,
        pendingReleases: releases.get(erpOrderNumber) ?? [],
        hasReprovedRelease: reprovedNotes.has(erpOrderNumber),
        releaseLines: releaseLines.get(erpOrderNumber) ?? [],
        ...(assigneeErrors.has(erpOrderNumber) ? { assigneeReadErrorCode: assigneeErrors.get(erpOrderNumber) as string } : {}),
        hasInvoiceLink: linkedNotes.length > 0,
        invoiceNumber,
      };
    });
  }

  /**
   * Billing facts, SELECT only, on known NUNOTA in batches (NEEDS VALIDATION in the Sandbox, `sankhya-spike.md` billing
   * entry): cancellation = absent from TGFCAB and present in TGFCAB_EXC / TGFCAN; invoicing = TGFVAR.NUNOTAORIG to a sale
   * note (TIPMOV 'V', STATUSNOTA 'L') with the earliest DTFATUR and the NF-e authorisation (STATUSNFE 'A' AND DHPROTOC filled,
   * validated in the Sandbox 2026-11-10); items = TGFITE QTDNEG / QTDENTREGUE / PENDENTE (never QTDFAT, QTDCONFERIDA or
   * AD_QTDFALTA). It never fails silently and never guesses from a partial read: if ANY billing query of a batch fails
   * (a gateway error of any class), the batch has no billing facts, its orders carry the error code (no order data) and the
   * caller keeps the previously stored billing state. A non-gateway error (e.g. an abort) is thrown.
   */
  async #billingFacts(
    erpOrderNumbers: readonly number[],
    present: ReadonlySet<number>,
    options?: OrderCallOptions,
  ): Promise<{ facts: Map<number, ErpBillingReading>; failed: Map<number, string> }> {
    const result = new Map<number, ErpBillingReading>();
    const failed = new Map<number, string>();
    const soft = <C extends readonly string[]>(sql: string, columns: C) => this.#query(sql, columns, options?.signal);
    for (let start = 0; start < erpOrderNumbers.length; start += RELEASE_READ_CHUNK) {
      const chunk = erpOrderNumbers.slice(start, start + RELEASE_READ_CHUNK);
      const chunkResult = new Map<number, ErpBillingReading>();
      try {
      const list = chunk.join(',');
      const missing = chunk.filter((number) => !present.has(number));
      const cancelledSet = new Set<number>();
      if (missing.length > 0) {
        for (const table of ['TGFCAB_EXC', 'TGFCAN'] as const) {
          const found = await soft(`SELECT NUNOTA FROM ${table} WHERE NUNOTA IN (${missing.join(',')})`, ['NUNOTA'] as const);
          found.rows.forEach((cells, index) => cancelledSet.add(new RowReader('orders', ['NUNOTA'], cells, index).int('NUNOTA')));
        }
      }
      // Sale notes linked to the order notes.
      const linkColumns = ['NUNOTAORIG', 'NUNOTA'] as const;
      const links = await soft(`SELECT NUNOTAORIG, NUNOTA FROM TGFVAR WHERE NUNOTAORIG IN (${list})`, linkColumns);
      const saleOf = new Map<number, Set<number>>();
      links.rows.forEach((cells, index) => {
        const row = new RowReader('orders', linkColumns, cells, index);
        const bucket = saleOf.get(row.int('NUNOTAORIG')) ?? new Set<number>();
        bucket.add(row.int('NUNOTA'));
        saleOf.set(row.int('NUNOTAORIG'), bucket);
      });
      const saleNumbers = [...new Set([...saleOf.values()].flatMap((set) => [...set]))];
      const sales = new Map<number, { invoicedAt: string | null; nfe: boolean; total: string | null }>();
      if (saleNumbers.length > 0) {
        const saleColumns = ['NUNOTA', 'DTFATUR', 'STATUSNFE', 'DHPROTOC', 'VLRNOTA'] as const;
        const found = await soft(
          `SELECT NUNOTA, DTFATUR, STATUSNFE, DHPROTOC, VLRNOTA FROM TGFCAB WHERE TIPMOV = 'V' AND STATUSNOTA = 'L' AND NUNOTA IN (${saleNumbers.join(',')})`,
          saleColumns,
        );
        found.rows.forEach((cells, index) => {
          const row = new RowReader('orders', saleColumns, cells, index);
          sales.set(row.int('NUNOTA'), {
            invoicedAt: isoDateOfCell(cells[1]),
            nfe: textCell(cells[2]) === 'A' && textCell(cells[3]) !== null,
            // Same SELECT as the date: the value of the invoiced note (unreadable = no value, never a guess).
            total: (() => {
              const parsed = decimalFromCell(cells[4] ?? null);
              return parsed.ok ? parsed.value : null;
            })(),
          });
        });
      }
      // Items of the notes that exist.
      const itemColumns = ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'QTDNEG', 'QTDENTREGUE', 'PENDENTE'] as const;
      const itemRows = await soft(
        `SELECT NUNOTA, SEQUENCIA, CODPROD, QTDNEG, QTDENTREGUE, PENDENTE FROM TGFITE WHERE NUNOTA IN (${list}) ORDER BY NUNOTA, SEQUENCIA`,
        itemColumns,
      );
      const itemsOf = new Map<number, ErpBillingItemReading[]>();
      itemRows.rows.forEach((cells, index) => {
        const row = new RowReader('orders', itemColumns, cells, index);
        const quantity = (position: number): string => {
          const parsed = decimalFromCell(cells[position] ?? '0');
          return parsed.ok ? parsed.value : '0';
        };
        const key = row.int('NUNOTA');
        const bucket = itemsOf.get(key) ?? [];
        bucket.push({ sequence: row.int('SEQUENCIA'), productCode: row.int('CODPROD'), ordered: quantity(3), delivered: quantity(4), pending: textCell(cells[5]) });
        itemsOf.set(key, bucket);
      });
      for (const number of chunk) {
        const invoicedNotes = [...(saleOf.get(number) ?? [])].flatMap((sale) => {
          const found = sales.get(sale);
          return found === undefined ? [] : [found];
        });
        const dates = invoicedNotes.flatMap((sale) => (sale.invoicedAt === null ? [] : [sale.invoicedAt])).sort();
        chunkResult.set(number, {
          cancelled: !present.has(number) && cancelledSet.has(number),
          invoiced: invoicedNotes.length > 0,
          invoicedAt: dates[0] ?? null,
          nfeAuthorized: invoicedNotes.some((sale) => sale.nfe),
          invoiceTotal: sumInvoiceTotals(invoicedNotes.map((sale) => sale.total)),
          items: present.has(number) ? (itemsOf.get(number) ?? []) : [],
        });
      }
      } catch (error) {
        if (!(error instanceof SankhyaGatewayError)) throw error;
        // Any failed query: no facts for this batch (never a partial guess) and the code goes up to be logged.
        for (const number of chunk) failed.set(number, error.code);
        continue;
      }
      for (const [number, facts] of chunkResult) result.set(number, facts);
    }
    return { facts: result, failed };
  }

  /**
   * VGFLIBEVE.DESCRICAO of the events seen. The description is a label only: if the ERP refuses this one query as invalid
   * (an unvalidated column), the release STATE is still delivered, with no descriptions; any other failure is thrown.
   */
  async #releaseEventDescriptions(events: readonly number[], options?: OrderCallOptions): Promise<Map<number, string>> {
    const distinct = [...new Set(events)].sort((a, b) => a - b);
    const result = new Map<number, string>();
    if (distinct.length === 0) return result;
    const columns = ['EVENTO', 'DESCRICAO'] as const;
    let response;
    try {
      response = await this.#query(`SELECT EVENTO, DESCRICAO FROM VGFLIBEVE WHERE EVENTO IN (${distinct.join(',')})`, columns, options?.signal);
    } catch (error) {
      if (error instanceof SankhyaGatewayError && error.kind === 'validation') return result;
      throw error;
    }
    response.rows.forEach((cells, index) => {
      const row = new RowReader('orders', columns, cells, index);
      const text = textCell(cells[1]);
      // Control characters are stripped on purpose (display label from the ERP).
      // eslint-disable-next-line no-control-regex
      if (text !== null) result.set(row.int('EVENTO'), text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100));
    });
    return result;
  }

  /** NEEDS VALIDATION (spike 9.48 item 9): where the ERP status facts live is not known; no query is invented. */
  readOrderStatusFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStatusReading[]> {
    void erpOrderNumbers;
    void options;
    return Promise.reject(
      new NotImplementedError('readOrderStatusFacts: the source of the ERP order status is not validated. NEEDS VALIDATION (SNK-7 P2, spike 9.48).'),
    );
  }

  async readWrittenOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<WrittenOrder | null> {
    if (!Number.isInteger(erpOrderNumber) || erpOrderNumber < 1) throw invalidOrderQuery('the order number is not a positive integer');
    const headerColumns = ['NUNOTA', 'STATUSNOTA', 'VLRNOTA', 'VLRIPI'] as const;
    const header = await this.#query(
      `SELECT NUNOTA, STATUSNOTA, VLRNOTA, VLRIPI FROM TGFCAB WHERE NUNOTA = ${erpOrderNumber}`,
      headerColumns,
      options?.signal,
    );
    if (header.rows.length === 0) return null;
    const reader = new RowReader('orders', headerColumns, header.rows[0] ?? [], 0);
    const itemColumns = ['CODPROD', 'QTDNEG', 'VLRUNIT', 'PERCDESC', 'VLRDESC', 'VLRIPI'] as const;
    const itemRows = await this.#query(
      `SELECT CODPROD, QTDNEG, VLRUNIT, PERCDESC, VLRDESC, VLRIPI FROM TGFITE WHERE NUNOTA = ${erpOrderNumber} ORDER BY CODPROD`,
      itemColumns,
      options?.signal,
    );
    const items: WrittenOrderItem[] = itemRows.rows.map((cells, index) => {
      const row = new RowReader('orders', itemColumns, cells, index);
      const decimal = (column: (typeof itemColumns)[number]) => {
        const parsed = decimalFromCell(cells[itemColumns.indexOf(column)]);
        if (!parsed.ok) return row.reject(column, parsed.problem);
        return parsed.value;
      };
      const rawDiscount = cells[itemColumns.indexOf('PERCDESC')];
      const rawAmount = cells[itemColumns.indexOf('VLRDESC')];
      const rawIpi = cells[itemColumns.indexOf('VLRIPI')];
      return {
        productCode: row.int('CODPROD'),
        quantity: decimal('QTDNEG'),
        unitPrice: decimal('VLRUNIT'),
        discountPercent: rawDiscount === null || rawDiscount === undefined ? null : decimal('PERCDESC'),
        discountAmount: rawAmount === null || rawAmount === undefined ? null : decimal('VLRDESC'),
        ipiAmount: rawIpi === null || rawIpi === undefined ? null : decimal('VLRIPI'),
      };
    });
    const headerDecimal = (column: 'VLRNOTA' | 'VLRIPI'): string | null => {
      const cell = (header.rows[0] ?? [])[headerColumns.indexOf(column)];
      if (cell === null || cell === undefined) return null;
      const parsed = decimalFromCell(cell);
      if (!parsed.ok) return reader.reject(column, parsed.problem);
      return parsed.value;
    };
    return {
      erpOrderNumber: reader.int('NUNOTA'),
      confirmed: reader.nullableText('STATUSNOTA') === 'L',
      totalAmount: headerDecimal('VLRNOTA'),
      ipiAmount: headerDecimal('VLRIPI'),
      items,
    };
  }

  /**
   * The single exit point for ERP writes: Sandbox allow-list (SNK-7 S2) AND the installation
   * allow-list, serialized with every other request, one token renewal on 403 (the gateway rejected
   * the token before running the service, so nothing was written).
   */
  #write(path: string, body: string, signal?: AbortSignal, raw?: { readonly contentType: string; readonly binary: Uint8Array }): Promise<HttpResponse> {
    const run = this.#queue.then(async () => {
      signal?.throwIfAborted();
      const send = async (): Promise<HttpResponse> => {
        const token = await this.#tokens.getToken(signal);
        const url = `${this.#origin}${path}`;
        if (this.#environmentKind === 'production') {
          // PROD-GL-5 / PROD-GL-7: the production gateway writes only with the order delivery in live mode, and only to the fixed production
          // hosts. Orders use the three order services; the customer write (PROD-GL-7) additionally uses the generic record save, and only
          // while its own switch is open (each partner, registry and photo operation also checks its own switch before any call).
          const orderService = this.#orderWrite.mode === 'live' && (path === INCLUIR_NOTA_PATH || path === CONFIRMAR_NOTA_PATH || path === EXCLUIR_NOTAS_PATH);
          const customerService = path === PARTNER_SAVE_RECORD_PATH && this.#customerWrite.enabled;
          if (!orderService && !customerService) {
            throw new GatewayConfigError(['Refusing a write: in production only the order services (include, confirm, delete, with the order delivery live) and, with the customer write open, the record save may be called (PROD-GL-5, PROD-GL-7).']);
          }
          assertProductionWriteHost(url, this.#productionWriteHosts);
        } else {
          assertSandboxHost(url);
        }
        assertRequestUrlAllowed(url, this.#allowedHosts);
        return this.#transport({
          method: 'POST',
          url,
          headers: {
            'content-type': raw?.contentType ?? 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token.reveal()}`,
          },
          body,
          ...(raw === undefined ? {} : { binaryBody: raw.binary }),
          timeoutMs: this.#includeTimeoutMs,
          signal,
        });
      };
      let response = await send();
      if (response.status === 403) {
        this.#tokens.invalidate();
        response = await send();
      }
      return response;
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  // ---- paging -------------------------------------------------------------------------------

  #paged<T>(spec: EntitySpec<T>, options?: ReadOptions, tally?: Record<string, number>): Snapshot<T> {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const gateway = this;
    return {
      async *[Symbol.asyncIterator]() {
        const signal = options?.signal;
        signal?.throwIfAborted();
        const context = { dbUtcOffsetMinutes: gateway.#dbUtcOffsetMinutes };
        const pageSize = gateway.#pageSize;
        let offset = 0;
        let total = 0;
        let discarded = 0;
        let previousKey: readonly number[] | null = null;

        for (;;) {
          signal?.throwIfAborted();
          const page = await gateway.#query(pageSql(spec, offset, pageSize), spec.columns, signal);
          const mapped: T[] = [];
          for (const [index, cells] of page.rows.entries()) {
            const result = spec.map(new RowReader(spec.entity, spec.columns, cells, index), context);
            if (isRowDiscard(result)) {
              // Counted as read (the ERP count includes it) but never delivered; the reason carries no value.
              discarded += 1;
              if (result.silent !== true) options?.onWarning?.(`${spec.entity}: row ${offset + index} discarded (${result.discarded}).`);
              continue;
            }
            const row = result;
            const key = spec.keyOf(row);
            if (previousKey !== null && compareKeys(key, previousKey) <= 0) {
              throw new SankhyaGatewayError('temporary', {
                code: 'snapshot_inconsistent',
                message: `${spec.entity}: rows came back duplicated or out of order between pages (the data may have changed during the read). The snapshot was rejected; retry.`,
              });
            }
            previousKey = key;
            mapped.push(row);
          }
          if (mapped.length > 0) yield mapped;
          total += mapped.length;
          offset += pageSize;
          if (page.rows.length < pageSize) break;
        }

        const counted = await gateway.#query(countSql(spec), ['TOTAL'], signal);
        const expected = new RowReader(spec.entity, ['TOTAL'], counted.rows[0] ?? [], 0).nullableInt('TOTAL');
        if (counted.rows.length !== 1 || expected === null || expected !== total + discarded) {
          throw new SankhyaGatewayError('temporary', {
            code: 'incomplete_snapshot',
            message: `${spec.entity}: the number of rows read does not match the ERP row count (the data may have changed during the read). The snapshot was rejected; retry.`,
          });
        }
        if (tally !== undefined) options?.onExcluded?.(spec.entity, { ...tally });
      },
    };
  }

  // ---- gateway call -------------------------------------------------------------------------

  /** Serializes requests: one in flight at a time (request limits are unmeasured, S0.2). */
  #query(sql: string, expectedColumns: readonly string[], signal?: AbortSignal): Promise<QueryResult> {
    const run = this.#queue.then(() => this.#execute(sql, expectedColumns, signal));
    // Keep the queue alive after a failure; the caller still sees the rejection through `run`.
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #execute(sql: string, expectedColumns: readonly string[], signal?: AbortSignal): Promise<QueryResult> {
    signal?.throwIfAborted();
    let response = await this.#send(sql, signal);
    if (response.status === 403) {
      // Expired or invalid bearer token (F-31, GTW3403): renew once and retry once.
      this.#tokens.invalidate();
      response = await this.#send(sql, signal);
    }
    return parseQueryResponse(response, expectedColumns);
  }

  async #send(sql: string, signal?: AbortSignal): Promise<HttpResponse> {
    const token = await this.#tokens.getToken(signal);
    const url = `${this.#origin}${GATEWAY_PATH}?serviceName=${QUERY_SERVICE}&outputType=json`;
    assertRequestUrlAllowed(url, this.#allowedHosts);
    return this.#transport({
      method: 'POST',
      url,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: `Bearer ${token.reveal()}`,
      },
      body: JSON.stringify({ serviceName: QUERY_SERVICE, requestBody: { sql } }),
      timeoutMs: this.#requestTimeoutMs,
      signal,
    });
  }
}

type QueryShape = Pick<EntitySpec<never>, 'select' | 'table' | 'where' | 'groupBy' | 'orderBy'>;

interface QueryResult {
  readonly rows: readonly (readonly unknown[])[];
}

function pageSql(spec: QueryShape, offset: number, pageSize: number): string {
  // Only integers we computed are interpolated; nothing external ever reaches the SQL text.
  return `SELECT ${spec.select.join(', ')} FROM ${spec.table}${whereClause(spec)}${groupClause(spec)} ORDER BY ${spec.orderBy} OFFSET ${offset} ROWS FETCH NEXT ${pageSize} ROWS ONLY`;
}

function countSql(spec: QueryShape): string {
  // An aggregating read counts groups, not rows.
  if (spec.groupBy !== undefined) {
    return `SELECT COUNT(*) AS TOTAL FROM (SELECT 1 AS X FROM ${spec.table}${whereClause(spec)}${groupClause(spec)})`;
  }
  return `SELECT COUNT(*) AS TOTAL FROM ${spec.table}${whereClause(spec)}`;
}

function groupClause(spec: QueryShape): string {
  return spec.groupBy === undefined ? '' : ` GROUP BY ${spec.groupBy}`;
}

function whereClause(spec: QueryShape): string {
  return spec.where === undefined ? '' : ` WHERE ${spec.where}`;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Notes per release query: the numbers sit in an IN list, so the text stays short. */
const RELEASE_READ_CHUNK = 100;

/** A scalar cell as trimmed text; null, undefined and blank are null (a numeric cell is read as its digits). */
function textCell(cell: unknown): string | null {
  if (cell === null || cell === undefined) return null;
  const text = typeof cell === 'string' ? cell.trim() : typeof cell === 'number' ? String(cell) : '';
  return text === '' ? null : text;
}

/** `YYYY-MM-DD` of a Sankhya date cell (`dd/mm/yyyy[ hh:mm:ss]` or ISO); null when absent or unreadable. */
function isoDateOfCell(cell: unknown): string | null {
  const text = textCell(cell);
  if (text === null) return null;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(text);
  if (br !== null) return `${br[3]}-${br[2]}-${br[1]}`;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return iso === null ? null : (iso[1] ?? null);
}

const PARTNER_ORIGIN_KEY_PATTERN = /^force:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function invalidPartnerQuery(detail: string): SankhyaGatewayError {
  return new SankhyaGatewayError('validation', { code: 'invalid_partner_query', message: `Partner lookup refused: ${detail}.` });
}

function ambiguousPartner(code: 'ambiguous_origin' | 'ambiguous_document', codes: readonly number[], what: string): SankhyaGatewayError {
  return new SankhyaGatewayError('permanent', {
    code,
    message: `More than one ERP partner carries the same ${what} (codes ${codes.join(', ')}); none adopted, nothing resent; manual reconciliation is required.`,
  });
}

/** Digits of a stored `CGC_CPF`; null when absent or empty. */
function documentDigits(cell: string | null): string | null {
  const digits = cell === null ? '' : cell.replace(/\D/g, '');
  return digits === '' ? null : digits;
}

function invalidOrderQuery(detail: string): SankhyaGatewayError {
  return new SankhyaGatewayError('validation', { code: 'invalid_order_query', message: `Order lookup refused: ${detail}.` });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidEnvelope(detail: string): SankhyaGatewayError {
  return new SankhyaGatewayError('validation', {
    code: 'invalid_gateway_response',
    message: `The ERP gateway response did not have the expected shape (${detail}).`,
  });
}

/**
 * Wire format from the public developer documentation (VALIDATED (docs)); the envelope fields
 * `status`, `statusMessage`, `responseBody.fieldsMetadata[].name`, `responseBody.rows`,
 * `responseBody.burstLimit` are confirmed by F-19/F-23 evidence. Anything else fails closed.
 */
export function parseQueryResponse(response: HttpResponse, expectedColumns: readonly string[]): QueryResult {
  if (response.status !== 200) {
    throw classifyHttpFailure(response.status, 'ERP query', parseRetryAfterMs(response.headers['retry-after']));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    throw invalidEnvelope('not JSON');
  }
  if (!isRecord(parsed)) throw invalidEnvelope('not an object');

  const status = parsed['status'];
  if (status === '0' || status === 0) {
    // HTTP 200 with status 0 = SQL/service error (F-19). Permanent: the same statement fails again.
    const message = typeof parsed['statusMessage'] === 'string' ? parsed['statusMessage'] : '';
    const oracleCode = /ORA-\d{5}/.exec(message)?.[0];
    throw new SankhyaGatewayError('permanent', {
      code: 'sql_error',
      message: `The ERP rejected the query${oracleCode ? ` (${oracleCode})` : ''}. Check that the integration user may read the table and that the schema matches the validated contract.`,
    });
  }
  if (status !== '1' && status !== 1) {
    throw new SankhyaGatewayError('temporary', {
      code: 'unknown_gateway_status',
      message: 'The ERP gateway returned an unrecognized status; treated as a temporary failure.',
    });
  }

  const body = parsed['responseBody'];
  if (!isRecord(body)) throw invalidEnvelope('responseBody missing');
  if (body['burstLimit'] === true || body['burstLimit'] === 'true') {
    throw new SankhyaGatewayError('validation', {
      code: 'burst_limit',
      message: 'The ERP truncated the result at its row cap (burstLimit); the page size must stay below the cap. The snapshot was rejected.',
    });
  }
  const metadata = body['fieldsMetadata'];
  const rows = body['rows'];
  if (!Array.isArray(metadata) || !Array.isArray(rows)) throw invalidEnvelope('fieldsMetadata/rows missing');
  const names = metadata.map((field) => (isRecord(field) && typeof field['name'] === 'string' ? field['name'].toUpperCase() : null));
  if (names.length !== expectedColumns.length || names.some((name, i) => name !== expectedColumns[i])) {
    throw invalidEnvelope('result columns differ from the query');
  }
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== expectedColumns.length) throw invalidEnvelope('row width differs from the query');
  }
  return { rows: rows as readonly (readonly unknown[])[] };
}

/** The ORA code of a sql_error message, when it has one (never the statement text). */
function oracleDetail(message: string): { detail: string } | Record<string, never> {
  const code = /ORA-[0-9]{5}/.exec(message)?.[0];
  return code === undefined ? {} : { detail: code };
}

function emptySnapshot<T>(): Snapshot<T> {
  return {
    // eslint-disable-next-line require-yield
    async *[Symbol.asyncIterator]() {
      return;
    },
  };
}

/** Exact sum of the invoiced notes' values (decimal strings, scale 6); `null` when there is no note or any value is unreadable. */
function sumInvoiceTotals(values: readonly (string | null)[]): string | null {
  if (values.length === 0 || values.some((value) => value === null)) return null;
  let units = 0n;
  for (const value of values) {
    const [whole = '0', fraction = ''] = (value as string).split('.');
    units += BigInt(whole + fraction.padEnd(6, '0'));
  }
  const digits = units.toString().padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  return fraction === '' ? digits.slice(0, -6) : `${digits.slice(0, -6)}.${fraction}`;
}
