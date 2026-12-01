/* eslint-disable @typescript-eslint/no-explicit-any -- tests patch deliberately malformed facts */
import { isIpiFreeTop } from '@salesforce/domain';
import { PLAC_CONFIGURATION_FACTS, type ConfigurationFacts, type EnabledTopRow } from '@salesforce/sankhya';
import { describe, expect, it } from 'vitest';
import { toOrderEntryConfiguration } from '../../src/configuration/configuration-summary.js';
import { overlayConfigurationFacts } from '../../src/configuration/sankhya-overlay.js';
import { baseConfiguration } from '../helpers/overlay-base.js';

function factsWith(patch: (facts: Record<string, any>) => void): ConfigurationFacts {
  const facts = structuredClone(PLAC_CONFIGURATION_FACTS) as unknown as Record<string, any>;
  patch(facts);
  return facts as ConfigurationFacts;
}

describe('TOP rules mirrored from Sankhya (owner 2026-12-01: never the name)', () => {
  const run = (patch: (facts: Record<string, any>) => void = () => undefined, previous?: any) =>
    overlayConfigurationFacts({ base: baseConfiguration(), facts: factsWith(patch), ...(previous === undefined ? {} : { previous }) });
  const rules = (out: ReturnType<typeof overlayConfigurationFacts>) => (out.snapshot as any).sales.topRules as { code: number; hasIpi: boolean | null; addsIpiToTotal: boolean | null; priceBase: string | null }[];

  it('stores one rule per enabled TOP, read from the facts', () => {
    const out = run((f) => {
      const row = (f['q3EnabledTops'].rows as EnabledTopRow[]).find((t) => t.topCode === 1000) as any;
      row.hasIpi = false;
      row.addsIpiToTotal = false;
      row.priceBase = 'R';
    });
    const eligible = (out.snapshot as any).sales.eligibleOrderTopCodes as number[];
    expect(rules(out).map((r) => r.code)).toEqual([...eligible].sort((a, b) => a - b));
    expect(rules(out).find((r) => r.code === 1000)).toMatchObject({ hasIpi: false, addsIpiToTotal: false, priceBase: 'R' });
  });

  it('the IPI-free decision follows the rule, not the TOP name', () => {
    const out = run((f) => {
      const row = (f['q3EnabledTops'].rows as EnabledTopRow[]).find((t) => t.topCode === 1000) as any;
      row.addsIpiToTotal = false;
      row.name = 'PEDIDO DE VENDA - ZFM';
      const other = (f['q3EnabledTops'].rows as EnabledTopRow[]).find((t) => t.topCode === 1001) as any;
      other.name = 'PEDIDO DE VENDA - ZFM';
      other.hasIpi = true;
      other.addsIpiToTotal = true;
    });
    const sales = (out.snapshot as any).sales;
    expect(isIpiFreeTop(sales, 1000)).toBe(true);
    expect(isIpiFreeTop(sales, 1001)).toBe(false);
    expect(isIpiFreeTop(sales, 424242)).toBe(false);
  });

  it('a TOP whose rule was not read (null) is not IPI free: the estimate stays and Sankhya decides', () => {
    const out = run((f) => {
      const row = (f['q3EnabledTops'].rows as EnabledTopRow[]).find((t) => t.topCode === 1000) as any;
      row.hasIpi = null;
      row.addsIpiToTotal = null;
    });
    expect(isIpiFreeTop((out.snapshot as any).sales, 1000)).toBe(false);
  });

  it('the rules travel in the order-entry configuration so the app keeps them offline', () => {
    const out = run((f) => {
      ((f['q3EnabledTops'].rows as EnabledTopRow[]).find((t) => t.topCode === 1000) as any).addsIpiToTotal = false;
    });
    const entry = toOrderEntryConfiguration(out.snapshot as any, null);
    expect(entry.sales.orderTops.rules?.find((r) => r.code === 1000)).toMatchObject({ addsIpiToTotal: false });
  });
});
