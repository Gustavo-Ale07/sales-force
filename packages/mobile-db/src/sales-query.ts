import type { SqlExecutor, SqlRow, SqlValue } from "./connection";
import { operationalDraftSql, type DatasetIdentity } from "./dataset-identity";
import { DRAFT_COLUMNS, toDraft, type DraftRecord, type DraftStatus } from "./local-orders";
import { escapeLike } from "./offline-env";

/**
 * Queries behind the sales list (Central de Vendas). Everything is filtered, counted and paged in SQL.
 *
 * "Não enviados" = anything the Force backend has not fully accepted yet, including a synced order whose later edit is
 * still queued (its status goes back to `pending_sync`). "Enviados" = accepted by the Force backend — NOT delivered to
 * the ERP (ERP submission is disabled).
 */
export type SalesGroup = "unsent" | "sent";
export const UNSENT_STATUSES: readonly DraftStatus[] = ["local_only", "pending_sync", "syncing", "sync_error", "conflict", "needs_review"];
export const SENT_STATUSES: readonly DraftStatus[] = ["synced"];
/** The one definition of "sent to Sankhya" (list group and counters). */
/**
 * Same split as the server (`ORDER_GROUP_STATUSES`, owner 2026-11-25): once the server told its status (`send_code`), only `sent` is "Enviados"; rejected,
 * unknown, queued and the approval states are "Não enviados". Without a code (older rows) the previous rule holds: handed over, or a known Sankhya stage.
 */
const SENT_SQL =
  "(d.status = 'synced' AND CASE WHEN d.send_state = 'submitted' AND d.send_code IS NOT NULL THEN d.send_code = 'sent' ELSE (COALESCE(d.send_state, '') = 'submitted' OR d.erp_stage IS NOT NULL) END)";

/** Filter value for every order waiting for a release in Sankhya (stages `in_review` and `financial_check`). */
export const AWAITING_RELEASE = "awaiting_release";
const AWAITING_RELEASE_STAGES = ["in_review", "financial_check"] as const;

export interface DraftFilter {
  readonly ownerAccountId: string;
  /**
   * When present (the app always passes it), only drafts that are normal work for this confirmed dataset are listed;
   * `null` (no confirmed dataset) lists none. Omitted = raw query (tests, diagnostics).
   */
  readonly dataset?: DatasetIdentity | null;
  readonly group?: SalesGroup;
  readonly statuses?: readonly DraftStatus[];
  readonly customerCode?: number;
  /** Last known Sankhya stage codes (any of); only meaningful for sent orders. */
  readonly erpStages?: readonly string[];
  /** ISO timestamps on the LOCAL creation date (`created_at`): inclusive start, exclusive end. */
  readonly createdFrom?: string;
  readonly createdBefore?: string;
  /** Which date the period applies to; `createdAt` (default) or `updatedAt`. */
  readonly dateField?: "createdAt" | "updatedAt";
  /** Product codes (at most 20): orders with a line for those products; `productMatch` `any` (default) or `all`. */
  readonly productCodes?: readonly number[];
  readonly productMatch?: "any" | "all";
  /** Text of a product description (or a product code): orders with a line that contains it. Combines with `productCodes`. */
  readonly productSearch?: string;
  /** Sellers of the order (any of them); only a manager's device holds orders of more than one seller. Absent/empty = every seller. */
  readonly sellerCodes?: readonly number[];
  /** Customer name (contains), customer code or Force order number (exact), local id (prefix). */
  readonly text?: string;
}

/** Sort of the sales list (same keys as the server's `sort`, without the sign): the direction is separate. */
export type DraftSortField = "nunota" | "customer" | "createdAt" | "stage" | "updatedAt";
export interface DraftSort {
  readonly field: DraftSortField;
  readonly descending: boolean;
}
export const DEFAULT_DRAFT_SORT: DraftSort = { field: "updatedAt", descending: true };

/** Flow order of the Sankhya stages (Recebido ... Faturado); an order without a known flow stage sorts last in either direction. */
const STAGE_FLOW_SQL = "CASE d.erp_stage WHEN 'received' THEN 1 WHEN 'in_review' THEN 2 WHEN 'financial_check' THEN 3 WHEN 'in_dispatch' THEN 4 WHEN 'in_invoicing' THEN 5 WHEN 'invoiced' THEN 6 END";
const NUNOTA_SQL = "COALESCE(d.erp_number, CAST(json_extract(d.erp_stage_json, '$.nunota') AS INTEGER))";

export function orderBySql(sort: DraftSort = DEFAULT_DRAFT_SORT): string {
  const dir = sort.descending ? "DESC" : "ASC";
  const tail = "d.updated_at DESC, d.local_id";
  switch (sort.field) {
    case "nunota":
      return `(${NUNOTA_SQL} IS NULL), ${NUNOTA_SQL} ${dir}, ${tail}`;
    case "stage":
      return `(${STAGE_FLOW_SQL} IS NULL), ${STAGE_FLOW_SQL} ${dir}, ${tail}`;
    case "customer":
      return `lower(d.customer_name) ${dir}, ${tail}`;
    case "createdAt":
      return `d.created_at ${dir}, d.local_id`;
    case "updatedAt":
      return `d.updated_at ${dir}, d.local_id`;
  }
}

function marks(values: readonly unknown[]): string {
  return values.map(() => "?").join(", ");
}

function whereOf(filter: DraftFilter): { sql: string; params: SqlValue[] } {
  // A recovery record (an order still being built) is never part of the seller's sales.
  const clauses = ["d.owner_account_id = ?", "d.kind = 'saved'"];
  const params: SqlValue[] = [filter.ownerAccountId];
  if (filter.dataset !== undefined) {
    const operational = operationalDraftSql(filter.dataset);
    clauses.push(operational.sql);
    params.push(...operational.params);
  }
  if (filter.group !== undefined) {
    // "Enviados" = taken by the server for Sankhya (or with a known Sankhya stage). A plain saved order, even one the Force backend already
    // holds as a draft ("Salvo no aparelho"), is still "Não enviados": it never went to Sankhya.
    clauses.push(filter.group === "unsent" ? `NOT ${SENT_SQL}` : SENT_SQL);
  }
  const statusMarks = filter.statuses !== undefined && filter.statuses.length > 0 ? filter.statuses : [];
  // The stage only exists for sent orders; counting the other group under it would zero that tab.
  // "awaiting_release" (Aguardando liberação, owner 2026-12-03) is not a stage: it stands for the two stages a pending release line gives.
  const stageMarks =
    filter.group !== "unsent" && filter.erpStages !== undefined && filter.erpStages.length > 0
      ? filter.erpStages.flatMap((code) => (code === AWAITING_RELEASE ? [...AWAITING_RELEASE_STAGES] : [code]))
      : [];
  if (statusMarks.length > 0 && stageMarks.length > 0) {
    // Group "Todos": the marks of Situação are one field, an order matching any of them (same rule as the server, owner 2026-12-09).
    clauses.push(`(d.status IN (${marks(statusMarks)}) OR d.erp_stage IN (${marks(stageMarks)}))`);
    params.push(...statusMarks, ...stageMarks);
  } else if (statusMarks.length > 0) {
    clauses.push(`d.status IN (${marks(statusMarks)})`);
    params.push(...statusMarks);
  } else if (stageMarks.length > 0) {
    clauses.push(`d.erp_stage IN (${marks(stageMarks)})`);
    params.push(...stageMarks);
  }
  if (filter.sellerCodes !== undefined && filter.sellerCodes.length > 0) {
    clauses.push(`d.seller_code IN (${marks(filter.sellerCodes)})`);
    params.push(...filter.sellerCodes);
  }
  if (filter.customerCode !== undefined) {
    clauses.push("d.customer_code = ?");
    params.push(filter.customerCode);
  }
  const dateColumn = filter.dateField === "updatedAt" ? "d.updated_at" : "d.created_at";
  if (filter.createdFrom !== undefined) {
    clauses.push(`${dateColumn} >= ?`);
    params.push(filter.createdFrom);
  }
  if (filter.createdBefore !== undefined) {
    clauses.push(`${dateColumn} < ?`);
    params.push(filter.createdBefore);
  }
  const codes = [...new Set(filter.productCodes ?? [])].slice(0, 20);
  if (codes.length > 0) {
    if (filter.productMatch === "all") {
      for (const code of codes) {
        clauses.push("EXISTS (SELECT 1 FROM local_order_item i WHERE i.draft_local_id = d.local_id AND i.product_code = ?)");
        params.push(code);
      }
    } else {
      clauses.push(`EXISTS (SELECT 1 FROM local_order_item i WHERE i.draft_local_id = d.local_id AND i.product_code IN (${marks(codes)}))`);
      params.push(...codes);
    }
  }
  const productText = filter.productSearch?.trim() ?? "";
  if (productText !== "") {
    const like = escapeLike(productText.toLowerCase());
    const parts = ["lower(i.description) LIKE ? ESCAPE '\\'"];
    const textParams: SqlValue[] = [`%${like}%`];
    if (/^\d{1,9}$/.test(productText)) {
      parts.push("i.product_code = ?");
      textParams.push(Number(productText));
    }
    clauses.push(`EXISTS (SELECT 1 FROM local_order_item i WHERE i.draft_local_id = d.local_id AND (${parts.join(" OR ")}))`);
    params.push(...textParams);
  }
  const text = filter.text?.trim() ?? "";
  if (text !== "") {
    const like = escapeLike(text.toLowerCase());
    const parts = ["lower(d.customer_name) LIKE ? ESCAPE '\\'", "d.local_id LIKE ? ESCAPE '\\'"];
    const textParams: SqlValue[] = [`%${like}%`, `${like}%`];
    if (/^\d{1,9}$/.test(text)) {
      // The Sankhya number is the only order number the seller knows (the internal Force number is never shown).
      parts.push("d.customer_code = ?", "d.erp_number = ?");
      textParams.push(Number(text), Number(text));
    }
    clauses.push(`(${parts.join(" OR ")})`);
    params.push(...textParams);
  }
  return { sql: clauses.join(" AND "), params };
}

export interface DraftRows {
  readonly rows: DraftRecord[];
  readonly total: number;
}

/** One page of the seller's orders, newest update first. */
export async function queryDrafts(db: SqlExecutor, filter: DraftFilter, page: { limit: number; offset: number }, sort: DraftSort = DEFAULT_DRAFT_SORT): Promise<DraftRows> {
  const { sql, params } = whereOf(filter);
  const count = await db.query<SqlRow>(`SELECT count(*) AS n FROM local_order_draft d WHERE ${sql}`, params);
  const rows = await db.query<SqlRow>(
    `SELECT ${DRAFT_COLUMNS} FROM local_order_draft d WHERE ${sql} ORDER BY ${orderBySql(sort)} LIMIT ? OFFSET ?`,
    [...params, page.limit, page.offset],
  );
  return { rows: rows.map(toDraft), total: Number(count[0]?.n ?? 0) };
}

/** Counts of both groups under the same non-group filters, so the two tabs always agree with the list. */
export async function countDraftsByGroup(db: SqlExecutor, filter: Omit<DraftFilter, "group">): Promise<Record<SalesGroup, number>> {
  const counts: Record<SalesGroup, number> = { unsent: 0, sent: 0 };
  for (const group of ["unsent", "sent"] as const) {
    const { sql, params } = whereOf({ ...filter, group });
    const rows = await db.query<SqlRow>(`SELECT count(*) AS n FROM local_order_draft d WHERE ${sql}`, params);
    counts[group] = Number(rows[0]?.n ?? 0);
  }
  return counts;
}

