import { managementCalendar, shiftMonth } from '@salesforce/domain';
import {
  MANAGEMENT_PRODUCT_WINDOW_MONTHS,
  MANAGEMENT_WINDOW_MONTHS,
  managementWindowStart,
  type ManagementCommissionBilling,
  type ManagementCommissionLine,
  type ManagementCommissionRule,
  type ManagementCustomerProductMonth,
  type ManagementItemSale,
  type ManagementProductName,
  type ManagementPurchaseConfig,
  type ManagementPurchaseMonth,
  type ManagementDocument,
  type ManagementProductBucket,
  type ManagementSellerProfile,
  type ManagementWindowConfig,
} from '../management.js';

/** Synthetic management aggregates and documents: deterministic for a reference day, invented values, no real data. */

interface DemoCode {
  readonly code: number;
}

function monthsOf(config: ManagementWindowConfig, defaultMonths: number, nowIso: string): { months: string[]; today: string } {
  const today = config.asOf ?? nowIso.slice(0, 10);
  const months: string[] = [];
  for (let month = managementWindowStart(config, defaultMonths, nowIso).slice(0, 7); month <= today.slice(0, 7); month = shiftMonth(month, 1)) months.push(month);
  return { months, today };
}

const amount = (sellerCode: number, month: string, base: number): string => `${base + ((sellerCode * 37 + Number(month.slice(5)) * 113) % 900)}.50`;
const bySellerCode = (sellers: readonly DemoCode[]): number[] => sellers.map((s) => s.code).sort((a, b) => a - b);

/** A day of the month inside the given week (a week may start in the previous month). */
const dayIn = (month: string, weekStart: string): string => (weekStart.startsWith(month) ? weekStart : `${month}-01`);

const customerAt = (customers: readonly DemoCode[], index: number): number => {
  const codes = bySellerCode(customers).filter((code) => code > 0);
  return codes[index % Math.max(codes.length, 1)] ?? 0;
};

/** Two invoices per seller and month: one from an earlier month's order, one not. */
export function demoManagementInvoiced(sellers: readonly DemoCode[], customers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementDocument[] {
  const { months, today } = monthsOf(config, MANAGEMENT_WINDOW_MONTHS, nowIso);
  return bySellerCode(sellers)
    .flatMap((sellerCode) => months.map((month) => ({ sellerCode, month })))
    .flatMap(({ sellerCode, month }, index) => {
      const { weekStart } = managementCalendar(month, today);
      // Both amounts share the same variable part, so the pair adds up to a total of 20,000 plus it.
      return [amount(sellerCode, month, 1_000), '19000'].map((value, part) => ({
        documentId: 1_000_000 + index * 2 + part,
        number: 5_000 + index * 2 + part,
        sellerCode,
        customerCode: customerAt(customers, index + part),
        date: dayIn(month, weekStart),
        month,
        weekStart,
        amount: value,
        orderId: part === 0 ? 2_000_000 + index : null,
        orderDate: part === 0 ? `${month}-01` : null,
        fromEarlier: part === 0,
        billedMonth: null,
      }));
    });
}

/** One open order per seller in the current month. */
export function demoManagementOrders(sellers: readonly DemoCode[], customers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementDocument[] {
  const { months, today } = monthsOf(config, MANAGEMENT_WINDOW_MONTHS, nowIso);
  const month = months.at(-1) as string;
  const { weekStart } = managementCalendar(month, today);
  return bySellerCode(sellers).map((sellerCode, index) => ({
    documentId: 3_000_000 + index,
    number: 8_000 + index,
    sellerCode,
    customerCode: customerAt(customers, index),
    date: dayIn(month, weekStart),
    month,
    weekStart,
    amount: amount(sellerCode, month, 3_000),
    orderId: 3_000_000 + index,
    fromEarlier: false,
    billedMonth: null,
  }));
}

export function demoManagementProducts(sellers: readonly DemoCode[], products: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementProductBucket[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  const codes = bySellerCode(products).slice(0, 6);
  return bySellerCode(sellers).flatMap((sellerCode) =>
    months.flatMap((month) => codes.map((productCode) => ({ sellerCode, month, productCode, value: amount(sellerCode + productCode, month, 100) }))),
  );
}

/** Months back (0 = current) in which a demo customer bought: active, lapsed, new and occasional profiles by code. */
function boughtIn(customerCode: number, monthsBack: number): boolean {
  switch (customerCode % 5) {
    case 0:
      return monthsBack >= 8;
    case 1:
      return monthsBack <= 2;
    case 2:
      return monthsBack % 3 === 0;
    case 3:
      return monthsBack >= 1 && monthsBack % 2 === 1;
    default:
      return true;
  }
}

export function demoManagementPurchases(customers: readonly DemoCode[], config: ManagementPurchaseConfig, nowIso: string): ManagementPurchaseMonth[] {
  const { months } = monthsOf(config, MANAGEMENT_WINDOW_MONTHS, nowIso);
  return bySellerCode(customers)
    .filter((code) => code > 0)
    .flatMap((customerCode) =>
      months
        .filter((_, index) => boughtIn(customerCode, months.length - 1 - index))
        .map((month) => ({ customerCode, month, amount: amount(customerCode, month, 500), documents: 1 + (customerCode % 3) })),
    );
}

export function demoManagementCustomerProducts(
  customers: readonly DemoCode[],
  products: readonly DemoCode[],
  config: ManagementWindowConfig,
  nowIso: string,
): ManagementCustomerProductMonth[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  const codes = bySellerCode(products).slice(0, 6);
  const buyers = bySellerCode(customers).filter((code) => code > 0);
  return months.flatMap((month, index) =>
    buyers
      .filter((customerCode) => boughtIn(customerCode, months.length - 1 - index))
      .flatMap((customerCode) =>
        codes
          .filter((_, position) => position % 3 === customerCode % 3)
          .map((productCode) => ({ month, customerCode, productCode, amount: amount(customerCode + productCode, month, 100) })),
      ),
  );
}

/** Invented rates, only to exercise the screens: not any installation's commission rule. */
const DEMO_COMMISSION_RATES = [
  { ratePercent: '1', promo: false, discount: 12, base: 4_000 },
  { ratePercent: '1.5', promo: true, discount: 0, base: 2_000 },
  { ratePercent: '2', promo: false, discount: 3, base: 9_000 },
] as const;

/** Invented rules that reproduce the demo commission lines; the invoicing rule covers only the first demo seller. */
export function demoCommissionRules(sellers: readonly DemoCode[]): ManagementCommissionRule[] {
  const band = (id: number, rate: string, ceiling: string, basis: 'discount' | 'value') => ({ id, rate, rateType: 'percent' as const, basis, ceiling });
  return [
    {
      code: 1,
      name: 'Regra de demonstração',
      kind: 'item',
      groups: [],
      sellers: [],
      bands: [band(1, '1.5', '0', 'discount'), band(2, '2', '5', 'discount'), band(3, '1', '15', 'discount')],
    },
    {
      code: 2,
      name: 'Faturamento de demonstração',
      kind: 'billing',
      groups: [],
      sellers: bySellerCode(sellers).slice(0, 1),
      bands: [band(1, '0.5', '1000000', 'value')],
    },
  ];
}

const variation = (sellerCode: number, month: string): number => (sellerCode * 37 + Number(month.slice(5)) * 113) % 900;
const percentOf = (value: number, percent: number): string => (Math.round(value * percent + 1e-6) / 100).toFixed(2);

/** One note with one line per seller, month and rate. */
export function demoManagementCommission(sellers: readonly DemoCode[], customers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementCommissionLine[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  return months
    .flatMap((month) => bySellerCode(sellers).flatMap((sellerCode) => DEMO_COMMISSION_RATES.map((rate) => ({ month, sellerCode, ...rate }))))
    .map(({ month, sellerCode, ratePercent, promo, discount, base }, index) => {
      const value = base + variation(sellerCode, month);
      return {
        documentId: 4_000_000 + index,
        number: 20_000 + index,
        sellerCode,
        customerCode: customerAt(customers, index),
        date: `${month}-01`,
        month,
        promo,
        productGroup: 0,
        discountPercent: `${discount}`,
        ratePercent,
        items: 1,
        base: `${value}`,
        discountWeight: `${value * discount}`,
        commission: percentOf(value, Number(ratePercent)),
      };
    });
}

/** The demo open orders (one per seller) as commission lines. */
export function demoManagementOpenCommission(sellers: readonly DemoCode[], customers: readonly DemoCode[], nowIso: string): ManagementCommissionLine[] {
  return demoManagementOrders(sellers, customers, {}, nowIso).map((order) => ({
    documentId: order.documentId,
    number: order.number,
    sellerCode: order.sellerCode,
    customerCode: order.customerCode,
    date: order.date,
    month: order.month,
    promo: false,
    productGroup: 0,
    discountPercent: '3',
    ratePercent: '2',
    items: 1,
    base: order.amount,
    discountWeight: `${Number(order.amount) * 3}`,
    commission: percentOf(Number(order.amount), 2),
  }));
}

export function demoManagementCommissionBilling(sellers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementCommissionBilling[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  return bySellerCode(sellers)
    .slice(0, 1)
    .flatMap((sellerCode) =>
      months.map((month) => {
        const total = DEMO_COMMISSION_RATES.reduce((sum, rate) => sum + rate.base + variation(sellerCode, month), 0);
        return { sellerCode, month, commission: percentOf(total, 0.5) };
      }),
    );
}

/** The demo customer x product values, each customer served by one demo seller. */
export function demoManagementItemSales(
  sellers: readonly DemoCode[],
  customers: readonly DemoCode[],
  products: readonly DemoCode[],
  config: ManagementWindowConfig,
  nowIso: string,
): ManagementItemSale[] {
  const codes = bySellerCode(sellers);
  const sellerOf = (customerCode: number): number => codes[customerCode % Math.max(codes.length, 1)] ?? 0;
  return demoManagementCustomerProducts(customers, products, config, nowIso)
    .map((row) => ({ ...row, sellerCode: sellerOf(row.customerCode) }))
    .sort((a, b) => a.month.localeCompare(b.month) || a.sellerCode - b.sellerCode || a.customerCode - b.customerCode || a.productCode - b.productCode);
}

/** The synthetic description of each product present in the item sales, one row per product. */
export function demoManagementProductNames(products: readonly (DemoCode & { readonly description: string })[], sales: readonly ManagementItemSale[]): ManagementProductName[] {
  const sold = new Set(sales.map((sale) => sale.productCode));
  return products
    .filter((product) => sold.has(product.code) && product.description.trim() !== '')
    .map((product) => ({ productCode: product.code, name: product.description.trim() }))
    .sort((a, b) => a.productCode - b.productCode);
}

export function demoManagementSellers(sellers: readonly (DemoCode & { readonly name: string })[]): ManagementSellerProfile[] {
  const [first] = [...sellers].sort((a, b) => a.code - b.code);
  return [...sellers]
    .sort((a, b) => a.code - b.code)
    .map((seller) => ({
      sellerCode: seller.code,
      nickname: seller.name,
      userName: null,
      supervisorCode: first === undefined || first.code === seller.code ? null : first.code,
      supervisorName: first === undefined || first.code === seller.code ? null : first.name,
      regionName: null,
      groupCode: null,
      groupName: null,
    }));
}
