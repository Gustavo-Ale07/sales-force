import { managementCalendar, shiftMonth } from '@salesforce/domain';
import {
  MANAGEMENT_PRODUCT_WINDOW_MONTHS,
  MANAGEMENT_WINDOW_MONTHS,
  managementWindowStart,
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
