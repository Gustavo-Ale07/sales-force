import {
  validateManagementFunction,
  validateManagementSellerConfig,
  validateManagementTops,
  validateOptionalManagementTops,
  type ManagementCommissionBillingReadOptions,
  type ManagementCommissionReadOptions,
  type ManagementCommissionRuleReadOptions,
  type ManagementOpenCommissionReadOptions,
  validateManagementRuleTable,
  type ManagementOrderReadOptions,
  type ManagementPurchaseReadOptions,
  type ManagementSellerReadOptions,
  type ManagementWindowReadOptions,
} from '../management.js';
import { demoOwnerExcludedItems, demoOwnerOrderLines,demoOwnerSoldProducts, demoOwnerStock } from './demo-owner.js';
import {
  demoManagementCommission,
  demoManagementCommissionBilling,
  demoCommissionRules,
  demoManagementItemSales,
  demoManagementProductNames,
  demoManagementOpenCommission,
  demoManagementCustomerProducts,
  demoManagementInvoiced,
  demoManagementOrders,
  demoManagementProducts,
  demoManagementPurchases,
  demoManagementSellers,
} from './demo-management.js';
import { normalizeTaxDocument, parseCustomerOriginKey, type Customer, type InstallationConfiguration } from '@salesforce/domain';
import { SankhyaGatewayError } from '../errors.js';
import { isValidOriginField } from '../write/order-write-config.js';
import type {
  EnsuredAddressEntry,
  ErpPartnerRef,
  PartnerCallOptions,
  PartnerEditableFields,
  PartnerUpdateRequest,
  PartnerWriteRequest,
  PartnerWriteResult,
} from '../write/partner-contract.js';
import { buildPartnerEditRequestText } from '../write/partner-wire.js';
import { FakePartnerBook } from './fake-partner-book.js';
import { FakeUserPhotoBook } from './fake-user-photo-book.js';
import type { UserPhotoCallOptions, UserPhotoWriteRequest } from '../write/profile-photo-contract.js';
import {
  assertBytesOptions,
  assertSignaturesOptions,
  mediaChangedDuringRead,
  mediaFingerprintOfBytes,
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
  READ_ENTITIES,
  type GatewayDescription,
  type ReadEntity,
  type ReadOptions,
  type SankhyaGateway,
  type Snapshot,
} from '../gateway.js';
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
} from '../write/order-contract.js';
import type { ConfirmOrderResult } from '../write/confirmar-nota.js';
import type { DeleteOrderResult } from '../write/excluir-notas.js';
import { FakeOrderBook } from './fake-order-book.js';
import { assertSafeScope, customerExclusion, mobilityAllowed } from '../read-scope.js';
import { DEMO_CONFIGURATION } from './demo-configuration.js';
import type { ConfigurationFacts } from '../configuration-facts.js';
import { PLAC_CONFIGURATION_FACTS } from './configuration-facts-fixture.js';
import { getDemoDataset, type DemoDataset } from './demo-data.js';
import {
  buildDemoSalesNotes,
  demoPositivationOrders,
  demoSaleOrderTotals,
  demoSalesHistoryCustomerProduct,
  demoSalesHistoryMonthly,
  type DemoSalesNote,
} from './demo-sales-history.js';
import type { SaleOrderReadOptions, SalesHistoryReadOptions } from '../sales-history.js';
import { validateExternalOrderSince, type ExternalOrder, type ExternalOrderItem, type ExternalOrderReadOptions } from '../external-orders.js';

export interface FakeGatewayFault {
  readonly entity: ReadEntity;
  /** Number of batches delivered before the failure is raised (0 = fail before the first batch). */
  readonly afterBatches: number;
  readonly error: SankhyaGatewayError;
}

export interface FakeGatewayOptions {
  /** Rows per batch; default 100. Small values exercise consumers' multi-batch handling. */
  readonly batchSize?: number;
  /** Dataset to serve; defaults to the frozen synthetic demo dataset. */
  readonly dataset?: DemoDataset;
  readonly configuration?: InstallationConfiguration;
  /** Raw Sankhya-side configuration facts (CFG-8); defaults to the recorded-values code fixture. */
  readonly configurationFacts?: ConfigurationFacts;
  /** Injected failures, to test consumers against incomplete snapshots and error classes. */
  readonly faults?: readonly FakeGatewayFault[];
  /** Synthetic product photos and their failure injection (default: no photos). */
  readonly media?: FakeGatewayMediaOptions;
  /** In-memory ERP order tables with scripted outcomes (SNK-7); a private empty book by default. */
  readonly orders?: FakeOrderBook;
  /** In-memory ERP partner table with scripted outcomes (D-AR); a private empty book by default. */
  readonly partners?: FakePartnerBook;
  /** In-memory `TSIUSU.FOTO`; default a fresh book (tests keep a reference to inspect it). */
  readonly userPhotos?: FakeUserPhotoBook;
  /** Synthetic sales/return notes behind the sales-history reads; defaults to `buildDemoSalesNotes(dataset)`. */
  readonly salesNotes?: readonly DemoSalesNote[];
}

const DEFAULT_BATCH_SIZE = 100;

export interface FakeGatewayMediaOptions {
  /**
   * Image bytes per product code. The Map is read LIVE, so a test may mutate it between calls to
   * simulate an image that changed. Codes that are not products of the dataset are ignored; empty
   * bytes mean "no photo" (like the ERP).
   */
  readonly images?: ReadonlyMap<number, Uint8Array>;
  /** Photo bytes per ERP user code (0 allowed), read LIVE like `images`. Empty bytes mean "no photo". */
  readonly userImages?: ReadonlyMap<number, Uint8Array>;
  /** Per-product failure raised by readProductMediaBytes for that product. */
  readonly failures?: ReadonlyMap<number, SankhyaGatewayError>;
  /** When true both media reads reject with a retryable unavailable error. */
  readonly unavailable?: boolean;
}

/**
 * Deterministic in-memory gateway serving SYNTHETIC data. Used in development, CI and the demo
 * installation (SNK-3): it never opens a network connection and has no credentials.
 */
export class FakeGateway implements SankhyaGateway {
  readonly #batchSize: number;
  readonly #dataset: DemoDataset;
  readonly #configuration: InstallationConfiguration;
  readonly #configurationFacts: ConfigurationFacts;
  readonly #faults: readonly FakeGatewayFault[];
  readonly #media: FakeGatewayMediaOptions;
  readonly #orders: FakeOrderBook;
  readonly #partners: FakePartnerBook;
  readonly #userPhotos: FakeUserPhotoBook;
  /** Built on first use: a small test dataset must still be able to construct the gateway when it never reads sales history. */
  #salesNotes: readonly DemoSalesNote[] | undefined;

  constructor(options: FakeGatewayOptions = {}) {
    const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    if (!Number.isInteger(batchSize) || batchSize < 1) {
      throw new RangeError('batchSize must be a positive integer');
    }
    this.#batchSize = batchSize;
    this.#dataset = options.dataset ?? getDemoDataset();
    this.#configuration = options.configuration ?? DEMO_CONFIGURATION;
    this.#configurationFacts = options.configurationFacts ?? PLAC_CONFIGURATION_FACTS;
    this.#faults = options.faults ?? [];
    this.#media = options.media ?? {};
    this.#orders = options.orders ?? new FakeOrderBook();
    this.#partners = options.partners ?? new FakePartnerBook();
    this.#userPhotos = options.userPhotos ?? new FakeUserPhotoBook();
    this.#salesNotes = options.salesNotes;
  }

  describe(): GatewayDescription {
    const reads = Object.fromEntries(READ_ENTITIES.map((entity) => [entity, 'supported'])) as GatewayDescription['capabilities']['reads'];
    return {
      mode: 'fake',
      environmentKind: 'demo',
      host: null,
      capabilities: {
        reads,
        configurationSource: this.#configuration.source.kind,
        readMechanism: 'fixtures',
        writes: { submitOrder: 'simulated', upsertPartner: 'simulated' },
      },
    };
  }

  async readConfiguration(options?: ReadOptions): Promise<InstallationConfiguration> {
    options?.signal?.throwIfAborted();
    this.#failIfFaulted('configuration', 0);
    return this.#configuration;
  }

  async readConfigurationFacts(options?: ReadOptions): Promise<ConfigurationFacts> {
    options?.signal?.throwIfAborted();
    this.#failIfFaulted('configuration', 0);
    return this.#configurationFacts;
  }

  readSellers(options?: ReadOptions) {
    return this.#snapshot('sellers', this.#dataset.sellers, options);
  }
  readCarriers(options?: ReadOptions) {
    // D-V: same rule as the real gateway (active carriers only), with the left-out count. A fake carrier is flagged by construction.
    const rows = this.#dataset.carriers.filter((c) => c.active);
    const left = this.#dataset.carriers.length - rows.length;
    options?.onExcluded?.('carriers', { ...(left > 0 ? { active: left } : {}), 'flag:TRANSPORTADORA': 0 });
    return this.#snapshot('carriers', rows, options);
  }
  readCities(options?: ReadOptions) {
    return this.#snapshot('cities', this.#dataset.cities, options);
  }
  readNeighborhoods(options?: ReadOptions) {
    return this.#snapshot('neighborhoods', this.#dataset.neighborhoods, options);
  }
  readStreets(options?: ReadOptions) {
    return this.#snapshot('streets', this.#dataset.streets, options);
  }
  readPostalCodes(options?: ReadOptions) {
    return this.#snapshot('postalCodes', this.#dataset.postalCodes, options);
  }
  readForceConfig(options?: ReadOptions) {
    return this.#snapshot('forceConfig', this.#dataset.forceConfig ?? [], options);
  }
  readForceDiscountLimits(options?: ReadOptions) {
    return this.#snapshot('forceDiscountLimits', this.#dataset.forceDiscountLimits ?? [], options);
  }
  readSellerGoals(options?: ReadOptions) {
    return this.#snapshot('sellerGoals', this.#dataset.sellerGoals, options);
  }
  readPositivationOrders(options?: ReadOptions) {
    return this.#snapshot('positivationOrders', demoPositivationOrders(this.#notes()), options);
  }
  readSaleOrderTotals(options: SaleOrderReadOptions) {
    return this.#snapshot('saleOrderTotals', demoSaleOrderTotals(this.#notes(), options.config), options);
  }
  readManagementInvoiced(options: ManagementWindowReadOptions) {
    return this.#snapshot('managementInvoiced', demoManagementInvoiced(this.#dataset.sellers, this.#dataset.customers, options.config, new Date().toISOString()), options);
  }
  readManagementOrders(options: ManagementOrderReadOptions) {
    validateManagementTops(options.config.topCodes);
    return this.#snapshot('managementOrders', demoManagementOrders(this.#dataset.sellers, this.#dataset.customers, options.config, new Date().toISOString()), options);
  }
  readManagementProducts(options: ManagementWindowReadOptions) {
    return this.#snapshot('managementProducts', demoManagementProducts(this.#dataset.sellers, this.#dataset.products, options.config, new Date().toISOString()), options);
  }
  readManagementSellers(options: ManagementSellerReadOptions) {
    validateManagementSellerConfig(options.config);
    return this.#snapshot('managementSellers', demoManagementSellers(this.#dataset.sellers), options);
  }
  readManagementPurchases(options: ManagementPurchaseReadOptions) {
    validateOptionalManagementTops(options.config.legacyTopCodes);
    return this.#snapshot('managementPurchases', demoManagementPurchases(this.#dataset.customers, options.config, new Date().toISOString()), options);
  }
  readManagementCustomerProducts(options: ManagementWindowReadOptions) {
    return this.#snapshot('managementCustomerProducts', demoManagementCustomerProducts(this.#dataset.customers, this.#dataset.products, options.config, new Date().toISOString()), options);
  }
  readManagementCommission(options: ManagementCommissionReadOptions) {
    validateManagementFunction(options.config.commissionFunction);
    validateOptionalManagementTops(options.config.promoTopCodes);
    return this.#snapshot('managementCommission', demoManagementCommission(this.#dataset.sellers, this.#dataset.customers, options.config, new Date().toISOString()), options);
  }
  readManagementOpenCommission(options: ManagementOpenCommissionReadOptions) {
    validateManagementFunction(options.config.commissionFunction);
    validateOptionalManagementTops(options.config.promoTopCodes);
    const tops = validateOptionalManagementTops(options.config.topCodes);
    const rows = tops.length === 0 ? [] : demoManagementOpenCommission(this.#dataset.sellers, this.#dataset.customers, new Date().toISOString());
    return this.#snapshot('managementOpenCommission', rows, options);
  }

  readManagementCommissionRules(options: ManagementCommissionRuleReadOptions) {
    const { ruleTable } = options.config;
    if (ruleTable !== null) validateManagementRuleTable(ruleTable);
    return this.#snapshot('managementCommissionRules', ruleTable === null ? [] : demoCommissionRules(this.#dataset.sellers), options);
  }

  readOwnerStock(options?: ReadOptions) {
    return this.#snapshot('ownerStock', demoOwnerStock(this.#dataset.products), options);
  }

  readOwnerSoldProducts(options?: ReadOptions) {
    return this.#snapshot('ownerSoldProducts', demoOwnerSoldProducts(this.#dataset.products), options);
  }

  readOwnerExcludedItems(options: ManagementOrderReadOptions) {
    return this.#snapshot('ownerExcludedItems', demoOwnerExcludedItems(this.#dataset.products, new Date().toISOString()), options);
  }
  readOwnerOrderLines(options: ManagementOrderReadOptions) {
    return this.#snapshot('ownerOrderLines', demoOwnerOrderLines(this.#dataset.products, new Date().toISOString()), options);
  }

  readManagementItemSales(options: ManagementWindowReadOptions) {
    return this.#snapshot('managementItemSales', demoManagementItemSales(this.#dataset.sellers, this.#dataset.customers, this.#dataset.products, options.config, new Date().toISOString()), options);
  }

  readManagementProductNames(options: ManagementWindowReadOptions) {
    const sales = demoManagementItemSales(this.#dataset.sellers, this.#dataset.customers, this.#dataset.products, options.config, new Date().toISOString());
    return this.#snapshot('managementProductNames', demoManagementProductNames(this.#dataset.products, sales), options);
  }

  readManagementCommissionBilling(options: ManagementCommissionBillingReadOptions) {
    const { billingFunction } = options.config;
    if (billingFunction !== null) validateManagementFunction(billingFunction);
    const rows = billingFunction === null ? [] : demoManagementCommissionBilling(this.#dataset.sellers, options.config, new Date().toISOString());
    return this.#snapshot('managementCommissionBilling', rows, options);
  }
  /** The demo dataset has no orders from another origin, so the snapshot is empty. */
  readExternalOrders(options: ExternalOrderReadOptions) {
    validateExternalOrderSince(options.since);
    return this.#snapshot<ExternalOrder>('externalOrders', [], options);
  }
  /** Same as `readExternalOrders`: empty. */
  readExternalOrderItems(options: ExternalOrderReadOptions) {
    validateExternalOrderSince(options.since);
    return this.#snapshot<ExternalOrderItem>('externalOrderItems', [], options);
  }
  readIpiRates(options?: ReadOptions) {
    return this.#snapshot('ipiRates', this.#dataset.ipiRates, options);
  }
  readOpenTitles(options?: ReadOptions) {
    return this.#snapshot('openTitles', this.#dataset.openTitles, options);
  }
  #notes(): readonly DemoSalesNote[] {
    this.#salesNotes ??= buildDemoSalesNotes(this.#dataset);
    return this.#salesNotes;
  }
  readSalesHistoryMonthly(options: SalesHistoryReadOptions) {
    // Same synchronous validation as the real gateway; the rows are aggregated from synthetic notes with the same filters.
    const rows = demoSalesHistoryMonthly(this.#notes(), options.config);
    return this.#snapshot('salesHistoryMonthly', rows, options);
  }
  readSalesHistoryCustomerProduct(options: SalesHistoryReadOptions) {
    const rows = demoSalesHistoryCustomerProduct(this.#notes(), options.config);
    return this.#snapshot('salesHistoryCustomerProduct', rows, options);
  }
  readDirectoryUsers(options?: ReadOptions) {
    return this.#snapshot('directoryUsers', this.#dataset.directoryUsers, options);
  }
  readCustomers(options?: ReadOptions) {
    assertSafeScope(options?.scope);
    const rules = options?.scope?.customers;
    // CODPARC 0 is the default partner, never a customer (owner ruling 2026-11-13); the real reader filters CODPARC > 0.
    const realCustomers = this.#dataset.customers.filter((c) => c.code > 0);
    if (rules === undefined) return this.#snapshot('customers', realCustomers, options);
    // Same rule as the real gateway. A fake partner is a customer by construction: CLIENTE defaults to 'S'.
    const tally: Record<string, number> = {};
    const rows = realCustomers.filter((c) => {
      const exclusion = customerExclusion(
        c.active,
        (column) => c.sourceAttributes?.[column] ?? (column === 'CLIENTE' ? 'S' : null),
        rules,
      );
      if (exclusion === null) return true;
      tally[exclusion] = (tally[exclusion] ?? 0) + 1;
      return false;
    });
    options?.onExcluded?.('customers', tally);
    return this.#snapshot('customers', rows, options);
  }
  readProducts(options?: ReadOptions) {
    assertSafeScope(options?.scope);
    const filter = options?.scope?.products;
    const base =
      filter === undefined
        ? this.#dataset.products
        : this.#dataset.products.filter(
            (p) => (filter.activeOnly === false || p.active) && p.usageCode !== null && filter.usageValues.includes(p.usageCode),
          );
    const rows = filter === undefined ? base : base.filter((p) => mobilityAllowed(p.mobilityCode, filter.mobilityAllowedValues));
    // J2: products left out only because they are not mobile-enabled (same count as the real gateway).
    if (filter !== undefined && (filter.mobilitySourceField ?? null) !== null && (filter.mobilityAllowedValues ?? []).length > 0) {
      options?.onExcluded?.('products', { mobility: base.length - rows.length });
    }
    return this.#snapshot('products', rows, options);
  }
  readProductGroups(options?: ReadOptions) {
    return this.#snapshot('productGroups', this.#dataset.productGroups, options);
  }
  readPriceTables(options?: ReadOptions) {
    assertSafeScope(options?.scope);
    const codes = options?.scope?.priceTableCodes;
    const rows = codes === undefined ? this.#dataset.priceTables : this.#dataset.priceTables.filter((t) => codes.includes(t.code));
    return this.#snapshot('priceTables', rows, options);
  }
  readPriceTableVersions(options?: ReadOptions) {
    return this.#snapshot('priceTableVersions', this.#versions(options), options);
  }
  readListPrices(options?: ReadOptions) {
    const scoped = options?.scope?.priceTableCodes !== undefined;
    const ids = new Set(this.#versions(options).map((v) => v.versionId));
    const rows = scoped ? this.#dataset.listPrices.filter((p) => ids.has(p.versionId)) : this.#dataset.listPrices;
    return this.#snapshot('listPrices', rows, options);
  }

  async readProductMediaSignatures(options: ReadProductMediaSignaturesOptions): Promise<readonly ProductMediaSignature[]> {
    const after = assertSignaturesOptions(options);
    assertSafeScope(options.scope);
    options.signal?.throwIfAborted();
    this.#failIfMediaUnavailable();
    const filter = options.scope?.products;
    const images = this.#media.images;
    if (images === undefined) return [];
    return this.#dataset.products
      .filter(
        (p) =>
          p.code > after &&
          (filter === undefined ||
            ((filter.activeOnly === false || p.active) &&
              p.usageCode !== null &&
              filter.usageValues.includes(p.usageCode) &&
              mobilityAllowed(p.mobilityCode, filter.mobilityAllowedValues))),
      )
      .flatMap((p) => {
        const bytes = images.get(p.code);
        return bytes !== undefined && bytes.length > 0
          ? [{ productCode: p.code, byteLength: bytes.length, fingerprint: mediaFingerprintOfBytes(bytes) }]
          : [];
      })
      .sort((a, b) => a.productCode - b.productCode)
      .slice(0, options.limit);
  }

  async readProductMediaBytes(options: ReadProductMediaBytesOptions): Promise<Uint8Array> {
    assertBytesOptions(options);
    options.signal?.throwIfAborted();
    this.#failIfMediaUnavailable();
    const failure = this.#media.failures?.get(options.productCode);
    if (failure !== undefined) throw failure;
    const bytes = this.#media.images?.get(options.productCode);
    if (bytes === undefined || bytes.length !== options.expectedLength) {
      throw mediaChangedDuringRead(options.productCode, 'length differs from the announced one');
    }
    return Uint8Array.from(bytes);
  }

  async readUserPhotoSignatures(options: ReadUserPhotoSignaturesOptions): Promise<readonly UserPhotoSignature[]> {
    const after = assertUserPhotoSignaturesOptions(options);
    options.signal?.throwIfAborted();
    this.#failIfMediaUnavailable();
    const images = this.#media.userImages;
    if (images === undefined) return [];
    return [...images.entries()]
      .filter(([code, bytes]) => code >= 0 && code > after && bytes.length > 0)
      .sort((a, b) => a[0] - b[0])
      .slice(0, options.limit)
      .map(([userCode, bytes]) => ({ userCode, byteLength: bytes.length, fingerprint: mediaFingerprintOfBytes(bytes) }));
  }

  async readUserPhotoBytes(options: ReadUserPhotoBytesOptions): Promise<Uint8Array> {
    assertUserPhotoBytesOptions(options);
    options.signal?.throwIfAborted();
    this.#failIfMediaUnavailable();
    const bytes = this.#media.userImages?.get(options.userCode);
    if (bytes === undefined || bytes.length !== options.expectedLength) {
      throw userPhotoChangedDuringRead(options.userCode, 'length differs from the announced one');
    }
    return Uint8Array.from(bytes);
  }

  #failIfMediaUnavailable(): void {
    if (this.#media.unavailable === true) {
      throw new SankhyaGatewayError('unavailable', { code: 'fake_unavailable', message: 'Synthetic ERP outage (fake gateway).' });
    }
  }

  /** Same rule as the real gateway: configured tables only, every version (superseded included, PRICEVER-1). */
  #versions(options?: ReadOptions) {
    assertSafeScope(options?.scope);
    const codes = options?.scope?.priceTableCodes;
    if (codes === undefined) return this.#dataset.priceTableVersions;
    const inScope = this.#dataset.priceTableVersions.filter((v) => codes.includes(v.tableCode));
    return inScope;
  }

  // ---- order delivery (SNK-7): in-memory, no network, scripted outcomes ----------------------

  includeOrder(request: OrderWriteRequest, options?: OrderCallOptions): Promise<IncludeOrderResult> {
    return this.#order(options, () => this.#orders.include(request));
  }

  confirmOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<ConfirmOrderResult> {
    return this.#order(options, () => this.#orders.confirm(erpOrderNumber));
  }

  deleteOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<DeleteOrderResult> {
    return this.#order(options, () => this.#orders.delete(erpOrderNumber));
  }

  readOrderEditFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderEditReading[]> {
    return this.#order(options, () => this.#orders.editFactsOf(erpOrderNumbers));
  }

  findOrderByOrigin(originField: string, originId: string, options?: OrderCallOptions): Promise<ErpOrderRef | null> {
    void originField;
    return this.#order(options, () => this.#orders.find(originId));
  }

  readOrderReleaseFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderReleaseReading[]> {
    return this.#order(options, () => this.#orders.releaseOf(erpOrderNumbers));
  }

  readOrderStageFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStageReading[]> {
    return this.#order(options, () => this.#orders.stageOf(erpOrderNumbers));
  }

  readOrderStatusFacts(erpOrderNumbers: readonly number[], options?: OrderCallOptions): Promise<readonly ErpOrderStatusReading[]> {
    return this.#order(options, () => this.#orders.statusOf(erpOrderNumbers));
  }

  readWrittenOrder(erpOrderNumber: number, options?: OrderCallOptions): Promise<WrittenOrder | null> {
    return this.#order(options, () => this.#orders.read(erpOrderNumber));
  }

  // ---- profile photo write (spike S1.8): in-memory, no network ----

  writeUserPhoto(request: UserPhotoWriteRequest, options?: UserPhotoCallOptions): Promise<void> {
    return this.#order(options, () => this.#userPhotos.write(request));
  }

  // ---- customer (partner) write (D-AR): in-memory, no network, scripted outcomes ---------------

  upsertPartner(request: PartnerWriteRequest, options?: PartnerCallOptions): Promise<PartnerWriteResult> {
    return this.#order(options, () => this.#partners.upsert(request, (document) => this.#demoHasDocument(document)));
  }

  findPartnerByOrigin(originField: string, originKey: string, options?: PartnerCallOptions): Promise<ErpPartnerRef | null> {
    return this.#order(options, () => {
      if (!isValidOriginField(originField)) throw invalidPartnerQuery('the origin field name is not valid');
      if (parseCustomerOriginKey(originKey) === null) throw invalidPartnerQuery('the origin key is not a Force origin key');
      return this.#partners.findByOrigin(originKey);
    });
  }

  findPartnerByDocument(document: string, options?: PartnerCallOptions): Promise<ErpPartnerRef | null> {
    return this.#order(options, () => {
      const digits = normalizeTaxDocument(document);
      const written = this.#partners.findByDocument(digits);
      if (written !== null) return written;
      const demo = this.#dataset.customers.find((c) => c.document !== null && normalizeTaxDocument(c.document) === digits);
      return demo === undefined ? null : { code: demo.code, originKey: null, document: digits };
    });
  }

  updatePartner(request: PartnerUpdateRequest, options?: PartnerCallOptions): Promise<void> {
    return this.#order(options, () => {
      // Same pre-send validation as the real adapter: contacts/addresses and unknown keys are refused here too.
      buildPartnerEditRequestText({ code: request.code, changes: { ...request.changes } });
      if (!this.#partners.update(request.code, request.changes)) {
        throw new SankhyaGatewayError('validation', { code: 'partner_not_editable', message: 'The fake ERP only edits partners written through the Force.' });
      }
    });
  }

  readPartnerEditableFields(code: number, options?: PartnerCallOptions): Promise<PartnerEditableFields | null> {
    return this.#order(options, () => {
      const stored = this.#partners.read(code);
      return stored === null ? null : { phone: stored.request.phone, email: stored.request.email, notes: stored.request.notes, priceTableCode: stored.request.priceTableCode, sellerCode: stored.request.sellerCode };
    });
  }

  ensureNeighborhood(name: string, options?: PartnerCallOptions): Promise<EnsuredAddressEntry> {
    return this.#order(options, () => {
      this.#partners.seedRegistry(this.#dataset.neighborhoods, this.#dataset.streets);
      return this.#partners.ensureNeighborhood(name);
    });
  }

  ensureStreet(name: string, options?: PartnerCallOptions): Promise<EnsuredAddressEntry> {
    return this.#order(options, () => {
      this.#partners.seedRegistry(this.#dataset.neighborhoods, this.#dataset.streets);
      return this.#partners.ensureStreet(name);
    });
  }

  readWrittenPartner(code: number, options?: PartnerCallOptions): Promise<Customer | null> {
    return this.#order(options, () => {
      const stored = this.#partners.read(code);
      if (stored === null) return this.#dataset.customers.find((c) => c.code === code) ?? null;
      const r = stored.request;
      return {
        code: stored.code,
        name: r.name,
        tradeName: r.tradeName,
        document: r.document,
        active: true,
        blocked: false,
        sellerCode: r.sellerCode,
        priceTableCode: r.priceTableCode,
        creditLimit: null,
      };
    });
  }

  #demoHasDocument(document: string): boolean {
    return this.#dataset.customers.some((c) => c.document !== null && normalizeTaxDocument(c.document) === document);
  }

  #order<T>(options: OrderCallOptions | undefined, action: () => T): Promise<T> {
    try {
      options?.signal?.throwIfAborted();
      return Promise.resolve(action());
    } catch (error) {
      return Promise.reject(error);
    }
  }

  #failIfFaulted(entity: ReadEntity, deliveredBatches: number): void {
    const fault = this.#faults.find((f) => f.entity === entity && f.afterBatches === deliveredBatches);
    if (fault) throw fault.error;
  }

  #snapshot<T>(entity: ReadEntity, rows: readonly T[], options?: ReadOptions): Snapshot<T> {
    const batchSize = this.#batchSize;
    const failIfFaulted = (delivered: number) => this.#failIfFaulted(entity, delivered);
    return {
      async *[Symbol.asyncIterator]() {
        let delivered = 0;
        failIfFaulted(delivered);
        for (let offset = 0; offset < rows.length; offset += batchSize) {
          options?.signal?.throwIfAborted();
          yield rows.slice(offset, offset + batchSize);
          delivered += 1;
          failIfFaulted(delivered);
        }
      },
    };
  }
}

function invalidPartnerQuery(reason: string): SankhyaGatewayError {
  return new SankhyaGatewayError('validation', { code: 'invalid_partner_query', message: `Partner lookup refused: ${reason}.` });
}
