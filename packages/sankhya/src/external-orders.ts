import type { DecimalString } from '@salesforce/domain';
import { SankhyaGatewayError } from './errors.js';
import type { ReadOptions } from './gateway.js';

/**
 * Orders placed in the ERP by another origin (read-only mirror of mobility orders that Sales Force did not write).
 * Sales Force-shaped types only: no ERP table or column name crosses this boundary (P-02, P-03).
 */

export interface ExternalOrderReadOptions extends ReadOptions {
  /** Inclusive start of the negotiation date, `YYYY-MM-DD` (a real calendar day). Validated before any SQL is built. */
  readonly since: string;
}

export interface ExternalOrder {
  readonly erpNumber: number;
  readonly customerCode: number;
  /** `null` when the ERP order has no seller (code 0). */
  readonly sellerCode: number | null;
  readonly topCode: number;
  /** Negotiation date, `YYYY-MM-DD`. */
  readonly negotiatedAt: string;
  readonly totalAmount: DecimalString;
  readonly ipiAmount: DecimalString | null;
  /** Payment negotiation of the order; `null` when the ERP has none. */
  readonly negotiationTypeCode: number | null;
  /** Last change of the order in the ERP, ISO 8601 with offset; `null` when absent. */
  readonly changedAt: string | null;
  readonly freightAmount: DecimalString | null;
  /** Who pays the freight, or none; `null` when the ERP has no known value. */
  readonly freightType: 'CIF' | 'FOB' | 'SEM_FRETE' | null;
  readonly carrierCode: number | null;
  readonly carrierName: string | null;
  readonly notes: string | null;
  /** Company of the note; `null` when the ERP holds none. */
  readonly companyCode: number | null;
  /** Load order of the note; `null` when empty. */
  readonly loadOrder: number | null;
}

export interface ExternalOrderItem {
  readonly erpNumber: number;
  readonly lineNo: number;
  readonly productCode: number;
  readonly description: string;
  readonly unit: string | null;
  readonly quantity: DecimalString;
  readonly unitPrice: DecimalString | null;
  readonly discountPercent: DecimalString | null;
  /** Net line value (gross minus discount). */
  readonly lineTotal: DecimalString | null;
  readonly ipiAmount: DecimalString | null;
}

function validDay(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Returns the validated day or throws a `validation` error; the only way `since` reaches SQL text. */
export function validateExternalOrderSince(since: unknown): string {
  if (typeof since !== 'string' || !validDay(since)) {
    throw new SankhyaGatewayError('validation', {
      code: 'invalid_external_orders_since',
      message: 'External orders read refused: since must be a valid YYYY-MM-DD date.',
    });
  }
  return since;
}
