import { describe, expect, it } from 'vitest';
import {
  findEffectiveVersion,
  isPriceVersionChoiceActive,
  isValidPriceVersionDate,
  priceVersionChoiceEndsAt,
  resolveListPrice,
  resolvePriceVersion,
  type PriceTableVersion,
} from '../src/index.js';

const v11: PriceTableVersion = { versionId: 11, tableCode: 5, effectiveFrom: '2026-01-01T03:00:00.000Z' };
const v13: PriceTableVersion = { versionId: 13, tableCode: 5, effectiveFrom: '2026-08-17T03:00:00.000Z' };
const other: PriceTableVersion = { versionId: 99, tableCode: 7, effectiveFrom: '2026-01-01T03:00:00.000Z' };
const versions = [v11, v13, other];
const now = '2026-12-01T15:00:00.000Z';

describe('PRICEVER-1 validity (end of the day in Brasilia)', () => {
  it('ends at 23:59:59.999 of the chosen day, i.e. 02:59:59.999Z of the next day', () => {
    expect(priceVersionChoiceEndsAt('2026-12-05')).toBe('2026-12-06T02:59:59.999Z');
  });
  it('is active at 23:59:59 Brasilia of the last day', () => {
    expect(isPriceVersionChoiceActive('2026-12-05', '2026-12-06T02:59:59.000Z')).toBe(true);
    expect(isPriceVersionChoiceActive('2026-12-05', '2026-12-06T02:59:59.999Z')).toBe(true);
  });
  it('is expired at 00:00:00 Brasilia of the next day', () => {
    expect(isPriceVersionChoiceActive('2026-12-05', '2026-12-06T03:00:00.000Z')).toBe(false);
  });
  it('is active the whole day, including 00:00 Brasilia of the same day', () => {
    expect(isPriceVersionChoiceActive('2026-12-05', '2026-12-05T03:00:00.000Z')).toBe(true);
    expect(isPriceVersionChoiceActive('2026-12-05', '2026-12-05T01:00:00.000Z')).toBe(true);
  });
  it('rejects malformed dates', () => {
    expect(isValidPriceVersionDate('2026-12-05')).toBe(true);
    expect(isValidPriceVersionDate('2026-02-30')).toBe(false);
    expect(isValidPriceVersionDate('05/12/2026')).toBe(false);
    expect(() => priceVersionChoiceEndsAt('x')).toThrow(RangeError);
  });
});

describe('PRICEVER-1 resolvePriceVersion', () => {
  it('no choice (null) = the current version', () => {
    expect(resolvePriceVersion({ tableCode: 5, versions, choice: null, at: now })).toEqual({ version: v13, source: 'current' });
  });
  it('an active choice wins over the current version', () => {
    const r = resolvePriceVersion({ tableCode: 5, versions, choice: { versionId: 11, validUntil: '2026-12-05' }, at: now });
    expect(r).toEqual({ version: v11, source: 'chosen' });
  });
  it('an expired choice goes back to the current version, silently', () => {
    const r = resolvePriceVersion({ tableCode: 5, versions, choice: { versionId: 11, validUntil: '2026-11-30' }, at: now });
    expect(r).toEqual({ version: v13, source: 'current' });
  });
  it('edge: the last instant is chosen, the next one is current', () => {
    const choice = { versionId: 11, validUntil: '2026-12-01' };
    expect(resolvePriceVersion({ tableCode: 5, versions, choice, at: '2026-12-02T02:59:59.999Z' }).source).toBe('chosen');
    expect(resolvePriceVersion({ tableCode: 5, versions, choice, at: '2026-12-02T03:00:00.000Z' }).source).toBe('current');
  });
  it('a version of another table is never used', () => {
    const r = resolvePriceVersion({ tableCode: 5, versions, choice: { versionId: 99, validUntil: '2026-12-05' }, at: now });
    expect(r).toEqual({ version: v13, source: 'current' });
  });
  it('a chosen version that no longer exists falls back to the current one', () => {
    const r = resolvePriceVersion({ tableCode: 5, versions, choice: { versionId: 12, validUntil: '2026-12-05' }, at: now });
    expect(r).toEqual({ version: v13, source: 'current' });
  });
  it('no versions at all: nothing', () => {
    expect(resolvePriceVersion({ tableCode: 5, versions: [], choice: null, at: now })).toEqual({ version: null, source: 'current' });
  });
});

describe('PRICEVER-1 resolveListPrice with a chosen version', () => {
  const prices = new Map<string, string>([
    ['13:2791', '8.30'],
    ['11:2791', '7.90'],
    ['11:500', '10'],
  ]);
  const findPrice = (versionId: number, productCode: number) => {
    const unitPrice = prices.get(`${versionId}:${productCode}`);
    return unitPrice === undefined ? undefined : { versionId, productCode, unitPrice };
  };
  const base = { table: { kind: 'table', code: 5, source: 'customer' } as const, versions, findPrice, at: now };

  it('uses the chosen version price', () => {
    const r = resolveListPrice({ ...base, productCode: 2791, choice: { versionId: 11, validUntil: '2026-12-05' } });
    expect(r).toMatchObject({ state: 'priced', unitPrice: '7.9', tableCode: 5, versionId: 11 });
  });
  it('a product without a row in the chosen version has no price (never the current one)', () => {
    const r = resolveListPrice({ ...base, productCode: 2830, choice: { versionId: 11, validUntil: '2026-12-05' } });
    expect(r.state).toBe('none');
  });
  it('an expired choice prices by the current version', () => {
    const r = resolveListPrice({ ...base, productCode: 2791, choice: { versionId: 11, validUntil: '2026-11-30' } });
    expect(r).toMatchObject({ state: 'priced', unitPrice: '8.3', versionId: 13 });
  });
  it('without a choice nothing changes', () => {
    const r = resolveListPrice({ ...base, productCode: 2791 });
    expect(r).toMatchObject({ state: 'priced', unitPrice: '8.3', versionId: 13 });
    expect(findEffectiveVersion(5, versions, now)).toBe(v13);
  });
});
