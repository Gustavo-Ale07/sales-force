import type { InstallationConfiguration } from './configuration.js';
import type {
  Customer,
  IsoTimestamp,
  ListPrice,
  ListPriceState,
  PriceTableVersion,
  Product,
  ResolvedPrice,
} from './entities.js';
import { isZeroDecimal, normalizeDecimalString } from './money.js';
import { isPriceVersionChoiceActive, type PriceVersionChoice } from './price-version.js';

/** Which price table applies to a customer. */
export type ResolvedPriceTable =
  | { readonly kind: 'table'; readonly code: number; readonly source: 'customer' | 'fallback' }
  | { readonly kind: 'no_resolved_table' };

/**
 * Sellability is driven purely by configuration (CFG-3): the installation must be enabled, the
 * product active, and its raw usage code must be one of the configured sellable values.
 * Empty configuration => nothing is sellable.
 */
export function isProductSellable(product: Product, config: InstallationConfiguration): boolean {
  if (!config.general.enabled) return false;
  if (!product.active) return false;
  if (product.usageCode === null) return false;
  return config.products.sellableUsageValues.includes(product.usageCode);
}

/** A price state that is not a usable positive price (explicit zero or missing). */
export function isWithoutUsablePrice(state: ListPriceState): boolean {
  return state !== 'priced';
}

/**
 * Catalog visibility: inactive products only when configured; a product without a positive price
 * never appears (owner ruling 2026-11-13; the legacy `productWithoutPrice.visible` key is ignored).
 * Visibility is not sellability.
 */
export function isProductVisible(
  product: Product,
  config: InstallationConfiguration,
  priceState: ListPriceState = 'priced',
): boolean {
  if (!product.active && !config.products.showInactive) return false;
  if (isWithoutUsablePrice(priceState)) return false;
  return true;
}

/**
 * Price table for a customer (CFG-4/5): the customer's own table; when absent, the fallback only
 * if both the customer policy and the pricing fallback strategy say so and a table is configured;
 * otherwise "no resolved table". A missing table is never guessed.
 *
 * A customer table that the installation does not mirror (`pricing.mobilePriceTableCodes` is configured
 * and does not list it) is treated like an absent one: the excluded table is never used and the
 * mobile list is never widened silently. Without that list (legacy/demo configuration) nothing changes.
 */
export function resolveCustomerPriceTable(
  customer: Pick<Customer, 'priceTableCode'>,
  config: InstallationConfiguration,
): ResolvedPriceTable {
  const { pricing, customers } = config;
  const mobileTables = pricing.mobilePriceTableCodes;
  if (
    customer.priceTableCode !== null &&
    (mobileTables === undefined || mobileTables.includes(customer.priceTableCode))
  ) {
    return { kind: 'table', code: customer.priceTableCode, source: 'customer' };
  }
  if (
    customers.customerWithoutPriceTable === 'use_fallback_table' &&
    pricing.fallbackStrategy === 'fixed_table' &&
    pricing.fallbackTableCode !== null
  ) {
    return { kind: 'table', code: pricing.fallbackTableCode, source: 'fallback' };
  }
  return { kind: 'no_resolved_table' };
}

function toEpoch(value: IsoTimestamp): number {
  const epoch = Date.parse(value);
  if (Number.isNaN(epoch)) throw new RangeError(`Invalid timestamp: ${value}`);
  return epoch;
}

/** Effective version of a table at an instant: latest `effectiveFrom <= at`; ties broken by higher version id. */
export function findEffectiveVersion(
  tableCode: number,
  versions: readonly PriceTableVersion[],
  at: IsoTimestamp,
): PriceTableVersion | null {
  const atEpoch = toEpoch(at);
  let best: PriceTableVersion | null = null;
  let bestEpoch = Number.NEGATIVE_INFINITY;
  for (const version of versions) {
    if (version.tableCode !== tableCode) continue;
    const epoch = toEpoch(version.effectiveFrom);
    if (epoch > atEpoch) continue;
    if (epoch > bestEpoch || (epoch === bestEpoch && best !== null && version.versionId > best.versionId)) {
      best = version;
      bestEpoch = epoch;
    }
  }
  return best;
}

export type PriceVersionSource = 'chosen' | 'current';

export interface ResolvedPriceVersion {
  readonly version: PriceTableVersion | null;
  readonly source: PriceVersionSource;
}

export interface ResolvePriceVersionInput {
  readonly tableCode: number;
  readonly versions: readonly PriceTableVersion[];
  readonly choice: PriceVersionChoice | null | undefined;
  readonly at: IsoTimestamp;
}

/**
 * PRICEVER-1: effective version for a customer. The chosen one while it is valid (end of `validUntil` in Brasilia) and belongs
 * to the table; otherwise the current one (`findEffectiveVersion`). No choice = current. A vanished or foreign chosen version also
 * falls back to the current one; nothing is guessed.
 */
export function resolvePriceVersion(input: ResolvePriceVersionInput): ResolvedPriceVersion {
  const { tableCode, versions, choice, at } = input;
  if (choice !== null && choice !== undefined && isPriceVersionChoiceActive(choice.validUntil, at)) {
    const chosen = versions.find((v) => v.versionId === choice.versionId && v.tableCode === tableCode);
    if (chosen !== undefined) return { version: chosen, source: 'chosen' };
  }
  return { version: findEffectiveVersion(tableCode, versions, at), source: 'current' };
}

export interface ResolveListPriceInput {
  readonly productCode: number;
  /** PRICEVER-1: the customer's chosen version, when any; ignored once expired. */
  readonly choice?: PriceVersionChoice | null;
  readonly table: ResolvedPriceTable;
  readonly versions: readonly PriceTableVersion[];
  /** Lookup of the mirrored price row; `undefined` = no row (=> price state `none`). */
  readonly findPrice: (versionId: number, productCode: number) => ListPrice | undefined;
  /** Injected instant (the domain never reads the clock). */
  readonly at: IsoTimestamp;
}

/**
 * List price for a product in a resolved table at an instant.
 * A missing row is `none`, an explicit zero row is `zero`, a positive value is `priced`.
 * Missing is never converted to zero.
 */
export function resolveListPrice(input: ResolveListPriceInput): ResolvedPrice {
  if (input.table.kind === 'no_resolved_table') {
    return { state: 'none', reason: 'no_resolved_table', tableCode: null, versionId: null };
  }
  const tableCode = input.table.code;
  const { version } = resolvePriceVersion({ tableCode, versions: input.versions, choice: input.choice, at: input.at });
  if (!version) {
    return { state: 'none', reason: 'no_effective_version', tableCode, versionId: null };
  }
  const row = input.findPrice(version.versionId, input.productCode);
  if (!row) {
    return { state: 'none', reason: 'no_price_row', tableCode, versionId: version.versionId };
  }
  // Malformed or negative values throw RangeError: mirrored data is validated at the boundary.
  if (isZeroDecimal(row.unitPrice)) {
    return { state: 'zero', unitPrice: '0', tableCode, versionId: version.versionId };
  }
  return {
    state: 'priced',
    unitPrice: normalizeDecimalString(row.unitPrice),
    tableCode,
    versionId: version.versionId,
  };
}

/**
 * Whether an order line with this price state may be placed in a draft (server-side rule).
 * Owner ruling 2026-11-13: only a positive price in the customer's table is orderable. The legacy
 * `productWithoutPrice` / `allowDraftWithoutPrice` keys no longer relax it (the second parameter is
 * accepted for compatibility and ignored).
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function isLineOrderable(state: ListPriceState, _config?: InstallationConfiguration): boolean {
  return state === 'priced';
}
