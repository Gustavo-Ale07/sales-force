import type { InstallationConfiguration, NegotiationType, TopRule } from './configuration.js';

type SalesConfiguration = InstallationConfiguration['sales'];

/**
 * Order TOP (D-A, D-B). The TOPs an order may carry: the installation's explicit list, or, when it has none,
 * the order and quotation TOPs it configures. Pure; the values come only from configuration.
 */
export function eligibleOrderTopCodesOf(sales: SalesConfiguration): readonly number[] {
  if (sales.eligibleOrderTopCodes !== undefined) return sales.eligibleOrderTopCodes;
  return [sales.orderTopCode, sales.quotationTopCode].filter((code): code is number => code !== null);
}

export type OrderTopResolution =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly code: 'order_top_not_eligible' };

/** The TOP an order is stored with: the requested one when eligible, the configured default when none is requested. */
export function resolveOrderTopCode(requested: number | null | undefined, sales: SalesConfiguration): OrderTopResolution {
  const value = requested ?? sales.orderTopCode;
  if (value === null) return { ok: true, value: null };
  return eligibleOrderTopCodesOf(sales).includes(value) ? { ok: true, value } : { ok: false, code: 'order_top_not_eligible' };
}

/** A quotation is an order carrying the quotation TOP (no separate state machine). */
export function isQuotationTopCode(topCode: number | null, sales: SalesConfiguration): boolean {
  return topCode !== null && sales.quotationTopCode !== null && topCode === sales.quotationTopCode;
}

/** Shown when Sankhya gave no description for a TOP: never the numeric code (owner 2026-11-30). */
export const TOP_NAME_FALLBACK = 'Tipo de operação';

/** The TOP's description as read from Sankhya (trimmed); null only when the order has no TOP. */
export function topNameOf(topCode: number | null, sales: SalesConfiguration): string | null {
  if (topCode === null) return null;
  const label = sales.topLabels?.find((entry) => entry.code === topCode)?.label.trim();
  return label === undefined || label === '' ? TOP_NAME_FALLBACK : label;
}

/** The mirrored rule of a TOP; undefined when the TOP was not synced yet (never a guess). */
export function topRuleOf(sales: SalesConfiguration, topCode: number | null): TopRule | undefined {
  return topCode === null ? undefined : sales.topRules?.find((rule) => rule.code === topCode);
}

/**
 * Owner rules 2026-12-01: Sankhya zeroes the IPI on a TOP that has no IPI or does not add it to the total (the Zona Franca de Manaus TOPs). The estimate for
 * such a TOP uses IPI zero. Read from the mirrored rule, never from the TOP's name; a TOP not synced yet (or with both columns unread) is NOT
 * IPI free: the current estimate stays and Sankhya decides.
 */
export function isIpiFreeTopRules(rules: readonly TopRule[] | undefined, topCode: number | null): boolean {
  const rule = topCode === null ? undefined : rules?.find((entry) => entry.code === topCode);
  return rule !== undefined && (rule.hasIpi === false || rule.addsIpiToTotal === false);
}

export function isIpiFreeTop(sales: SalesConfiguration, topCode: number | null): boolean {
  return isIpiFreeTopRules(sales.topRules, topCode);
}

/** A quote TOP: the quotation TOP or any TOP of the quote group (both from configuration). */
export function isQuoteTopCode(topCode: number | null, sales: SalesConfiguration): boolean {
  if (topCode === null) return false;
  return isQuotationTopCode(topCode, sales) || sales.quoteTopCodes?.includes(topCode) === true;
}

/** Every TOP code that counts as a quote (the list form of {@link isQuoteTopCode}). */
export function quoteTopCodesOf(sales: SalesConfiguration): readonly number[] {
  return [...new Set([...(sales.quotationTopCode === null ? [] : [sales.quotationTopCode]), ...(sales.quoteTopCodes ?? [])])];
}

/** A bonus TOP, read from the mirrored Sankhya rule (never the TOP's name); a TOP not synced or with the column unread is not a bonus. */
export function isBonusTopCode(topCode: number | null, sales: SalesConfiguration): boolean {
  return topRuleOf(sales, topCode)?.bonus === true;
}

/**
 * A TOP whose orders are not sales for the customer's order history ("itens de sempre", §3.57): today quote or bonus. Sample and shipment
 * (remessa) have no validated Sankhya source yet (open gap): when one exists, add it HERE and every consumer follows.
 */
export function isNonSaleTopCode(topCode: number | null, sales: SalesConfiguration): boolean {
  return isQuoteTopCode(topCode, sales) || isBonusTopCode(topCode, sales);
}

export interface OrderTopOption {
  readonly code: number;
  readonly name: string;
  readonly isQuote: boolean;
}

/** Every TOP a document may carry, with its Sankhya name and quote mark, in the configured order. */
export function orderTopOptions(sales: SalesConfiguration): readonly OrderTopOption[] {
  return eligibleOrderTopCodesOf(sales).map((code) => ({ code, name: topNameOf(code, sales) ?? TOP_NAME_FALLBACK, isQuote: isQuoteTopCode(code, sales) }));
}

/** The TOP a new document starts with (owner 2026-12-07): the configured sales order, never a quote. Quotes stay in the list. */
export function defaultNewDocumentTopCode(sales: SalesConfiguration): number | null {
  const orders = orderTopOptions(sales).filter((option) => !option.isQuote);
  const preferred = orders.find((option) => option.code === sales.orderTopCode) ?? orders[0];
  return preferred === undefined ? sales.orderTopCode : preferred.code;
}

/** TOPs a quote may be converted into: eligible and not a quote. */
export function convertTargetTopCodes(sales: SalesConfiguration): readonly number[] {
  return orderTopOptions(sales)
    .filter((option) => !option.isQuote)
    .map((option) => option.code);
}

/** "Transformar em pedido" is offered for a quote that can still be edited (same rule as Editar) when there is somewhere to go. */
export function canConvertQuote(facts: { readonly isQuote: boolean; readonly canEdit: boolean; readonly targetCount: number }): boolean {
  return facts.isQuote && facts.canEdit && facts.targetCount > 0;
}

/** Negotiation types a draft can use and an API list can show (D-B). */
export function sellableNegotiationTypes(sales: SalesConfiguration): readonly NegotiationType[] {
  return sales.negotiationTypes.filter((type) => type.sellable !== false);
}
