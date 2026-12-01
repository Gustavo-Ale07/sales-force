import type { IsoTimestamp } from './entities.js';

/**
 * PRICEVER-1 (owner rule 2026-12-01): a customer is bound to a price TABLE; Sankhya picks the version by validity. The Force lets a
 * manager pin one customer to an older version until a date. After that date (end of the day in Brasilia) the customer returns to
 * the current version by itself. Pure rules; the server evaluates them (never only the device).
 * The resolution itself (`resolvePriceVersion`) lives in `pricing.ts` next to `findEffectiveVersion`.
 */

/** Brasilia is UTC-3 all year (Brazil has had no daylight saving time since 2019). */
const BRASILIA_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The chosen version of a customer and the last day it applies (inclusive, `YYYY-MM-DD`, Brasilia). */
export interface PriceVersionChoice {
  readonly versionId: number;
  readonly validUntil: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date written `YYYY-MM-DD`. */
export function isValidPriceVersionDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

/** First instant AFTER the validity: 00:00:00 of the next day in Brasilia. */
function expiresAtMs(validUntil: string): number {
  if (!isValidPriceVersionDate(validUntil)) throw new RangeError(`Invalid price version date: ${validUntil}`);
  return Date.parse(`${validUntil}T00:00:00.000Z`) + DAY_MS + BRASILIA_OFFSET_MS;
}

/** Last instant of the validity: 23:59:59.999 of `validUntil` in Brasilia. */
export function priceVersionChoiceEndsAt(validUntil: string): IsoTimestamp {
  return new Date(expiresAtMs(validUntil) - 1).toISOString();
}

/** The calendar day (Brasilia) of an instant. */
export function brasiliaDateOf(at: IsoTimestamp): string {
  const epoch = Date.parse(at);
  if (Number.isNaN(epoch)) throw new RangeError(`Invalid timestamp: ${at}`);
  return new Date(epoch - BRASILIA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Whether the choice still applies at the instant (until the end of the last day, Brasilia). */
export function isPriceVersionChoiceActive(validUntil: string, at: IsoTimestamp): boolean {
  const epoch = Date.parse(at);
  if (Number.isNaN(epoch)) throw new RangeError(`Invalid timestamp: ${at}`);
  return epoch < expiresAtMs(validUntil);
}
