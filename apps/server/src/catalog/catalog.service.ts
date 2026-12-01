import { Inject, Injectable } from '@nestjs/common';
import {
  MAX_PRODUCT_RESOLUTION_CANDIDATES,
  type ProductDetail,
  type CarriersResponse,
  type CitiesResponse,
  type CustomerPriceTablesResponse,
  type NeighborhoodsResponse,
  type StreetsResponse,
  type ProductGroupsResponse,
  type ProductImage,
  type ProductListItem,
  type ProductResolutionItem,
  type ProductsQuery,
  type PriceTablePricesQuery,
  type PriceTablePricesResponse,
  type ProductsResponse,
  type ResolveProductsRequest,
  type ResolveProductsResponse,
} from '@salesforce/contracts';
import { ipiRefOf, normalizeDecimalString, resolveCustomerPriceTable, resolveForceConfig, isProductSellable, isProductVisible, type InstallationConfiguration, type IpiRef, type Product } from '@salesforce/domain';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { CustomersService } from '../customers/customers.service.js';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService, type AccessContext } from '../iam/policy.service.js';
import {
  MirrorRepository,
  type PricedProductRow,
  type ProductFilter,
  type ProductRow,
} from '../mirror/mirror.repository.js';
import { fitsPgInt } from '../platform/sql.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { PricingService, toListPriceContext, type PriceBook } from './pricing.service.js';
import { ProductImageService } from './product-image.service.js';

/** Mirror row to the domain's product (`unit` is nullable in the mirror, required in the domain shape). */
export function toDomainProduct(row: ProductRow): Product {
  return {
    code: row.code,
    description: row.description,
    active: row.active,
    usageCode: row.usageCode,
    groupCode: row.groupCode,
    unit: row.unit ?? '',
    brand: row.brand,
    reference: row.reference,
    quantityStep: row.quantityStep === null ? null : normalizeDecimalString(row.quantityStep),
    maxDiscountPercent: row.maxDiscountPercent === null ? null : normalizeDecimalString(row.maxDiscountPercent),
    barcode: row.barcode,
  };
}

/**
 * An identifier that can be a product code: canonical ASCII digits (no leading zero: "007" is not code 7, it can only
 * match a reference) within the ERP's integer range. Never normalised into a match.
 */
function isCodeIdentifier(identifier: string): boolean {
  return /^(0|[1-9][0-9]*)$/.test(identifier) && fitsPgInt(Number(identifier));
}

export function productFilterOf(config: InstallationConfiguration): Omit<ProductFilter, 'sort'> {
  return {
    sellableUsageValues: config.products.sellableUsageValues,
    showInactive: config.products.showInactive,
  };
}

/**
 * Catalog read side. Visibility, sellability and price state all come from the domain rules and the
 * installation configuration (CFG-3...6); SQL only narrows the page and a test keeps the two
 * consistent. Prices are list prices only: no cost, no margin (P-20).
 */
@Injectable()
export class CatalogService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(ProductImageService) private readonly images: ProductImageService,
    @Inject(ForceConfigRepository) private readonly forceConfig: ForceConfigRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async listGroups(user: CurrentUser): Promise<ProductGroupsResponse> {
    const { configuration } = await this.policy.accessContext(user);
    const groups = await this.mirror.listProductGroups(configuration.products.showInactive);
    return groups;
  }

  async listCarriers(user: CurrentUser): Promise<CarriersResponse> {
    // Same access gate as the rest of the catalog reads: the context resolves the actor and the active configuration.
    await this.policy.accessContext(user);
    return { items: await this.mirror.listCarriers() };
  }

  /** ERP address registry for the registration pickers (reference data, no personal data); same access gate as carriers. */
  async listCities(user: CurrentUser): Promise<CitiesResponse> {
    await this.policy.accessContext(user);
    return { items: await this.mirror.listCities() };
  }

  /** Price tables selectable on a customer (reference data, no cost or margin); same access gate as the address lists. */
  async listCustomerPriceTables(user: CurrentUser): Promise<CustomerPriceTablesResponse> {
    await this.policy.accessContext(user);
    const items = await this.mirror.listCustomerPriceTables();
    const row = await this.forceConfig.settings();
    const configured = resolveForceConfig(row === null ? null : { maxDaysWithoutSync: row.maxDaysWithoutSync, defaultPriceTableCode: row.defaultPriceTableCode }).defaultPriceTableCode;
    return { items, defaultCode: items.some((item) => item.code === configured) ? configured : null };
  }

  async listNeighborhoods(user: CurrentUser): Promise<NeighborhoodsResponse> {
    await this.policy.accessContext(user);
    return { items: await this.mirror.listNeighborhoods() };
  }

  async listStreets(user: CurrentUser): Promise<StreetsResponse> {
    await this.policy.accessContext(user);
    return { items: await this.mirror.listStreets() };
  }

  private async bookFor(context: AccessContext, customerCode: number | undefined): Promise<PriceBook> {
    const scope =
      customerCode === undefined
        ? this.pricing.forCatalogReference(context.configuration)
        : this.pricing.forCustomer(
            await this.customers.requireVisible(context.scope, customerCode),
            context.configuration,
          );
    return this.pricing.open(scope, this.clock());
  }

  private toListItem(
    row: PricedProductRow,
    book: PriceBook,
    config: InstallationConfiguration,
    image: ProductImage | null,
    ipi: IpiRef,
  ): ProductListItem {
    const product = toDomainProduct(row);
    return {
      code: row.code,
      description: row.description,
      active: row.active,
      sellable: isProductSellable(product, config),
      unit: product.unit,
      brand: row.brand,
      reference: row.reference,
      groupCode: row.groupCode,
      groupName: row.groupName,
      quantityStep: product.quantityStep ?? null,
      maxDiscountPercent: product.maxDiscountPercent ?? null,
      barcode: product.barcode ?? null,
      usageCode: row.usageCode,
      listPrice: toListPriceContext(this.pricing.priceOf(book, row.code, row.unitPrice)),
      image,
      ipi,
    };
  }

  /** IPI references (D-D) of a batch of product rows, from the mirrored rates. */
  private async ipiRefsOf(rows: readonly { code: number }[]): Promise<(code: number) => IpiRef> {
    const lookup = await this.mirror.ipiLookup(rows.map((row) => row.code));
    return (code) => ipiRefOf(lookup.codes.get(code), lookup.rates);
  }

  async list(user: CurrentUser, query: ProductsQuery): Promise<ProductsResponse> {
    const context = await this.policy.accessContext(user);
    const book = await this.bookFor(context, query.customerCode);
    const { rows, total } = await this.mirror.listProducts(
      {
        ...productFilterOf(context.configuration),
        search: query.search,
        group: query.group,
        groups: query.groups,
        sellable: query.sellable,
        sort: query.sort,
      },
      book.versionId,
      { page: query.page, pageSize: query.pageSize },
    );
    const imagesByCode = await this.images.metadataFor(rows.map((row) => row.code));
    const ipiOf = await this.ipiRefsOf(rows);
    return {
      items: rows.map((row) => this.toListItem(row, book, context.configuration, imagesByCode.get(row.code) ?? null, ipiOf(row.code))),
      page: query.page,
      pageSize: query.pageSize,
      total,
      priceContext: await this.pricing.priceContext(book),
    };
  }

  /**
   * Owner ruling 2026-11-13: the CURRENT prices of one table, for the device. Only a table used by customers inside the
   * caller's scope is served (any other, or a missing one, is the same 404; the catalog reference table is not served here,
   * the device never asks for it: it pulls the tables of its visible customers); products are the mobility-visible, sellable ones with a
   * price above zero in the effective version (the mirror only holds mobility products, and the product list keeps
   * priced ones only). The list price and nothing else: no cost, no margin (P-20).
   */
  async priceTablePrices(user: CurrentUser, code: number, query: PriceTablePricesQuery): Promise<PriceTablePricesResponse> {
    const context = await this.policy.accessContext(user);
    // Owner ruling 2026-11-13: only a table a customer INSIDE the caller's scope resolves to (the domain's own resolution:
    // the customer's mobile-eligible table, else the configured fallback). Anything else is the same 404 as a missing table.
    const inScope = await this.mirror.priceTableCodesInScope(context.scope);
    const served = new Set<number>();
    for (const tableCode of [...inScope.codes, ...(inScope.hasWithoutTable ? [null] : [])]) {
      const resolved = resolveCustomerPriceTable({ priceTableCode: tableCode }, context.configuration);
      if (resolved.kind === 'table') served.add(resolved.code);
    }
    if (!served.has(code)) throw new AppError('not_found');
    const tableName = await this.mirror.priceTableName(code);
    if (tableName === null) throw new AppError('not_found');
    const book = await this.pricing.open({ customerCode: null, table: { kind: 'table', code, source: 'fallback' }, source: 'catalog_reference' }, this.clock());
    const version = book.versions.find((candidate) => candidate.versionId === book.versionId);
    // A table with no effective version has no current prices: an empty page, never a made-up one.
    if (book.versionId === null || version === undefined) {
      return { tableCode: code, tableName, versionId: 0, effectiveFrom: book.at, items: [], page: query.page, pageSize: query.pageSize, total: 0 };
    }
    const { rows, total } = await this.mirror.listProducts(
      { ...productFilterOf(context.configuration), sellable: true, sort: 'code' },
      book.versionId,
      { page: query.page, pageSize: query.pageSize },
    );
    return {
      tableCode: code,
      tableName,
      versionId: book.versionId,
      effectiveFrom: version.effectiveFrom,
      items: rows.flatMap((row) => (row.unitPrice === null ? [] : [{ productCode: row.code, unitPrice: normalizeDecimalString(row.unitPrice) }])),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async get(user: CurrentUser, code: number, customerCode: number | undefined): Promise<ProductDetail> {
    const context = await this.policy.accessContext(user);
    const book = await this.bookFor(context, customerCode);
    const row = await this.mirror.findProduct(code, book.versionId);
    if (row === null) throw new AppError('not_found');
    const image = (await this.images.metadataFor([row.code])).get(row.code) ?? null;
    const item = this.toListItem(row, book, context.configuration, image, (await this.ipiRefsOf([row]))(row.code));
    // A product the configuration hides from the catalog is not found here either.
    if (!isProductVisible(toDomainProduct(row), context.configuration, item.listPrice.state)) {
      throw new AppError('not_found');
    }
    return { ...item, usageCode: row.usageCode, priceContext: await this.pricing.priceContext(book) };
  }

  /**
   * Access check of a product-bound resource (its image): same rules as `get` (seller scope, visibility under the
   * configuration), nothing priced. Throws `no_seller_scope` / `not_found`; the product code is never trusted.
   */
  async requireVisibleProduct(user: CurrentUser, code: number): Promise<void> {
    const context = await this.policy.accessContext(user);
    const book = await this.bookFor(context, undefined);
    const row = await this.mirror.findProduct(code, book.versionId);
    if (row === null) throw new AppError('not_found');
    const item = this.toListItem(row, book, context.configuration, null, { status: 'unavailable' });
    if (!isProductVisible(toDomainProduct(row), context.configuration, item.listPrice.state)) {
      throw new AppError('not_found');
    }
  }

  /**
   * Resolves a batch of pasted/imported identifiers, one answer per request position. Matching is
   * exact (product code when the identifier is all digits, product reference verbatim); a product the
   * configuration hides is not found, exactly as in `get`. Prices use the same book and mapping as
   * the catalog list. The identifiers are looked up once each, however often they repeat.
   */
  async resolve(user: CurrentUser, request: ResolveProductsRequest): Promise<ResolveProductsResponse> {
    const context = await this.policy.accessContext(user);
    const book = await this.bookFor(context, request.customerCode);
    const distinct = [...new Set(request.identifiers)];
    const codes = distinct.filter(isCodeIdentifier).map(Number);
    const rows = await this.mirror.findProductsByIdentifiers(codes, distinct, book.versionId);

    const byCode = new Map<number, ProductListItem>();
    const byReference = new Map<string, ProductListItem[]>();
    const imagesByCode = await this.images.metadataFor(rows.map((row) => row.code));
    const ipiOf = await this.ipiRefsOf(rows);
    for (const row of rows) {
      const item = this.toListItem(row, book, context.configuration, imagesByCode.get(row.code) ?? null, ipiOf(row.code));
      if (!isProductVisible(toDomainProduct(row), context.configuration, item.listPrice.state)) continue;
      byCode.set(row.code, item);
      if (row.reference !== null) byReference.set(row.reference, [...(byReference.get(row.reference) ?? []), item]);
    }

    const answers = new Map<string, ProductResolutionItem>();
    for (const identifier of distinct) {
      const matches = new Map<number, ProductListItem>();
      const byCodeMatch = isCodeIdentifier(identifier) ? byCode.get(Number(identifier)) : undefined;
      if (byCodeMatch !== undefined) matches.set(byCodeMatch.code, byCodeMatch);
      for (const item of byReference.get(identifier) ?? []) matches.set(item.code, item);
      const found = [...matches.values()].sort((a, b) => a.code - b.code);
      const [only] = found;
      answers.set(
        identifier,
        found.length === 0 || only === undefined
          ? { identifier, status: 'not_found' }
          : found.length === 1
            ? { identifier, status: 'found', product: only }
            : { identifier, status: 'ambiguous', candidates: found.slice(0, MAX_PRODUCT_RESOLUTION_CANDIDATES) },
      );
    }

    return {
      items: request.identifiers.map((identifier) => answers.get(identifier) ?? { identifier, status: 'not_found' }),
      priceContext: await this.pricing.priceContext(book),
    };
  }
}
