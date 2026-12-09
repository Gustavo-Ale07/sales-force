import type { CommissionRule, CommissionRuleBand, ManagementProductBucket, PanelCommissionLine, PanelDocument } from '@salesforce/domain';
import { SankhyaGatewayError } from './errors.js';
import type { ReadOptions } from './gateway.js';

/**
 * Management panel reads (manager only): read-only monthly AGGREGATES per seller or customer code, the invoices, orders and
 * commission notes behind the panel's sums, plus the seller identity. Only codes, document numbers and dates, display names of sellers/regions/groups and decimal strings cross the boundary: never customer names or
 * tax ids, cost, margin or credentials. Commission is what the installation's own ERP functions compute; nothing is
 * calculated here.
 */

export interface ManagementPurchaseMonth {
  readonly customerCode: number;
  readonly month: string;
  readonly amount: string;
  readonly documents: number;
}

export interface ManagementCustomerProductMonth {
  readonly month: string;
  readonly customerCode: number;
  readonly productCode: number;
  readonly amount: string;
}

export interface ManagementCommissionBilling {
  readonly sellerCode: number;
  readonly month: string;
  readonly commission: string;
}

/** Invoiced item value per month, seller of the note, customer and product. */
export interface ManagementItemSale {
  readonly month: string;
  readonly sellerCode: number;
  readonly customerCode: number;
  readonly productCode: number;
  readonly amount: string;
}

/** Description of a product invoiced in the window (panel display only); a product without a description is not delivered. */
export interface ManagementProductName {
  readonly productCode: number;
  readonly name: string;
}

/** An active commission rule with the ERP id of each band. */
export interface ManagementCommissionRule extends CommissionRule {
  readonly bands: readonly (CommissionRuleBand & { readonly id: number })[];
}

export type { ManagementProductBucket, PanelDocument as ManagementDocument, PanelCommissionLine as ManagementCommissionLine };

export const MANAGEMENT_WINDOW_MONTHS = 36;
export const MANAGEMENT_PRODUCT_WINDOW_MONTHS = 13;

export interface ManagementSellerProfile {
  readonly sellerCode: number;
  readonly nickname: string;
  /** Name of the single ERP user of the seller outside the manager group; `null` when there is none or more than one. */
  readonly userName: string | null;
  readonly supervisorCode: number | null;
  readonly supervisorName: string | null;
  readonly regionName: string | null;
  readonly groupCode: number | null;
  readonly groupName: string | null;
}

export interface ManagementWindowConfig {
  /** Calendar months, the current one included. */
  readonly windowMonths?: number;
  /** Reference day `YYYY-MM-DD`; default the gateway clock. */
  readonly asOf?: string;
}

export interface ManagementOrderConfig extends ManagementWindowConfig {
  /** Sales-order TOPs (installation configuration), 1 to 50 positive integers. */
  readonly topCodes: readonly number[];
}

export interface ManagementSellerConfig {
  /** ERP user group of the managers, left out of the name lookup; `null` = none. */
  readonly managerGroupCode: number | null;
  /** Optional additional seller column holding the sales group, and its registry table. Both or neither. */
  readonly sellerGroup: { readonly field: string; readonly table: string } | null;
}

export interface ManagementPurchaseConfig {
  /** Reference day, used by the fake only: the real read covers the whole history. */
  readonly asOf?: string;
  /** TOPs of the imported financial history (installation configuration); empty = invoiced notes only. */
  readonly legacyTopCodes: readonly number[];
}

export interface ManagementCommissionConfig extends ManagementWindowConfig {
  /** Name of the installation's ERP function computing the commission of one item. */
  readonly commissionFunction: string;
  /** Operations flagged as promotional; may be empty. */
  readonly promoTopCodes: readonly number[];
}

export interface ManagementCommissionBillingConfig extends ManagementWindowConfig {
  /** Name of the ERP function over a seller's month invoiced; `null` = the installation has none. */
  readonly billingFunction: string | null;
}

export interface ManagementOpenCommissionConfig {
  readonly commissionFunction: string;
  readonly promoTopCodes: readonly number[];
  /** Sales-order TOPs; empty = no open orders are read. */
  readonly topCodes: readonly number[];
}

export interface ManagementCommissionRuleConfig {
  /**
   * Header table of the installation's commission rules; its bands, product groups and sellers are the same name with the
   * suffixes FAI, GRP and VEN. `null` = the installation configures no rule tables.
   */
  readonly ruleTable: string | null;
}

export interface ManagementOpenCommissionReadOptions extends ReadOptions {
  readonly config: ManagementOpenCommissionConfig;
}
export interface ManagementCommissionRuleReadOptions extends ReadOptions {
  readonly config: ManagementCommissionRuleConfig;
}

export interface ManagementPurchaseReadOptions extends ReadOptions {
  readonly config: ManagementPurchaseConfig;
}
export interface ManagementCommissionReadOptions extends ReadOptions {
  readonly config: ManagementCommissionConfig;
}
export interface ManagementCommissionBillingReadOptions extends ReadOptions {
  readonly config: ManagementCommissionBillingConfig;
}

export interface ManagementWindowReadOptions extends ReadOptions {
  readonly config: ManagementWindowConfig;
}
export interface ManagementOrderReadOptions extends ReadOptions {
  readonly config: ManagementOrderConfig;
}
export interface ManagementSellerReadOptions extends ReadOptions {
  readonly config: ManagementSellerConfig;
}

/** An ERP identifier that may be interpolated in SQL text: uppercase letters, digits and underscore only. */
export const ERP_IDENTIFIER_PATTERN = /^[A-Z][A-Z0-9_]{0,29}$/;

function invalid(detail: string): SankhyaGatewayError {
  return new SankhyaGatewayError('validation', { code: 'invalid_management_config', message: `Management read refused: ${detail}.` });
}

/** Inclusive first day of the window, `YYYY-MM-DD`. Throws before anything reaches SQL text. */
export function managementWindowStart(config: ManagementWindowConfig, defaultMonths: number, nowIso: string): string {
  const months = config.windowMonths ?? defaultMonths;
  if (!Number.isInteger(months) || months < 1 || months > 120) throw invalid('windowMonths must be an integer from 1 to 120');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(config.asOf ?? nowIso.slice(0, 10));
  if (match === null) throw invalid('asOf must be a YYYY-MM-DD date');
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 - (months - 1), 1)).toISOString().slice(0, 10);
}

export function validateManagementTops(topCodes: readonly number[]): readonly number[] {
  if (!Array.isArray(topCodes) || topCodes.length < 1 || topCodes.length > 50) throw invalid('topCodes must list 1 to 50 TOP codes');
  for (const top of topCodes) {
    if (!Number.isSafeInteger(top) || top < 1 || top > 999_999) throw invalid('every TOP code must be a positive integer');
  }
  return [...new Set(topCodes)].sort((a, b) => a - b);
}

/** A TOP list that may be empty (optional installation configuration). */
export function validateOptionalManagementTops(topCodes: readonly number[]): readonly number[] {
  return topCodes.length === 0 ? [] : validateManagementTops(topCodes);
}

/** A function name that may be interpolated in SQL text. */
export function validateManagementFunction(name: string): string {
  if (!ERP_IDENTIFIER_PATTERN.test(name)) throw invalid('the commission function names must be plain identifiers');
  return name;
}

/** Longest rule header table name: the three-letter suffix of the child tables must still fit an identifier. */
export const MANAGEMENT_RULE_TABLE_MAX_LENGTH = 27;

export function validateManagementRuleTable(name: string): string {
  if (!ERP_IDENTIFIER_PATTERN.test(name) || name.length > MANAGEMENT_RULE_TABLE_MAX_LENGTH) {
    throw invalid('the commission rule table must be a plain identifier of up to 27 characters');
  }
  return name;
}

/** The months of a window, oldest first: `[from, to)` day bounds for one query per month. */
export function managementMonthRanges(config: ManagementWindowConfig, defaultMonths: number, nowIso: string): { month: string; from: string; to: string }[] {
  const start = managementWindowStart(config, defaultMonths, nowIso);
  const count = config.windowMonths ?? defaultMonths;
  const day = (offset: number): string => new Date(Date.UTC(Number(start.slice(0, 4)), Number(start.slice(5, 7)) - 1 + offset, 1)).toISOString().slice(0, 10);
  return Array.from({ length: count }, (_, i) => ({ month: day(i).slice(0, 7), from: day(i), to: day(i + 1) }));
}

export function validateManagementSellerConfig(config: ManagementSellerConfig): ManagementSellerConfig {
  const { managerGroupCode, sellerGroup } = config;
  if (managerGroupCode !== null && (!Number.isSafeInteger(managerGroupCode) || managerGroupCode < 1)) {
    throw invalid('managerGroupCode must be a positive integer');
  }
  if (sellerGroup !== null && (!ERP_IDENTIFIER_PATTERN.test(sellerGroup.field) || !ERP_IDENTIFIER_PATTERN.test(sellerGroup.table))) {
    throw invalid('the seller group field and table must be plain identifiers');
  }
  return config;
}
