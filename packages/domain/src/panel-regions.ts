/**
 * "Regiões" of the management panel: the month's invoicing by the customer's address, Brasil > estado > cidade > bairro.
 * Pure and deterministic; money is exact decimal.
 */
import { Decimal } from 'decimal.js';
import { displayName } from './management.js';

export type MacroRegion = 'Norte' | 'Nordeste' | 'Centro-Oeste' | 'Sudeste' | 'Sul';

export interface RegionState {
  readonly uf: string;
  /** Two-digit IBGE state code. */
  readonly ibge: string;
  readonly name: string;
  readonly macro: MacroRegion;
}

const states = (macro: MacroRegion, rows: readonly (readonly [string, string, string])[]): RegionState[] =>
  rows.map(([uf, ibge, name]) => ({ uf, ibge, name, macro }));

export const REGION_STATES: readonly RegionState[] = [
  ...states('Norte', [['RO', '11', 'Rondônia'], ['AC', '12', 'Acre'], ['AM', '13', 'Amazonas'], ['RR', '14', 'Roraima'], ['PA', '15', 'Pará'], ['AP', '16', 'Amapá'], ['TO', '17', 'Tocantins']]),
  ...states('Nordeste', [['MA', '21', 'Maranhão'], ['PI', '22', 'Piauí'], ['CE', '23', 'Ceará'], ['RN', '24', 'Rio Grande do Norte'], ['PB', '25', 'Paraíba'], ['PE', '26', 'Pernambuco'], ['AL', '27', 'Alagoas'], ['SE', '28', 'Sergipe'], ['BA', '29', 'Bahia']]),
  ...states('Sudeste', [['MG', '31', 'Minas Gerais'], ['ES', '32', 'Espírito Santo'], ['RJ', '33', 'Rio de Janeiro'], ['SP', '35', 'São Paulo']]),
  ...states('Sul', [['PR', '41', 'Paraná'], ['SC', '42', 'Santa Catarina'], ['RS', '43', 'Rio Grande do Sul']]),
  ...states('Centro-Oeste', [['MS', '50', 'Mato Grosso do Sul'], ['MT', '51', 'Mato Grosso'], ['GO', '52', 'Goiás'], ['DF', '53', 'Distrito Federal']]),
];

const BY_UF = new Map(REGION_STATES.map((state) => [state.uf, state]));

export const regionState = (uf: string): RegionState | undefined => BY_UF.get(uf.trim().toUpperCase());

export const NO_STATE = 'Sem estado';
export const NO_CITY = 'Sem cidade';
export const NO_NEIGHBORHOOD = 'Sem bairro';

/** Comparison key of a place name: spacing, case and accents do not matter. */
export function placeKey(name: string): string {
  return name.normalize('NFD').replace(/\p{M}/gu, '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
}

/** Percent of `value` in `total` with one decimal; null when there is no total. */
export function shareOf(value: string, total: string): string | null {
  const whole = new Decimal(total);
  return whole.gt(0) ? new Decimal(value).times(100).dividedBy(whole).toFixed(1, Decimal.ROUND_HALF_UP) : null;
}

/** Heat class by the ratio to the largest area of the level: 0 = no sale, 1 (least) to 5 (most). */
export function heatClass(value: string, max: string): 0 | 1 | 2 | 3 | 4 | 5 {
  const amount = new Decimal(value);
  const top = new Decimal(max);
  if (!amount.gt(0) || !top.gt(0)) return 0;
  const ratio = amount.dividedBy(top);
  if (ratio.gt('0.6')) return 5;
  if (ratio.gt('0.3')) return 4;
  if (ratio.gt('0.12')) return 3;
  return ratio.gt('0.04') ? 2 : 1;
}

export interface RegionCustomer {
  readonly customerCode: number;
  readonly name: string;
  readonly state: string | null;
  readonly city: string | null;
  readonly neighborhood: string | null;
  /** Portfolio seller. */
  readonly sellerCode: number | null;
  /** Invoiced in the month; null when the customer did not buy. */
  readonly amount: string | null;
  /** Invoices of the month. */
  readonly documents: number;
}

export interface RegionInput {
  /** The customers of the filter: every buyer of the month, and the others (they only name places without sale). */
  readonly customers: readonly RegionCustomer[];
  /** ERP city register. */
  readonly cities: readonly { readonly name: string; readonly uf: string; readonly ibge: string | null }[];
  readonly products: readonly { readonly customerCode: number; readonly productCode: number; readonly amount: string }[];
  readonly uf?: string;
  readonly city?: string;
  readonly neighborhood?: string;
}

export interface RegionArea {
  key: string;
  name: string;
  ibge: string | null;
  value: string;
  share: string | null;
}

export interface RegionView {
  level: 'country' | 'state' | 'city' | 'neighborhood';
  uf: string | null;
  city: string | null;
  neighborhood: string | null;
  value: string;
  share: string | null;
  macroRegions: { name: string; value: string; share: string | null }[];
  areas: RegionArea[];
  customers: { customerCode: number; name: string; orders: number; value: string }[];
  /** Portfolio sellers of the buyers, largest first (state and below). */
  sellers: number[];
  products: { productCode: number; value: string; share: string | null }[];
}

const ZERO = new Decimal(0);
const money = (value: Decimal): string => value.toFixed(2);

const total = (rows: readonly RegionCustomer[]): Decimal => rows.reduce((sum, row) => (row.amount === null ? sum : sum.plus(row.amount)), ZERO);

const stateOf = (row: Pick<RegionCustomer, 'state'>): string => (row.state === null ? '' : (regionState(row.state)?.uf ?? ''));
const cityName = (row: Pick<RegionCustomer, 'city'>): string => row.city?.trim() || NO_CITY;
const neighborhoodName = (row: Pick<RegionCustomer, 'neighborhood'>): string => row.neighborhood?.trim() || NO_NEIGHBORHOOD;

/** Whether the customer's address is in the area, by the same normalisation the levels below group with. */
export function inRegion(
  row: Pick<RegionCustomer, 'state' | 'city' | 'neighborhood'>,
  area: { readonly uf: string; readonly city?: string; readonly neighborhood?: string },
): boolean {
  return (
    stateOf(row) === area.uf &&
    (area.city === undefined || placeKey(cityName(row)) === placeKey(area.city)) &&
    (area.neighborhood === undefined || placeKey(neighborhoodName(row)) === placeKey(area.neighborhood))
  );
}

function addTo<K>(map: Map<K, Decimal>, key: K, amount: string): void {
  map.set(key, (map.get(key) ?? ZERO).plus(amount));
}

const accents = (name: string): number => name.normalize('NFD').match(/\p{M}/gu)?.length ?? 0;

/** The spelling to show for a group of variants: the most accented one, then the most frequent. */
function spelling(variants: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const variant of variants) {
    const name = variant === NO_CITY || variant === NO_NEIGHBORHOOD ? variant : displayName(variant);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const [best] = [...counts].sort(([a, m], [b, n]) => accents(b) - accents(a) || n - m || a.localeCompare(b, 'pt-BR'));
  return best?.[0] ?? '';
}

function groupBy(rows: readonly RegionCustomer[], nameOf: (row: RegionCustomer) => string): Map<string, RegionCustomer[]> {
  const groups = new Map<string, RegionCustomer[]>();
  for (const row of rows) {
    const key = placeKey(nameOf(row));
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const largestFirst = (a: { value: string; name: string }, b: { value: string; name: string }): number =>
  new Decimal(b.value).comparedTo(a.value) || a.name.localeCompare(b.name, 'pt-BR');

const area = (key: string, name: string, ibge: string | null, value: Decimal, whole: string): RegionArea => ({
  key,
  name,
  ibge,
  value: money(value),
  share: shareOf(money(value), whole),
});

/** City register of one state by comparison key; a code is taken from whichever spelling has one. */
function citiesOf(input: RegionInput, uf: string): Map<string, { name: string; ibge: string | null }> {
  const cities = new Map<string, { name: string; ibge: string | null }>();
  for (const city of input.cities) {
    if (city.uf !== uf) continue;
    const key = placeKey(city.name);
    cities.set(key, { name: cities.get(key)?.name ?? displayName(city.name), ibge: cities.get(key)?.ibge ?? city.ibge });
  }
  return cities;
}

function countryAreas(rows: readonly RegionCustomer[], whole: string): RegionArea[] {
  const sums = new Map<string, Decimal>();
  for (const row of rows) if (row.amount !== null) addTo(sums, stateOf(row), row.amount);
  const areas = REGION_STATES.map((state) => area(state.uf, state.name, null, sums.get(state.uf) ?? ZERO, whole));
  const unknown = sums.get('');
  if (unknown?.gt(0)) areas.push(area('', NO_STATE, null, unknown, whole));
  return areas.sort(largestFirst);
}

function macroRegions(areas: readonly RegionArea[], whole: string): RegionView['macroRegions'] {
  const sums = new Map<string, Decimal>();
  for (const item of areas) addTo(sums, regionState(item.key)?.macro ?? NO_STATE, item.value);
  return [...sums]
    .map(([name, value]) => ({ name, value: money(value), share: shareOf(money(value), whole) }))
    .sort(largestFirst);
}

function topProducts(input: RegionInput, rows: readonly RegionCustomer[], whole: string): RegionView['products'] {
  const inArea = new Set(rows.map((row) => row.customerCode));
  const sums = new Map<number, Decimal>();
  for (const line of input.products) if (inArea.has(line.customerCode)) addTo(sums, line.productCode, line.amount);
  return [...sums]
    .filter(([, value]) => value.gt(0))
    .sort(([a, x], [b, y]) => y.comparedTo(x) || a - b)
    .slice(0, 5)
    .map(([productCode, value]) => ({ productCode, value: money(value), share: shareOf(money(value), whole) }));
}

function sellersOf(rows: readonly RegionCustomer[]): number[] {
  const sums = new Map<number, Decimal>();
  for (const row of rows) if (row.amount !== null && row.sellerCode !== null && row.sellerCode > 0) addTo(sums, row.sellerCode, row.amount);
  return [...sums].sort(([a, x], [b, y]) => y.comparedTo(x) || a - b).map(([code]) => code);
}

export function panelRegions(input: RegionInput): RegionView {
  let rows = input.customers;
  const country = money(total(rows));
  const view: RegionView = {
    level: 'country',
    uf: null,
    city: null,
    neighborhood: null,
    value: country,
    share: null,
    macroRegions: [],
    areas: [],
    customers: [],
    sellers: [],
    products: [],
  };

  if (input.uf === undefined) {
    view.areas = countryAreas(rows, country);
    view.macroRegions = macroRegions(view.areas, country);
    view.products = topProducts(input, rows, country);
    return view;
  }

  const uf = input.uf;
  rows = rows.filter((row) => stateOf(row) === uf);
  view.level = 'state';
  view.uf = uf;
  view.value = money(total(rows));
  view.share = shareOf(view.value, country);
  const register = citiesOf(input, uf);
  const byCity = groupBy(rows, cityName);

  if (input.city === undefined) {
    const keys = new Set([...register.keys(), ...byCity.keys()]);
    view.areas = [...keys]
      .map((key) => {
        const group = byCity.get(key) ?? [];
        const name = register.get(key)?.name ?? spelling(group.map(cityName));
        return area(name, name, register.get(key)?.ibge ?? null, total(group), view.value);
      })
      .sort(largestFirst);
  } else {
    const key = placeKey(input.city);
    const parent = view.value;
    rows = byCity.get(key) ?? [];
    view.level = 'city';
    view.city = register.get(key)?.name ?? (spelling(rows.map(cityName)) || input.city);
    view.value = money(total(rows));
    view.share = shareOf(view.value, parent);
    const byNeighborhood = groupBy(rows, neighborhoodName);

    if (input.neighborhood === undefined) {
      view.areas = [...byNeighborhood.values()]
        .map((group) => {
          const name = spelling(group.map(neighborhoodName));
          return area(name, name, null, total(group), view.value);
        })
        .sort(largestFirst);
    } else {
      const cityValue = view.value;
      rows = byNeighborhood.get(placeKey(input.neighborhood)) ?? [];
      view.level = 'neighborhood';
      view.neighborhood = spelling(rows.map(neighborhoodName)) || input.neighborhood;
      view.value = money(total(rows));
      view.share = shareOf(view.value, cityValue);
      view.customers = rows
        .flatMap((row) =>
          row.amount === null ? [] : [{ customerCode: row.customerCode, name: displayName(row.name), orders: row.documents, value: money(new Decimal(row.amount)) }],
        )
        .sort(largestFirst);
    }
  }

  view.sellers = sellersOf(rows);
  view.products = topProducts(input, rows, view.value);
  return view;
}
