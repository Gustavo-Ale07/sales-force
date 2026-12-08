import { managementCalendar, shiftMonth } from '@salesforce/domain';
import {
  MANAGEMENT_PRODUCT_WINDOW_MONTHS,
  MANAGEMENT_WINDOW_MONTHS,
  managementWindowStart,
  type ManagementCommissionBilling,
  type ManagementCommissionBucket,
  type ManagementCustomerProductMonth,
  type ManagementPurchaseConfig,
  type ManagementPurchaseMonth,
  type ManagementOrderBalance,
  type ManagementProductBucket,
  type ManagementSalesBucket,
  type ManagementSellerProfile,
  type ManagementWindowConfig,
} from '../management.js';

/** Synthetic management aggregates: deterministic for a reference day, invented values, no real data. */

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

export function demoManagementInvoiced(sellers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementSalesBucket[] {
  const { months, today } = monthsOf(config, MANAGEMENT_WINDOW_MONTHS, nowIso);
  return bySellerCode(sellers).flatMap((sellerCode) =>
    months.map((month) => ({
      sellerCode,
      month,
      weekStart: managementCalendar(month, today).weekStart,
      invoiced: amount(sellerCode, month, 20_000),
      invoicedFromEarlier: amount(sellerCode, month, 1_000),
    })),
  );
}

export function demoManagementOrders(sellers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementOrderBalance[] {
  const { months } = monthsOf(config, MANAGEMENT_WINDOW_MONTHS, nowIso);
  const last = months.at(-1) as string;
  return bySellerCode(sellers).map((sellerCode) => ({ sellerCode, orderMonth: last, billedMonth: null, amount: amount(sellerCode, last, 3_000) }));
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
  { ratePercent: '1', promo: false, discountFrom: '10', discountTo: '15', discount: 12, base: 4_000 },
  { ratePercent: '2', promo: false, discountFrom: '0', discountTo: '5', discount: 3, base: 9_000 },
  { ratePercent: '1.5', promo: true, discountFrom: '0', discountTo: '0', discount: 0, base: 2_000 },
] as const;

export function demoManagementCommission(sellers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementCommissionBucket[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  const rates = [...DEMO_COMMISSION_RATES].sort((a, b) => Number(a.ratePercent) - Number(b.ratePercent));
  return months.flatMap((month) =>
    bySellerCode(sellers).flatMap((sellerCode) =>
      rates.map(({ ratePercent, promo, discountFrom, discountTo, discount, base }) => {
        const value = base + ((sellerCode * 37 + Number(month.slice(5)) * 113) % 900);
        return {
          sellerCode,
          month,
          ratePercent,
          promo,
          discountFrom,
          discountTo,
          base: `${value}`,
          discountWeight: `${value * discount}`,
          commission: (Math.round(value * Number(ratePercent)) / 100).toFixed(2),
        };
      }),
    ),
  );
}

/** Only the first demo seller is covered by the invoicing rule. */
export function demoManagementCommissionBilling(sellers: readonly DemoCode[], config: ManagementWindowConfig, nowIso: string): ManagementCommissionBilling[] {
  const { months } = monthsOf(config, MANAGEMENT_PRODUCT_WINDOW_MONTHS, nowIso);
  return bySellerCode(sellers)
    .slice(0, 1)
    .flatMap((sellerCode) => months.map((month) => ({ sellerCode, month, commission: amount(sellerCode, month, 100) })));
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
