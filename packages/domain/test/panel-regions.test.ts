import { describe, expect, it } from 'vitest';
import { heatClass, panelRegions, placeKey, regionState, shareOf, REGION_STATES, type RegionCustomer } from '../src/panel-regions.js';

const customer = (
  customerCode: number,
  state: string | null,
  city: string | null,
  neighborhood: string | null,
  amount: string | null,
  sellerCode: number | null = 1,
): RegionCustomer => ({ customerCode, name: `CLIENTE ${customerCode}`, state, city, neighborhood, sellerCode, amount, documents: amount === null ? 0 : 2 });

const customers: RegionCustomer[] = [
  customer(1, 'SP', 'SAO PAULO', 'CENTRO', '600.00', 10),
  customer(2, 'sp', ' São  Paulo ', 'Centro ', '200.00', 11),
  customer(3, 'SP', 'São Paulo', null, '100.00', null),
  customer(4, 'SP', 'São Paulo', 'MOOCA', null),
  customer(5, 'SP', null, 'Centro', '100.00', 10),
  customer(6, 'BA', 'SALVADOR', 'BARRA', '500.00', 12),
  customer(7, null, null, null, '500.00', 12),
];
const cities = [
  { name: 'SAO PAULO', uf: 'SP', ibge: '3550308' },
  { name: 'CAMPINAS', uf: 'SP', ibge: '3509502' },
  { name: 'SALVADOR', uf: 'BA', ibge: '2927408' },
];
const products = [
  { customerCode: 1, productCode: 100, amount: '400.00' },
  { customerCode: 2, productCode: 100, amount: '100.00' },
  { customerCode: 1, productCode: 200, amount: '200.00' },
  { customerCode: 6, productCode: 300, amount: '500.00' },
];
const view = (area: { uf?: string; city?: string; neighborhood?: string } = {}) => panelRegions({ customers, cities, products, ...area });

describe('states and names', () => {
  it('knows the 27 states, their IBGE code and macro region', () => {
    expect(REGION_STATES).toHaveLength(27);
    expect(regionState('sp')).toMatchObject({ uf: 'SP', ibge: '35', name: 'São Paulo', macro: 'Sudeste' });
    expect(regionState('DF')?.macro).toBe('Centro-Oeste');
    expect(regionState('EX')).toBeUndefined();
    expect(new Set(REGION_STATES.map((s) => s.macro)).size).toBe(5);
  });

  it('groups spelling variants', () => {
    expect(placeKey('  São   Paulo ')).toBe(placeKey('SAO PAULO'));
  });
});

describe('shares and heat', () => {
  it('gives one decimal, and null without a whole', () => {
    expect(shareOf('1', '3')).toBe('33.3');
    expect(shareOf('0', '3')).toBe('0.0');
    expect(shareOf('1', '0.00')).toBeNull();
  });

  it('classes by the ratio to the largest', () => {
    expect([0, 4, 4.1, 12.1, 30.1, 60.1, 100].map((v) => heatClass(String(v), '100'))).toEqual([0, 1, 2, 3, 4, 5, 5]);
    expect(heatClass('60', '100')).toBe(4);
    expect(heatClass('1', '0')).toBe(0);
  });
});

describe('drill-down', () => {
  it('country: states and macro regions add up to the value, unknown addresses included', () => {
    const country = view();
    expect(country).toMatchObject({ level: 'country', value: '2000.00', share: null, uf: null, sellers: [] });
    expect(country.areas).toHaveLength(28);
    expect(country.areas.slice(0, 3).map((a) => [a.key, a.value, a.share])).toEqual([
      ['SP', '1000.00', '50.0'],
      ['BA', '500.00', '25.0'],
      ['', '500.00', '25.0'],
    ]);
    expect(country.areas[2]?.name).toBe('Sem estado');
    expect(country.macroRegions.slice(0, 2)).toEqual([
      { name: 'Sudeste', value: '1000.00', share: '50.0' },
      { name: 'Nordeste', value: '500.00', share: '25.0' },
    ]);
    expect(country.customers).toEqual([]);
    expect(country.products[0]).toEqual({ productCode: 100, value: '500.00', share: '25.0' });
  });

  it('state: every registered city, variants grouped, "Sem cidade", representatives by value', () => {
    const state = view({ uf: 'SP' });
    expect(state).toMatchObject({ level: 'state', value: '1000.00', share: '50.0' });
    expect(state.areas).toEqual([
      { key: 'Sao Paulo', name: 'Sao Paulo', ibge: '3550308', value: '900.00', share: '90.0' },
      { key: 'Sem cidade', name: 'Sem cidade', ibge: null, value: '100.00', share: '10.0' },
      { key: 'Campinas', name: 'Campinas', ibge: '3509502', value: '0.00', share: '0.0' },
    ]);
    expect(state.sellers).toEqual([10, 11]);
  });

  it('city: neighbourhoods, including those with customers but no sale', () => {
    const city = view({ uf: 'SP', city: 'SÃO PAULO' });
    expect(city).toMatchObject({ level: 'city', city: 'Sao Paulo', value: '900.00', share: '90.0' });
    expect(city.areas.map((a) => [a.name, a.value])).toEqual([
      ['Centro', '800.00'],
      ['Sem bairro', '100.00'],
      ['Mooca', '0.00'],
    ]);
  });

  it('neighbourhood: the customers that bought, with their invoices', () => {
    const hood = view({ uf: 'SP', city: 'Sao Paulo', neighborhood: 'centro' });
    expect(hood).toMatchObject({ level: 'neighborhood', neighborhood: 'Centro', value: '800.00', share: '88.9', areas: [] });
    expect(hood.customers).toEqual([
      { customerCode: 1, name: 'Cliente 1', orders: 2, value: '600.00' },
      { customerCode: 2, name: 'Cliente 2', orders: 2, value: '200.00' },
    ]);
    expect(hood.products.map((p) => [p.productCode, p.value, p.share])).toEqual([
      [100, '500.00', '62.5'],
      [200, '200.00', '25.0'],
    ]);
  });

  it('keeps at most five products and answers zero for an area without anything', () => {
    const many = panelRegions({ customers, cities, products: [1, 2, 3, 4, 5, 6].map((n) => ({ customerCode: 1, productCode: n, amount: `${n}.00` })) });
    expect(many.products.map((p) => p.productCode)).toEqual([6, 5, 4, 3, 2]);
    expect(view({ uf: 'AC' })).toMatchObject({ value: '0.00', share: '0.0', areas: [], sellers: [], products: [] });
  });
});
