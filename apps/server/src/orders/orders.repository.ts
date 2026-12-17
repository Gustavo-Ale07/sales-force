import { Inject, Injectable } from '@nestjs/common';
import { account, erpCustomer, erpSeller, integrationOrderDryRun, integrationOutbox, salesOrder, salesOrderApproval, salesOrderErpStage, salesOrderItem, syncState, type AccountRole, type SalesOrderErpStageRow, type ApprovalLevel, type Database } from '@salesforce/db';
import type { CustomerScope, OrderItem, OrderStageCode } from '@salesforce/domain';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { containsText, digitsOf, eqInt, fitsPgInt, inInts, inSellerCodes, offsetOf } from '../platform/sql.js';
import { DATABASE } from '../platform/tokens.js';
import { companyNamesFromCursor } from '../configuration/company-names.js';
import { CONFIGURATION_SYNC_ENTITY } from '../sync/configuration-sync.service.js';

export type OrderRow = typeof salesOrder.$inferSelect;
export type OrderItemRow = typeof salesOrderItem.$inferSelect;
export type NewOrder = typeof salesOrder.$inferInsert;
export type ApprovalRow = typeof salesOrderApproval.$inferSelect;

/** An approval request with the display name of whoever decided it (never an e-mail or an id). */
export interface ApprovalWithDecider {
  readonly approval: ApprovalRow;
  readonly decidedByName: string | null;
}

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** The database or an open transaction: writes of one business operation share a transaction. */
export type Executor = Database | Transaction;

export interface OrderListFilter {
  readonly scope: CustomerScope;
  readonly search?: string | undefined;
  readonly status?: string | undefined;
  /** Tab group: `unsent` or `sent` (see `ORDER_GROUP_STATUSES`). */
  readonly group?: 'unsent' | 'sent' | undefined;
  readonly customerCode?: number | undefined;
  /** Inclusive calendar dates (`YYYY-MM-DD`) in {@link BUSINESS_TIME_ZONE}, applied to `dateField`. */
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly dateField?: 'createdAt' | 'updatedAt' | undefined;
  /** Orders with a line for these products: at least one (`any`, default) or every one (`all`). */
  readonly productCodes?: readonly number[] | undefined;
  readonly productMatch?: 'any' | 'all' | undefined;
  /** Orders with a line whose description contains this text (or whose product code equals it, when numeric). */
  readonly productSearch?: string | undefined;
  /** Only these orders (still inside the scope). */
  readonly ids?: readonly string[] | undefined;
  /** Only orders created by this account. */
  readonly createdByAccountId?: string | undefined;
  /** Only orders of these sellers (inside the scope: it narrows, never widens). */
  readonly sellerCodes?: readonly number[] | undefined;
  /** Stage following Sankhya, same classification as the list chip (see `stageCondition`). */
  readonly stage?: OrderStageCode | 'awaiting_release' | undefined;
  /** Several delivery statuses / several stages: an order matches any of them. Each combines with the other filters. */
  readonly statuses?: readonly string[] | undefined;
  readonly stages?: readonly (OrderStageCode | 'awaiting_release')[] | undefined;
  /** Quote TOP codes of the configuration (needed by `kind`); empty = no TOP is a quote. */
  readonly quoteTopCodes?: readonly number[] | undefined;
  readonly kind?: 'quote' | 'order' | undefined;
  readonly orderNumber?: number | undefined;
  readonly invoiceNumber?: number | undefined;
  /** Operation (TOP) and company, several at once (owner 2026-12-15). */
  readonly topCodes?: readonly number[] | undefined;
  readonly companyCodes?: readonly number[] | undefined;
  /** Column filters of the list header: inclusive ranges of the ERP order number, the load order and the estimated total; customer name contains. */
  readonly orderNumberFrom?: number | undefined;
  readonly orderNumberTo?: number | undefined;
  readonly loadOrderFrom?: number | undefined;
  readonly loadOrderTo?: number | undefined;
  readonly totalFrom?: string | undefined;
  readonly totalTo?: string | undefined;
  readonly customerName?: string | undefined;
  readonly sort: OrderListSort;
}

export type OrderListSort = 'updatedAt' | '-updatedAt' | 'draftNumber' | '-draftNumber' | 'nunota' | '-nunota' | 'customer' | '-customer' | 'createdAt' | '-createdAt' | 'stage' | '-stage';

/**
 * Position of the situation the list shows, in the order of the flow: what has not left yet (delivery statuses), then the Sankhya
 * stages Recebido, Em revisão, Conferência financeira, Na expedição, No faturamento, Faturado, then barred. The situation is the
 * stage when the order is sent and has one, the delivery status otherwise (same rule as the list chip).
 */
const STAGE_FLOW_RANK = sql`(case when ${salesOrder.status} = 'sent' and ${salesOrderErpStage.stage} is not null then (case ${salesOrderErpStage.stage}
  when 'quotation' then 20 when 'received' then 21 when 'in_review' then 22 when 'financial_check' then 23
  when 'in_dispatch' then 24 when 'in_invoicing' then 25 when 'invoiced' then 26 when 'barred' then 27 else 19 end)
  else (case ${salesOrder.status} when 'draft' then 0 when 'awaiting_approval' then 1 when 'approved' then 2 when 'approval_rejected' then 3
  when 'queued' then 4 when 'rejected' then 5 when 'unknown' then 6 else 7 end) end)`;

/** Statuses of each sales tab: what has not left yet, and what already did (owner 2026-11-25: the delivery being verified, "Conferindo envio", is still not sent). */
export const ORDER_GROUP_STATUSES = {
  unsent: ['draft', 'awaiting_approval', 'approved', 'approval_rejected', 'queued', 'rejected', 'unknown'],
  sent: ['sent'],
} as const;

/** Time zone the period filter is read in (decisions.md: business calculations in America/Sao_Paulo). */
export const BUSINESS_TIME_ZONE = 'America/Sao_Paulo';

/** Lines shown as a glance in the list. */
const ITEM_PREVIEW_SIZE = 3;

/** Current mirror state of an order's customer; `null` columns (no join row) mean the customer is gone. */
export interface OrderCustomerState {
  readonly customerName: string | null;
  readonly customerActive: boolean | null;
  readonly customerBlockedRaw: string | null;
  readonly customerSellerCode: number | null;
  /** True only for a live (not deleted) mirror row of a customer. */
  readonly customerLive: boolean | null;
}

const replacingDocumentSql = () =>
  sql`exists (select 1 from ${integrationOutbox} e where e.aggregate_type = 'sales_order' and e.operation = 'edit_order' and e.aggregate_id = ${salesOrder.id} and e.status in ('pending', 'processing', 'unknown') and e.payload -> 'edit' ->> 'oldErpNumber' = ${salesOrder.erpNumber}::text)`;

export interface OrderListRow extends OrderCustomerState {
  readonly order: OrderRow;
  readonly itemCount: number;
  /** Descriptions of the first lines (matching lines first when filtered by product). */
  readonly itemPreview: readonly string[];
  readonly unpricedCount: number;
  /** K3: class and code of the last delivery error; read only for `rejected` orders. */
  readonly deliveryErrorClass: string | null;
  readonly deliveryErrorMessage: string | null;
  /** The stored Sankhya number belongs to a document an open edit is replacing: it is never shown. */
  readonly replacingDocument?: boolean;
  /** Seller name from the ERP mirror. */
  readonly sellerName?: string | null;
  /** Last known Sankhya stage (worker mirror); `null` until the first read. */
  readonly stage?: SalesOrderErpStageRow | null;
}

export interface OrderCounts {
  readonly drafts: number;
  readonly draftsEstimatedTotal: string;
}

/** Order visibility follows the seller recorded on the order at draft time (P-21). */
/**
 * Product filter on the order lines. `any`: at least one line is one of the products. `all`: every product has a
 * line (distinct products, so a repeated line never counts twice). A code that cannot exist in an `integer`
 * column matches nothing, so it makes an `all` filter empty and is ignored by `any`.
 */
function productCondition(codes: readonly number[] | undefined, match: 'any' | 'all' | undefined): SQL | undefined {
  if (codes === undefined || codes.length === 0) return undefined;
  const wanted = [...new Set(codes)];
  const usable = wanted.filter(fitsPgInt);
  if (usable.length === 0 || (match === 'all' && usable.length !== wanted.length)) return sql`false`;
  const lineOfProducts = sql`${salesOrderItem.orderId} = ${salesOrder.id} and ${inInts(salesOrderItem.productCode, usable)}`;
  return match === 'all'
    ? sql`(select count(distinct ${salesOrderItem.productCode}) from ${salesOrderItem} where ${lineOfProducts}) = ${usable.length}`
    : sql`exists (select 1 from ${salesOrderItem} where ${lineOfProducts})`;
}

/** Orders with at least one line whose description contains the text, or whose product code is the number typed. */
function productTextCondition(term: string | undefined): SQL | undefined {
  if (term === undefined) return undefined;
  const digits = digitsOf(term);
  const code = digits === null ? null : Number(digits);
  const lineMatches = or(
    containsText(salesOrderItem.productDescription, term),
    code === null || !fitsPgInt(code) ? undefined : eqInt(salesOrderItem.productCode, code),
  );
  return sql`exists (select 1 from ${salesOrderItem} where ${salesOrderItem.orderId} = ${salesOrder.id} and ${lineMatches})`;
}

/** `ORDER BY` prefix that puts the lines of the filtered products first in the list preview. */
function matchingLinesFirst(codes: readonly number[] | undefined): SQL {
  const usable = (codes ?? []).filter(fitsPgInt);
  return usable.length === 0 ? sql`` : sql`(${inInts(salesOrderItem.productCode, usable)}) desc, `;
}

/**
 * Stage filter, the same classification as the list chip (`erpStageOf`): the stored worker stage wins; `sent_to_force` and
 * `send_error` are derived (queued / rejected, no stored stage, no ERP number); every other order (drafts, sent but never read)
 * has no stage and matches none. Needs the `sales_order_erp_stage` left join.
 */
function stageCondition(stage: OrderStageCode | 'awaiting_release' | undefined): SQL | undefined {
  if (stage === undefined) return undefined;
  // "Aguardando liberação": a pending release line is what puts an order in review or in the financial check.
  if (stage === 'awaiting_release') return sql`${salesOrderErpStage.stage} in ('in_review', 'financial_check')`;
  if (stage === 'sent_to_force' || stage === 'send_error') {
    const status = stage === 'sent_to_force' ? 'queued' : 'rejected';
    return sql`(${salesOrderErpStage.orderId} is null and ${salesOrder.erpNumber} is null and ${salesOrder.status} = ${status})`;
  }
  return sql`${salesOrderErpStage.stage} = ${stage}`;
}

/** Type filter: a quote carries a quote TOP; every other document (including a draft with no TOP yet) is a sale order. */
function kindCondition(kind: 'quote' | 'order' | undefined, quoteTopCodes: readonly number[]): SQL | undefined {
  if (kind === undefined) return undefined;
  const isQuote = quoteTopCodes.length === 0 ? sql`false` : inInts(salesOrder.topCode, [...quoteTopCodes]);
  return kind === 'quote' ? isQuote : sql`not coalesce(${isQuote}, false)`;
}

/** RT-1: an order whose Sankhya note is confirmed gone is invisible to every read (it is not "deleted" in Sales Force: the row stays for audit). */
const NOT_REMOVED = sql`${salesOrder.erpRemovedAt} is null`;

function scopeCondition(scope: CustomerScope): SQL | undefined {
  return scope.kind === 'all' ? NOT_REMOVED : and(NOT_REMOVED, inSellerCodes(salesOrder.sellerCode, scope.sellerCodes));
}

function sellerScopeOnly(scope: CustomerScope): SQL | undefined {
  return scope.kind === 'all' ? undefined : inSellerCodes(salesOrder.sellerCode, scope.sellerCodes);
}

@Injectable()
export class OrdersRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async findByClientRequestId(clientRequestId: string, executor: Executor = this.db): Promise<OrderRow | null> {
    const [row] = await executor.select().from(salesOrder).where(eq(salesOrder.clientRequestId, clientRequestId));
    return row ?? null;
  }

  async findById(id: string, executor: Executor = this.db, lock = false): Promise<OrderRow | null> {
    const query = executor.select().from(salesOrder).where(eq(salesOrder.id, id));
    const [row] = await (lock ? query.for('update') : query);
    return row ?? null;
  }

  async itemsOf(orderId: string, executor: Executor = this.db): Promise<OrderItemRow[]> {
    return executor.select().from(salesOrderItem).where(eq(salesOrderItem.orderId, orderId)).orderBy(asc(salesOrderItem.lineNo));
  }

  /** Line totals of several orders in one query (list IPI total, D-D). */
  async lineTotalsOf(orderIds: readonly string[]): Promise<Map<string, { productCode: number; estimatedLineTotal: string | null }[]>> {
    const byOrder = new Map<string, { productCode: number; estimatedLineTotal: string | null }[]>();
    if (orderIds.length === 0) return byOrder;
    const rows = await this.db
      .select({ orderId: salesOrderItem.orderId, productCode: salesOrderItem.productCode, estimatedLineTotal: salesOrderItem.estimatedLineTotal })
      .from(salesOrderItem)
      .where(inArray(salesOrderItem.orderId, [...orderIds]));
    for (const row of rows) {
      const list = byOrder.get(row.orderId) ?? [];
      list.push({ productCode: row.productCode, estimatedLineTotal: row.estimatedLineTotal });
      byOrder.set(row.orderId, list);
    }
    return byOrder;
  }

  /**
   * The customer's most recent order recorded in Sales Force ("Repetir último pedido",
   * Phase C) — never Sankhya/ERP order history, which is not mirrored here. `draftNumber` is a global
   * sequential identity, so the highest value for the customer is the most recently created order.
   * Scoped like every other order read (P-21).
   */
  async findLatestForCustomer(scope: CustomerScope, customerCode: number, executor: Executor = this.db): Promise<OrderRow | null> {
    const [row] = await executor
      .select()
      .from(salesOrder)
      .where(and(scopeCondition(scope), eqInt(salesOrder.customerCode, customerCode)))
      .orderBy(desc(salesOrder.draftNumber))
      .limit(1);
    return row ?? null;
  }

  /**
   * Orders of the customer recorded in Sales Force that were sent on (approval, delivery or the ERP): their count and the
   * negotiation type most of them used (ties go to the most recent). Drafts and rejected orders say nothing about how the
   * customer buys. Scoped like every other order read (P-21).
   */
  async orderHabitsOf(
    scope: CustomerScope,
    customerCode: number,
    executor: Executor = this.db,
  ): Promise<{ orderCount: number; negotiationTypeCode: number | null; negotiationOrderCount: number; lastFreightType: string | null }> {
    const rows = await executor
      .select({
        negotiationTypeCode: salesOrder.negotiationTypeCode,
        orders: sql<number>`count(*)::int`,
        latest: sql<number>`max(${salesOrder.draftNumber})`,
      })
      .from(salesOrder)
      .where(
        and(
          scopeCondition(scope),
          eqInt(salesOrder.customerCode, customerCode),
          inArray(salesOrder.status, ['awaiting_approval', 'approved', 'queued', 'sent']),
        ),
      )
      .groupBy(salesOrder.negotiationTypeCode);
    const orderCount = rows.reduce((sum, row) => sum + row.orders, 0);
    const known = rows
      .filter((row) => row.negotiationTypeCode !== null)
      .sort((a, b) => b.orders - a.orders || Number(b.latest) - Number(a.latest));
    const top = known[0];
    // The freight of the most recent of those orders that carries one: the customer chooses per order, so the last choice is the best guess.
    const [lastFreight] = await executor
      .select({ freightType: salesOrder.freightType })
      .from(salesOrder)
      .where(
        and(
          scopeCondition(scope),
          eqInt(salesOrder.customerCode, customerCode),
          inArray(salesOrder.status, ['awaiting_approval', 'approved', 'queued', 'sent']),
          sql`${salesOrder.freightType} is not null`,
        ),
      )
      .orderBy(desc(salesOrder.draftNumber))
      .limit(1);
    return {
      orderCount,
      negotiationTypeCode: top?.negotiationTypeCode ?? null,
      negotiationOrderCount: top?.orders ?? 0,
      lastFreightType: lastFreight?.freightType ?? null,
    };
  }

  /** Inserts the order unless the client request id already exists (`null` = a concurrent create won). */
  async insertOrder(values: NewOrder, executor: Executor): Promise<OrderRow | null> {
    const [row] = await executor
      .insert(salesOrder)
      .values(values)
      .onConflictDoNothing({ target: salesOrder.clientRequestId })
      .returning();
    return row ?? null;
  }

  async insertItems(
    orderId: string,
    items: readonly OrderItem[],
    idFor: () => string,
    executor: Executor,
  ): Promise<void> {
    if (items.length === 0) return;
    await executor.insert(salesOrderItem).values(
      items.map((item) => ({
        id: idFor(),
        orderId,
        lineNo: item.lineNo,
        productCode: item.productCode,
        productDescription: item.productDescription,
        unit: item.unit === '' ? null : item.unit,
        quantity: item.quantity,
        unitListPrice: item.unitListPrice,
        priceState: item.priceState,
        priceTableCode: item.priceTableCode,
        priceVersionId: item.priceVersionId,
        discountPercent: item.discountPercent,
        estimatedLineTotal: item.estimatedLineTotal,
      })),
    );
  }

  /** Role of an account, or `null` when it does not exist (the draft owner may be a removed account). */
  async roleOfAccount(accountId: string, executor: Executor = this.db): Promise<AccountRole | null> {
    const [row] = await executor.select({ role: account.role }).from(account).where(eq(account.id, accountId));
    return (row?.role as AccountRole | undefined) ?? null;
  }

  async insertApproval(
    values: { id: string; orderId: string; orderVersion: number; requestedLevel: ApprovalLevel; requestedByAccountId: string; requestedAt: Date },
    executor: Executor,
  ): Promise<ApprovalRow> {
    const [row] = await executor.insert(salesOrderApproval).values({ ...values, decision: 'pending' }).returning();
    if (row === undefined) throw new Error('Approval request was not inserted');
    return row;
  }

  /** The request waiting for a decision, or `null`; `lock` takes the row for update. */
  async pendingApprovalOf(orderId: string, executor: Executor = this.db, lock = false): Promise<ApprovalRow | null> {
    const query = executor
      .select()
      .from(salesOrderApproval)
      .where(and(eq(salesOrderApproval.orderId, orderId), eq(salesOrderApproval.decision, 'pending')));
    const [row] = await (lock ? query.for('update') : query);
    return row ?? null;
  }

  /** The newest request of an order (any decision) with the name of who decided it. */
  /** K3: class and stored text of the latest delivery of an order, for the stable code only. */
  async lastDeliveryErrorOf(orderId: string, executor: Executor = this.db): Promise<{ errorClass: string | null; message: string | null } | null> {
    const [row] = await executor
      .select({ errorClass: integrationOutbox.lastErrorClass, message: integrationOutbox.lastErrorMessage })
      .from(integrationOutbox)
      .where(and(eq(integrationOutbox.aggregateType, 'sales_order'), eq(integrationOutbox.operation, 'send_order'), eq(integrationOutbox.aggregateId, orderId)))
      .orderBy(desc(integrationOutbox.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * An open `edit_order` command is replacing the document that carries this order's number (quote -> order, Editar). The
   * command is written before the old note is deleted, so from this moment the old number is no longer the order's.
   */
  async isReplacingDocument(orderId: string, executor: Executor = this.db): Promise<boolean> {
    const [row] = await executor
      .select({ id: salesOrder.id })
      .from(salesOrder)
      .where(and(eq(salesOrder.id, orderId), replacingDocumentSql()))
      .limit(1);
    return row !== undefined;
  }

  /** D-Z: the newest simulated delivery of an order (when, payload hash). */
  async latestDryRunOf(orderId: string, executor: Executor = this.db): Promise<{ at: Date; payloadHash: string } | null> {
    const [row] = await executor
      .select({ at: integrationOrderDryRun.createdAt, payloadHash: integrationOrderDryRun.payloadHash })
      .from(integrationOrderDryRun)
      .where(eq(integrationOrderDryRun.orderId, orderId))
      .orderBy(desc(integrationOrderDryRun.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** D-AA: the newest order created from this quotation, if any. */
  async convertedIntoOf(
    quotationId: string,
    executor: Executor = this.db,
  ): Promise<{ id: string; draftNumber: number; erpNumber: number | null } | null> {
    const [row] = await executor
      .select({ id: salesOrder.id, draftNumber: salesOrder.draftNumber, erpNumber: salesOrder.erpNumber })
      .from(salesOrder)
      .where(eq(salesOrder.sourceOrderId, quotationId))
      .orderBy(desc(salesOrder.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Last known Sankhya stage of one order (worker mirror), or `null`. */
  async erpStageOf(orderId: string, executor: Executor = this.db): Promise<SalesOrderErpStageRow | null> {
    const [row] = await executor.select().from(salesOrderErpStage).where(eq(salesOrderErpStage.orderId, orderId));
    return row ?? null;
  }

  async latestApprovalOf(orderId: string, executor: Executor = this.db): Promise<ApprovalWithDecider | null> {
    const [row] = await executor
      .select({ approval: salesOrderApproval, decidedByName: account.displayName })
      .from(salesOrderApproval)
      .leftJoin(account, eq(account.id, salesOrderApproval.decidedByAccountId))
      .where(eq(salesOrderApproval.orderId, orderId))
      .orderBy(sql`(${salesOrderApproval.decision} = 'pending') desc`, desc(salesOrderApproval.requestedAt), desc(salesOrderApproval.id))
      .limit(1);
    return row === undefined ? null : { approval: row.approval, decidedByName: row.decidedByName };
  }

  /** Closes the pending request, if any, because the order was edited or discarded (ORD-1). True when one was closed. */
  async invalidatePendingApproval(orderId: string, at: Date, executor: Executor): Promise<boolean> {
    const rows = await executor
      .update(salesOrderApproval)
      .set({ decision: 'invalidated', decidedAt: at })
      .where(and(eq(salesOrderApproval.orderId, orderId), eq(salesOrderApproval.decision, 'pending')))
      .returning({ id: salesOrderApproval.id });
    return rows.length > 0;
  }

  /** D-Y: physical deletion. The items and the approval requests go by ON DELETE CASCADE. */
  async deleteOrder(orderId: string, executor: Executor): Promise<void> {
    await executor.delete(salesOrder).where(eq(salesOrder.id, orderId));
  }

  async deleteItems(orderId: string, executor: Executor): Promise<void> {
    await executor.delete(salesOrderItem).where(eq(salesOrderItem.orderId, orderId));
  }

  async updateOrder(
    id: string,
    values: Partial<Pick<NewOrder, 'customerCode' | 'sellerCode' | 'status' | 'negotiationTypeCode' | 'topCode' | 'carrierCode' | 'freightType' | 'discountAboveLimitAccepted' | 'notes' | 'estimatedTotal' | 'discountAuthority' | 'version' | 'configVersionId' | 'updatedAt' | 'convertedFromQuote'>>,
    executor: Executor,
  ): Promise<OrderRow> {
    const [row] = await executor.update(salesOrder).set(values).where(eq(salesOrder.id, id)).returning();
    if (row === undefined) throw new Error('Order vanished during an update inside its own transaction');
    return row;
  }

  async list(filter: OrderListFilter, page: { page: number; pageSize: number }): Promise<{ rows: OrderListRow[]; total: number }> {
    const digits = filter.search === undefined ? null : digitsOf(filter.search);
    const number = digits === null ? null : Number(digits);
    const searchCondition =
      filter.search === undefined
        ? undefined
        : or(
            containsText(erpCustomer.name, filter.search),
            containsText(erpCustomer.tradeName, filter.search),
            number === null ? undefined : eqInt(salesOrder.draftNumber, number),
            number === null ? undefined : eqInt(salesOrder.customerCode, number),
            number === null || !Number.isSafeInteger(number) ? undefined : sql`${salesOrder.erpNumber} = ${number}`,
          );
    const dateColumn = filter.dateField === 'updatedAt' ? salesOrder.updatedAt : salesOrder.createdAt;
    const zone = sql.raw(`'${BUSINESS_TIME_ZONE}'`);
    const where = and(
      scopeCondition(filter.scope),
      filter.ids === undefined ? undefined : inArray(salesOrder.id, [...filter.ids]),
      // "Mine": the orders the caller created, plus every order born in Sankhya inside the caller scope (the seller sees all their orders, owner 2026-12-03).
      filter.createdByAccountId === undefined ? undefined : or(eq(salesOrder.createdByAccountId, filter.createdByAccountId), eq(salesOrder.origin, 'erp')),
      filter.sellerCodes === undefined ? undefined : inSellerCodes(salesOrder.sellerCode, filter.sellerCodes),
      filter.status === undefined ? undefined : eq(salesOrder.status, filter.status),
      filter.group === undefined ? undefined : inArray(salesOrder.status, [...ORDER_GROUP_STATUSES[filter.group]]),
      filter.customerCode === undefined ? undefined : eqInt(salesOrder.customerCode, filter.customerCode),
      // The bounds are compared against the raw column so the date indexes stay usable.
      filter.from === undefined ? undefined : sql`${dateColumn} >= (${filter.from}::date)::timestamp at time zone ${zone}`,
      filter.to === undefined ? undefined : sql`${dateColumn} < (${filter.to}::date + 1)::timestamp at time zone ${zone}`,
      productCondition(filter.productCodes, filter.productMatch),
      productTextCondition(filter.productSearch),
      stageCondition(filter.stage),
      kindCondition(filter.kind, filter.quoteTopCodes ?? []),
      filter.orderNumber === undefined || !fitsPgInt(filter.orderNumber) ? (filter.orderNumber === undefined ? undefined : sql`false`) : sql`${salesOrder.erpNumber} = ${filter.orderNumber}`,
      filter.invoiceNumber === undefined ? undefined : sql`(${salesOrder.erpInvoiceNumber} = ${filter.invoiceNumber} or ${salesOrderErpStage.invoiceNumber} = ${filter.invoiceNumber})`,
      filter.topCodes === undefined ? undefined : inArray(salesOrder.topCode, [...filter.topCodes]),
      filter.companyCodes === undefined ? undefined : inArray(salesOrder.companyCode, [...filter.companyCodes]),
      filter.orderNumberFrom === undefined ? undefined : !fitsPgInt(filter.orderNumberFrom) ? sql`false` : sql`${salesOrder.erpNumber} >= ${filter.orderNumberFrom}`,
      filter.orderNumberTo === undefined ? undefined : sql`${salesOrder.erpNumber} <= ${Math.min(filter.orderNumberTo, Number.MAX_SAFE_INTEGER)}`,
      filter.loadOrderFrom === undefined ? undefined : !fitsPgInt(filter.loadOrderFrom) ? sql`false` : sql`${salesOrder.loadOrder} >= ${filter.loadOrderFrom}`,
      filter.loadOrderTo === undefined ? undefined : sql`${salesOrder.loadOrder} <= ${Math.min(filter.loadOrderTo, 2_147_483_647)}`,
      filter.totalFrom === undefined ? undefined : sql`${salesOrder.estimatedTotal} >= ${filter.totalFrom}::numeric`,
      filter.totalTo === undefined ? undefined : sql`${salesOrder.estimatedTotal} <= ${filter.totalTo}::numeric`,
      filter.customerName === undefined ? undefined : containsText(erpCustomer.name, filter.customerName),
      // Situation marks: unsent statuses and sent stages may be mixed (group "Todos"); any mark matches.
      filter.statuses === undefined && filter.stages === undefined
        ? undefined
        : or(
            ...(filter.statuses === undefined ? [] : [inArray(salesOrder.status, [...filter.statuses])]),
            ...(filter.stages === undefined ? [] : filter.stages.map((stage) => stageCondition(stage))),
          ),
      searchCondition,
    );
    const previewFirst = matchingLinesFirst(filter.productCodes);

    const direction = filter.sort.startsWith('-') ? desc : asc;
    // `nunota` / `-nunota`: by the Sankhya number; orders without one (never delivered) come LAST in both directions, ties by draft number.
    const order =
      filter.sort === 'updatedAt' || filter.sort === '-updatedAt'
        ? [direction(salesOrder.updatedAt), direction(salesOrder.draftNumber)]
        : filter.sort === 'createdAt' || filter.sort === '-createdAt'
          ? [direction(salesOrder.createdAt), direction(salesOrder.draftNumber)]
          : filter.sort === 'customer' || filter.sort === '-customer'
            ? [sql`${erpCustomer.name} ${sql.raw(direction === desc ? 'desc' : 'asc')} nulls last`, direction(salesOrder.draftNumber)]
            : filter.sort === 'stage' || filter.sort === '-stage'
              ? [sql`${STAGE_FLOW_RANK} ${sql.raw(direction === desc ? 'desc' : 'asc')}`, desc(salesOrder.updatedAt), direction(salesOrder.draftNumber)]
              : filter.sort === 'nunota' || filter.sort === '-nunota'
          ? [sql`${salesOrder.erpNumber} ${sql.raw(direction === desc ? 'desc' : 'asc')} nulls last`, direction(salesOrder.draftNumber)]
          : [direction(salesOrder.draftNumber)];

    const [rows, totals] = await Promise.all([
      this.db
        .select({
          order: salesOrder,
          stage: salesOrderErpStage,
          customerName: erpCustomer.name,
          customerActive: erpCustomer.active,
          customerBlockedRaw: erpCustomer.blockedRaw,
          customerSellerCode: erpCustomer.sellerCode,
          customerLive: sql<boolean | null>`(${erpCustomer.code} is not null and ${erpCustomer.deletedAt} is null and ${erpCustomer.isCustomer})`,
          sellerName: sql<string | null>`(select s.name from ${erpSeller} s where s.code = ${salesOrder.sellerCode} and s.deleted_at is null limit 1)`,
          itemCount: sql<number>`(select count(*)::int from ${salesOrderItem} where ${salesOrderItem.orderId} = ${salesOrder.id})`,
          itemPreview: sql<string[]>`array(select ${salesOrderItem.productDescription} from ${salesOrderItem} where ${salesOrderItem.orderId} = ${salesOrder.id} order by ${previewFirst}${salesOrderItem.lineNo} limit ${sql.raw(String(ITEM_PREVIEW_SIZE))})`,
          unpricedCount: sql<number>`(select count(*)::int from ${salesOrderItem} where ${salesOrderItem.orderId} = ${salesOrder.id} and ${salesOrderItem.priceState} = 'none')`,
          replacingDocument: sql<boolean>`${replacingDocumentSql()}`,
          deliveryErrorClass: sql<string | null>`(select o.last_error_class from ${integrationOutbox} o where ${salesOrder.status} = 'rejected' and o.aggregate_type = 'sales_order' and o.operation = 'send_order' and o.aggregate_id = ${salesOrder.id} order by o.created_at desc limit 1)`,
          deliveryErrorMessage: sql<string | null>`(select o.last_error_message from ${integrationOutbox} o where ${salesOrder.status} = 'rejected' and o.aggregate_type = 'sales_order' and o.operation = 'send_order' and o.aggregate_id = ${salesOrder.id} order by o.created_at desc limit 1)`,
        })
        .from(salesOrder)
        .leftJoin(erpCustomer, eq(erpCustomer.code, salesOrder.customerCode))
        .leftJoin(salesOrderErpStage, eq(salesOrderErpStage.orderId, salesOrder.id))
        .where(where)
        .orderBy(...order)
        .limit(page.pageSize)
        .offset(offsetOf(page.page, page.pageSize)),
      this.db
        .select({ total: sql<number>`count(*)::int` })
        .from(salesOrder)
        .leftJoin(erpCustomer, eq(erpCustomer.code, salesOrder.customerCode))
        .leftJoin(salesOrderErpStage, eq(salesOrderErpStage.orderId, salesOrder.id))
        .where(where),
    ]);
    return { rows, total: totals[0]?.total ?? 0 };
  }

  /** RT-1: of the asked ids, those that are in the caller's scope and were removed (the client drops them). Out-of-scope ids are never revealed (P-21). */
  async removedIdsOf(scope: CustomerScope, ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ id: salesOrder.id })
      .from(salesOrder)
      .where(and(sellerScopeOnly(scope), inArray(salesOrder.id, [...ids]), sql`${salesOrder.erpRemovedAt} is not null`));
    return rows.map((row) => row.id);
  }

  /** Operations and companies that appear in the orders inside the scope (what the Vendas filters offer). */
  async filterOptionCodes(scope: CustomerScope): Promise<{ topCodes: number[]; companyCodes: number[] }> {
    const [tops, companies] = await Promise.all([
      this.db.selectDistinct({ code: salesOrder.topCode }).from(salesOrder).where(and(scopeCondition(scope), sql`${salesOrder.topCode} is not null`)),
      this.db.selectDistinct({ code: salesOrder.companyCode }).from(salesOrder).where(and(scopeCondition(scope), sql`${salesOrder.companyCode} is not null`)),
    ]);
    const codes = (rows: { code: number | null }[]) => rows.flatMap((row) => (row.code === null ? [] : [row.code])).sort((a, b) => a - b);
    return { topCodes: codes(tops), companyCodes: codes(companies) };
  }

  /** Company names of the last configuration sync (empty before the first one that stored them). */
  async companyNames(): Promise<Map<number, string>> {
    const [row] = await this.db.select({ cursor: syncState.cursor }).from(syncState).where(eq(syncState.entity, CONFIGURATION_SYNC_ENTITY)).limit(1);
    return companyNamesFromCursor(row?.cursor);
  }

  async countByStatus(scope: CustomerScope): Promise<OrderCounts> {
    const [row] = await this.db
      .select({
        drafts: sql<number>`(count(*) filter (where ${salesOrder.status} = 'draft'))::int`,
        draftsEstimatedTotal: sql<string>`round(coalesce(sum(${salesOrder.estimatedTotal}) filter (where ${salesOrder.status} = 'draft'), 0), 2)::text`,
      })
      .from(salesOrder)
      .where(scopeCondition(scope));
    return {
      drafts: row?.drafts ?? 0,
      draftsEstimatedTotal: row?.draftsEstimatedTotal ?? '0.00',
    };
  }
}
