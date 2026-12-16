import type { SalesServerFilters } from "../data/server-filters";
import {
  countDraftsByGroup,
  getDraftItems,
  queryDrafts,
  type DraftFilter,
  type DraftSort,
  type DraftRecord,
  type DatasetIdentity,
  type DraftStatus,
  type SalesGroup,
  type SqlDatabase,
} from "@salesforce/mobile-db";
import { isIpiFreeTopRules, sumTotals } from "@salesforce/domain";
import { META_KEYS, getMeta } from "@salesforce/mobile-db";
import { previewDraft, type EditorLine } from "../data/order-draft";
import type { Page } from "../data/ports";
import { linesFromDraftItems } from "./local-orders";
import type { DocumentTopRules } from "@salesforce/domain";
import { erpNumberOfDraft, isQuotationDraft } from "./order-number";
import { applyFieldFilters, countFieldFilters, type FieldDef, type FieldFilterState } from "../ui/field-filter";
import { addCivilDays, startOfNextSaoPauloDay, startOfSaoPauloDay, todayInSaoPaulo } from "../lib/sao-paulo-time";

/** Period presets. The date is the creation date of the order on this device (days counted in São Paulo time) — never the sync timestamp. */
export type SalesPeriod = "all" | "today" | "7d" | "30d" | "custom";

/** `all` = no send-state filter (default of the list); the counters still split unsent / sent. */
export type SalesGroupFilter = SalesGroup | "all";

export interface SalesFilters {
  readonly group: SalesGroupFilter;
  readonly statuses: readonly DraftStatus[];
  /** Sankhya stage codes (last known, as the server classified them); only used in the "Enviados" group. */
  readonly stages?: readonly string[];
  readonly customer: { readonly code: number; readonly name: string } | null;
  readonly period: SalesPeriod;
  /** Inclusive `YYYY-MM-DD` bounds, only read when `period` is `custom`. */
  readonly customFrom: string | null;
  readonly customTo: string | null;
  /** Which date the period applies to; absent = creation (as on the site). */
  readonly dateField?: "createdAt" | "updatedAt";
  /** Orders with a line for these products (at most 20), matched `any` (default) or `all`. */
  readonly products?: readonly { readonly code: number; readonly name: string }[];
  readonly productMatch?: "any" | "all";
  /** Sellers of the order (owner 2026-12-03; only a manager's device holds more than one seller). Absent/empty = every seller. */
  readonly sellers?: readonly { readonly code: number; readonly name: string }[];
  /** List order (inside the same Filtro); absent = most recently updated first. */
  readonly sort?: DraftSort;
  /** Orçamento or Pedido de venda (by the operation's rules kept on the device). Absent = both. */
  readonly kind?: "quote" | "sale";
  /** Operations (TOP codes) of the order, by name in the screen; absent/empty = every operation. */
  readonly operations?: readonly number[];
  /** Sankhya order number (NUNOTA), digits, contains. */
  readonly orderNumber?: string;
  /** Invoice number (nota), digits, contains; only orders whose invoice is known on the device. */
  readonly invoiceNumber?: string;
  /** Field filters and field sort of the Filtro (value, date, customer); run on the device after the query. */
  readonly fields?: FieldFilterState;
  /** Empresa / Ordem de carga (server only, online): as chosen on the sheet. */
  readonly server?: SalesServerFilters;
  /** Server ids matching `server`, set by the screen for one read; only orders in it are listed. */
  readonly serverIds?: ReadonlySet<string>;
}

/** Fields offered by "Ordenar por campo" / "Filtrar por campo" in Vendas. */
export const SALES_FIELDS: readonly FieldDef<SalesRow>[] = [
  { key: "customer", label: "Cliente", type: "text", read: (row) => row.draft.customerName },
  { key: "amount", label: "Valor", type: "number", read: (row) => row.value.amount },
  { key: "createdAt", label: "Data", type: "date", read: (row) => row.draft.createdAt },
];

/** Whether the list needs the device-side pass (those filters are not columns of the local query). */
export function needsDeviceFilter(filters: SalesFilters): boolean {
  return filters.serverIds !== undefined || filters.kind !== undefined || (filters.operations?.length ?? 0) > 0 || (filters.orderNumber ?? "").trim() !== "" || (filters.invoiceNumber ?? "").trim() !== "" || (filters.fields !== undefined && countFieldFilters(filters.fields) > 0);
}

export function countSalesDeviceFilters(filters: SalesFilters): number {
  return (filters.kind !== undefined ? 1 : 0) + ((filters.operations?.length ?? 0) > 0 ? 1 : 0) + ((filters.orderNumber ?? "").trim() !== "" ? 1 : 0) + ((filters.invoiceNumber ?? "").trim() !== "" ? 1 : 0) + (filters.fields === undefined ? 0 : countFieldFilters(filters.fields));
}

/** The operation rules the device downloaded (offline); none stored = no rule. */
export async function cachedTops(db: SqlDatabase): Promise<DocumentTopRules | null> {
  try {
    const cached = await getMeta(db, META_KEYS.entryConfiguration);
    if (cached === null || cached === "null") return null;
    const parsed = JSON.parse(cached) as { sales?: { orderTops?: DocumentTopRules | null } };
    return parsed.sales?.orderTops ?? null;
  } catch {
    return null;
  }
}

/** The operations (code and name) of the downloaded configuration; empty when none is stored. */
export async function cachedTopOptions(db: SqlDatabase): Promise<{ code: number; name: string }[]> {
  try {
    const cached = await getMeta(db, META_KEYS.entryConfiguration);
    if (cached === null || cached === "null") return [];
    const parsed = JSON.parse(cached) as { sales?: { orderTops?: { options?: { code: number; name: string }[] } | null } };
    return (parsed.sales?.orderTops?.options ?? []).map((option) => ({ code: option.code, name: option.name }));
  } catch {
    return [];
  }
}

export function passesDeviceFilters(row: SalesRow, filters: SalesFilters, tops: DocumentTopRules | null): boolean {
  if (filters.serverIds !== undefined && (row.draft.remoteId === null || !filters.serverIds.has(row.draft.remoteId))) return false;
  if (filters.kind !== undefined && (isQuotationDraft(row.draft, tops) ? "quote" : "sale") !== filters.kind) return false;
  if ((filters.operations?.length ?? 0) > 0 && (row.draft.topCode === null || row.draft.topCode === undefined || !filters.operations?.includes(row.draft.topCode))) return false;
  const order = (filters.orderNumber ?? "").trim();
  if (order !== "" && !String(erpNumberOfDraft(row.draft) ?? "").includes(order)) return false;
  const invoice = (filters.invoiceNumber ?? "").trim();
  if (invoice !== "" && !String(row.draft.erpStage?.invoiceNumber ?? "").includes(invoice)) return false;
  return true;
}

export const EMPTY_SALES_FILTERS: Omit<SalesFilters, "group"> = { statuses: [], stages: [], customer: null, period: "all", customFrom: null, customTo: null };

/** What the Vendas screen opens with (and what "Limpar" returns to): today's orders. Flows that open a list for a customer keep `EMPTY_SALES_FILTERS` (whole period). */
export const DEFAULT_SALES_FILTERS: Omit<SalesFilters, "group"> = { ...EMPTY_SALES_FILTERS, period: "today" };

/** `YYYY-MM-DD` → local midnight; `null` when it is not a real calendar date. (Validation only: period bounds use São Paulo days.) */
export function parseLocalDate(text: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

/** Inclusive-start / exclusive-end ISO bounds of a period, in São Paulo days (UTC−3), never the device zone. */
export function periodRange(filters: Pick<SalesFilters, "period" | "customFrom" | "customTo">, now: Date): { from?: string; before?: string } {
  const today = todayInSaoPaulo(() => now);
  const span = (firstDay: string | null, lastDay: string | null): { from?: string; before?: string } => {
    const from = firstDay === null ? null : startOfSaoPauloDay(firstDay);
    const before = lastDay === null ? null : startOfNextSaoPauloDay(lastDay);
    return { ...(from === null ? {} : { from: from.toISOString() }), ...(before === null ? {} : { before: before.toISOString() }) };
  };
  switch (filters.period) {
    case "all":
      return {};
    case "today":
      return span(today, today);
    case "7d":
      return span(addCivilDays(today, -6), today);
    case "30d":
      return span(addCivilDays(today, -29), today);
    case "custom":
      // No date chosen at all = "Hoje" (same as the site); with only one chosen, the missing side stays unbounded.
      if (filters.customFrom === null && filters.customTo === null) return span(today, today);
      return span(filters.customFrom, filters.customTo);
  }
}

/** The order value shown on a row: a synced order shows the server estimate; everything else is estimated locally by the domain. */
export interface SalesValue {
  readonly amount: string | null;
  /** True when at least one line has no price, so the amount does not cover the whole order. */
  readonly partial: boolean;
}

export interface SalesRow {
  readonly draft: DraftRecord;
  readonly value: SalesValue;
}

export interface SalesSummary {
  readonly count: number;
  /** Sum of the orders that have a value; `null` when none has. */
  readonly amount: string | null;
  /** Some order in the filter has no value or only a partial one, so the sum is a lower bound. */
  readonly partial: boolean;
  readonly lastUpdatedAt: string | null;
  readonly counts: Record<SalesGroup, number>;
}

/** Pure: the value of an order from its stored lines. A synced order shows the estimate the Force backend returned. */
/** `ipiFree`: the order's TOP has TEMIPI/SOMARIPI = N in the rules downloaded from Sankhya, so the estimate carries IPI zero (works offline). */
export function saleValue(draft: Pick<DraftRecord, "status" | "estimatedTotal">, lines: readonly EditorLine[], ipiFree = false): SalesValue {
  // D-D: the list, the detail and the PDF show the same number, net total plus estimated IPI (display only).
  if (draft.status === "synced" && draft.estimatedTotal !== null) {
    return { amount: lines.length === 0 ? draft.estimatedTotal : previewDraft(lines, { ipiFree }).ipi.grandTotalEstimated, partial: false };
  }
  if (lines.length === 0) return { amount: null, partial: true };
  const preview = previewDraft(lines, { ipiFree });
  return { amount: preview.totals.unpricedLineCount === lines.length ? null : preview.ipi.grandTotalEstimated, partial: preview.totals.isPartial };
}

/** The TOP rules the device downloaded with the order-entry configuration (offline); none stored = no rule, the current estimate stays. */
export async function cachedIpiFree(db: SqlDatabase, topCode: number | null): Promise<boolean> {
  if (topCode === null) return false;
  try {
    const cached = await getMeta(db, META_KEYS.entryConfiguration);
    if (cached === null || cached === "null") return false;
    const parsed = JSON.parse(cached) as { sales?: { orderTops?: { rules?: Parameters<typeof isIpiFreeTopRules>[0] } } };
    return isIpiFreeTopRules(parsed.sales?.orderTops?.rules, topCode);
  } catch {
    return false;
  }
}

async function valueOf(db: SqlDatabase, draft: DraftRecord): Promise<SalesValue> {
  return saleValue(draft, linesFromDraftItems(await getDraftItems(db, draft.localId)), await cachedIpiFree(db, draft.topCode));
}

export function filterOf(ownerAccountId: string, filters: SalesFilters, text: string, now: Date, dataset: DatasetIdentity | null): DraftFilter {
  const { from, before } = periodRange(filters, now);
  return {
    ownerAccountId,
    dataset,
    ...(filters.group === "all" ? {} : { group: filters.group }),
    ...(filters.statuses.length > 0 ? { statuses: filters.statuses } : {}),
    ...(filters.group !== "unsent" && filters.stages !== undefined && filters.stages.length > 0 ? { erpStages: filters.stages } : {}),
    ...((filters.sellers?.length ?? 0) > 0 ? { sellerCodes: (filters.sellers ?? []).slice(0, 50).map((seller) => seller.code) } : {}),
    ...(filters.customer === null ? {} : { customerCode: filters.customer.code }),
    ...(from === undefined ? {} : { createdFrom: from }),
    ...(before === undefined ? {} : { createdBefore: before }),
    ...(filters.dateField === undefined || (from === undefined && before === undefined) ? {} : { dateField: filters.dateField }),
    ...((filters.products?.length ?? 0) > 0 ? { productCodes: (filters.products ?? []).slice(0, 20).map((product) => product.code), productMatch: filters.productMatch ?? "any" } : {}),
    ...(text.trim() === "" ? {} : { text }),
  };
}

export async function listSales(
  db: SqlDatabase,
  ownerAccountId: string,
  filters: SalesFilters,
  request: { search: string; page: number; pageSize: number },
  now: Date,
  dataset: DatasetIdentity | null,
): Promise<Page<SalesRow>> {
  const offset = (request.page - 1) * request.pageSize;
  if (needsDeviceFilter(filters)) {
    // Not columns of the local query: read the matching orders in chunks, filter on the device, then page.
    const base = filterOf(ownerAccountId, filters, request.search, now, dataset);
    const tops = await cachedTops(db);
    const kept: SalesRow[] = [];
    for (let at = 0, count = 1; at < count; at += 100) {
      const chunk = await queryDrafts(db, base, { limit: 100, offset: at }, filters.sort);
      count = chunk.total;
      for (const draft of chunk.rows) {
        const row: SalesRow = { draft, value: await valueOf(db, draft) };
        if (passesDeviceFilters(row, filters, tops)) kept.push(row);
      }
    }
    const shaped = filters.fields === undefined ? kept : applyFieldFilters(kept, SALES_FIELDS, filters.fields);
    return { items: shaped.slice(offset, offset + request.pageSize), page: request.page, pageSize: request.pageSize, total: shaped.length };
  }
  const { rows, total } = await queryDrafts(db, filterOf(ownerAccountId, filters, request.search, now, dataset), { limit: request.pageSize, offset }, filters.sort);
  const items: SalesRow[] = [];
  for (const draft of rows) items.push({ draft, value: await valueOf(db, draft) });
  return { items, page: request.page, pageSize: request.pageSize, total };
}

export async function summarizeSales(
  db: SqlDatabase,
  ownerAccountId: string,
  filters: SalesFilters,
  search: string,
  now: Date,
  dataset: DatasetIdentity | null,
): Promise<SalesSummary> {
  const filter = filterOf(ownerAccountId, filters, search, now, dataset);
  const { group: _group, ...withoutGroup } = filter;
  const counts = await countDraftsByGroup(db, withoutGroup);
  const amounts: string[] = [];
  let partial = false;
  let lastUpdatedAt: string | null = null;
  let count = 0;
  // The filter's own rows are read in page-sized chunks so a long history never loads at once.
  for (let offset = 0; offset === 0 || offset < count; offset += 100) {
    const { rows, total } = await queryDrafts(db, filter, { limit: 100, offset });
    count = total;
    for (const draft of rows) {
      const value = await valueOf(db, draft);
      if (value.amount === null || value.partial) partial = true;
      if (value.amount !== null) amounts.push(value.amount);
      if (lastUpdatedAt === null || draft.updatedAt > lastUpdatedAt) lastUpdatedAt = draft.updatedAt;
    }
  }
  return { count, amount: amounts.length === 0 ? null : sumTotals(amounts), partial, lastUpdatedAt, counts };
}

/** `DD/MM/AAAA` (what the seller types) to `YYYY-MM-DD`; `null` when it is not a real calendar date. */
export function brDateToIso(text: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (match === null) return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  return parseLocalDate(iso) === null ? null : iso;
}

export function isoToBrDate(iso: string | null): string {
  const match = iso === null ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match === null ? "" : `${match[3]}/${match[2]}/${match[1]}`;
}
