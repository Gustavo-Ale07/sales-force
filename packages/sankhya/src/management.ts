import type { ManagementOrderBalance, ManagementProductBucket, ManagementSalesBucket } from '@salesforce/domain';
import { SankhyaGatewayError } from './errors.js';
import type { ReadOptions } from './gateway.js';

/**
 * Management panel reads: read-only monthly AGGREGATES per seller plus the seller identity. Only codes, display names of
 * sellers/regions/groups and decimal strings cross the boundary: never customers, cost, margin, commission or credentials.
 */

export type { ManagementOrderBalance, ManagementProductBucket, ManagementSalesBucket };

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
