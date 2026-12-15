import { randomUUID } from 'node:crypto';
import { installationConfigurationVersion, salesOrder, salesOrderItem, type DbHandle } from '@salesforce/db';
import type { ExternalOrder, ExternalOrderItem, ExternalOrderReadOptions, Snapshot } from '@salesforce/sankhya';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { uuidv7 } from '../platform/ids.js';
import type { Logger } from '../observability/logger.js';
import type { Clock } from '../platform/tokens.js';
import { describeSyncFailure, type SyncFailure } from '../sync/failure.js';

/**
 * Owner ruling 2026-12-03: the sales screens list EVERY order of the mobility operations, whoever created it (Force, Vidya, typed in
 * Sankhya). Orders born in Sankhya are mirrored here as `sales_order` rows with `origin = 'erp'`, read-only for the Force: the
 * list, scope, detail, PDF, situation (stage pass) and removal reuse the order pipeline, while every mutation refuses them.
 *
 * The window follows the cycle that keeps following an order (BILLING_MAX_AGE_DAYS = 60): older orders stop being refreshed, so
 * they are not mirrored. An order the ERP no longer returns (deleted, cancelled) is flagged removed after two consecutive complete
 * reads and restored if it comes back; a partial or mostly-absent read removes nothing (anti-mass-delete guard).
 */
export const EXTERNAL_ORDERS_WINDOW_DAYS = 60;
/** The worker refreshes the mirror (new, changed and removed orders) at most this often. */
export const EXTERNAL_ORDERS_EVERY_MS = 5 * 60_000;
/** Owner of every mirrored row: a disabled technical account that can never sign in. */
export const EXTERNAL_MIRROR_ACCOUNT_EMAIL = 'espelho-sankhya@sistema.invalid';
/** Fixed id of that account (inserted by migration 0074). */
export const EXTERNAL_MIRROR_ACCOUNT_ID = '019b0000-0000-7000-8000-00000000e501';

const MISSING_CHECKS_TO_REMOVE = 2;
const MASS_ABSENCE_MIN = 20;
const MASS_ABSENCE_RATIO = 0.3;
const ITEM_INSERT_CHUNK = 500;

export interface ExternalOrderSource {
  readExternalOrders(options: ExternalOrderReadOptions): Snapshot<ExternalOrder>;
  readExternalOrderItems(options: ExternalOrderReadOptions): Snapshot<ExternalOrderItem>;
}

export interface ExternalOrderMirrorDeps {
  readonly db: DbHandle;
  readonly gateway: ExternalOrderSource;
  readonly logger: Logger;
  readonly now: Clock;
  /** Environment label of the dataset this process serves (`SF_ERP_ENVIRONMENT`); without it no row can be bound to Sankhya. */
  readonly erpEnvironment: string | null;
  /** Called (never awaited) when a run inserted, changed, removed or restored an order: the Realizado is read again. */
  readonly onOrdersChanged?: () => void;
}

export interface ExternalOrderMirrorRun {
  /** Orders the ERP returned inside the window. */
  readonly checked: number;
  /** Rows inserted, changed, removed or restored. */
  readonly updated: number;
  readonly failed?: true;
  readonly failure?: SyncFailure;
}

async function collect<T>(snapshot: Snapshot<T>): Promise<T[]> {
  const all: T[] = [];
  for await (const page of snapshot) all.push(...page);
  return all;
}

function sinceOf(now: Date): string {
  return new Date(now.getTime() - EXTERNAL_ORDERS_WINDOW_DAYS * 24 * 3600_000).toISOString().slice(0, 10);
}

/** Midday in Brasília (UTC-3, no DST since 2019): a day-only DTNEG lands on the same calendar day in every zone the screens use. */
function negotiatedAtOf(day: string): Date {
  return new Date(`${day}T15:00:00.000Z`);
}

function clampDiscount(value: string | null): string {
  if (value === null) return '0';
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return '0';
  return n > 99.99 ? '99.99' : value;
}

function nonNegative(value: string): string {
  return Number(value) < 0 ? '0' : value;
}

function itemRowOf(orderId: string, line: ExternalOrderItem, lineNo: number): typeof salesOrderItem.$inferInsert {
  // The database requires a price state: no price at all stays "none", never a zero the ERP did not give.
  const known = line.unitPrice !== null && line.lineTotal !== null;
  const priced = known && Number(line.unitPrice) > 0;
  return {
    id: uuidv7(),
    orderId,
    lineNo,
    productCode: line.productCode,
    productDescription: line.description,
    unit: line.unit,
    quantity: line.quantity,
    unitListPrice: priced ? line.unitPrice : known ? '0' : null,
    priceState: priced ? 'priced' : known ? 'zero' : 'none',
    discountPercent: clampDiscount(line.discountPercent),
    estimatedLineTotal: priced ? nonNegative(line.lineTotal as string) : null,
    erpIpiAmount: line.ipiAmount === null ? null : nonNegative(line.ipiAmount),
  };
}

/** Header fields shown on the read screen of an order born in the ERP. */
function documentOf(header: ExternalOrder) {
  return {
    erpFreightAmount: header.freightAmount === null ? null : nonNegative(header.freightAmount),
    freightType: header.freightType,
    carrierCode: header.carrierCode,
    erpCarrierName: header.carrierName,
    notes: header.notes,
    companyCode: header.companyCode,
    loadOrder: header.loadOrder,
  };
}

const sameText = (a: string | number | null, b: string | number | null): boolean => (a === null || b === null ? a === b : String(a) === String(b));

/** The ERP's own last change; the fallback is used only while it records none. */
function changedAtOf(header: ExternalOrder, fallback: Date): Date {
  return header.changedAt === null ? fallback : new Date(header.changedAt);
}

/** Comparable form of the items of one order (the quantity and amounts the Force shows). */
function signatureOfLines(lines: readonly { productCode: number; quantity: string; unitPrice: string | null; discountPercent: string; lineTotal: string | null; ipi: string | null }[]): string {
  return lines
    .map((l) => [l.productCode, Number(l.quantity), Number(l.unitPrice ?? 0), Number(l.discountPercent), Number(l.lineTotal ?? 0), l.ipi === null ? '' : Number(l.ipi)].join('|'))
    .sort()
    .join(';');
}

export class ExternalOrderMirrorService {
  constructor(private readonly deps: ExternalOrderMirrorDeps) {}

  async runOnce(options: { readonly signal?: AbortSignal } = {}): Promise<ExternalOrderMirrorRun> {
    const { db, gateway, logger, erpEnvironment } = this.deps;
    const now = this.deps.now();
    if (erpEnvironment === null || erpEnvironment === '') {
      logger.warn('external order mirror skipped: this process declares no ERP environment');
      return { checked: 0, updated: 0 };
    }
    const [current] = await db.db
      .select({ id: installationConfigurationVersion.id })
      .from(installationConfigurationVersion)
      .where(eq(installationConfigurationVersion.isCurrent, true));
    if (current === undefined) {
      logger.warn('external order mirror skipped: no current installation configuration');
      return { checked: 0, updated: 0 };
    }

    const since = sinceOf(now);
    const readOptions: ExternalOrderReadOptions = { since, ...(options.signal === undefined ? {} : { signal: options.signal }) };
    let headers: ExternalOrder[];
    let lines: ExternalOrderItem[];
    try {
      headers = await collect(gateway.readExternalOrders(readOptions));
      lines = await collect(gateway.readExternalOrderItems(readOptions));
    } catch (error) {
      const failure = describeSyncFailure(error);
      logger.warn({ errorClass: failure.errorClass, errorCode: failure.errorCode }, 'external order read failed; the mirror is kept and the next run retries');
      return { checked: 0, updated: 0, failed: true, failure };
    }

    const linesByOrder = new Map<number, ExternalOrderItem[]>();
    for (const line of lines) {
      const bucket = linesByOrder.get(line.erpNumber) ?? [];
      bucket.push(line);
      linesByOrder.set(line.erpNumber, bucket);
    }
    const ownerId = await this.#mirrorAccountId();
    const numbers = headers.map((h) => h.erpNumber);

    // Everything the Force already holds under these numbers (any origin): Force-born orders are never touched here.
    const known = new Map<number, { id: string; origin: string; customerCode: number; sellerCode: number | null; topCode: number | null; estimatedTotal: string; erpIpiAmount: string | null; removedAt: Date | null; negotiationTypeCode: number | null; updatedAt: Date; erpFreightAmount: string | null; freightType: string | null; carrierCode: number | null; erpCarrierName: string | null; notes: string | null; companyCode: number | null; loadOrder: number | null }>();
    for (let start = 0; start < numbers.length; start += 1000) {
      const chunk = numbers.slice(start, start + 1000);
      const rows = await db.db
        .select({
          id: salesOrder.id,
          erpNumber: salesOrder.erpNumber,
          origin: salesOrder.origin,
          customerCode: salesOrder.customerCode,
          sellerCode: salesOrder.sellerCode,
          topCode: salesOrder.topCode,
          estimatedTotal: salesOrder.estimatedTotal,
          erpIpiAmount: salesOrder.erpIpiAmount,
          removedAt: salesOrder.erpRemovedAt,
          negotiationTypeCode: salesOrder.negotiationTypeCode,
          updatedAt: salesOrder.updatedAt,
          erpFreightAmount: salesOrder.erpFreightAmount,
          freightType: salesOrder.freightType,
          carrierCode: salesOrder.carrierCode,
          erpCarrierName: salesOrder.erpCarrierName,
          notes: salesOrder.notes,
          companyCode: salesOrder.companyCode,
          loadOrder: salesOrder.loadOrder,
        })
        .from(salesOrder)
        .where(inArray(salesOrder.erpNumber, chunk));
      for (const row of rows) if (row.erpNumber !== null) known.set(row.erpNumber, row);
    }

    let updated = 0;
    const present = new Set<number>();
    const audit = new AuditService(db.db, () => now);
    for (const header of headers) {
      present.add(header.erpNumber);
      const existing = known.get(header.erpNumber);
      const orderLines = linesByOrder.get(header.erpNumber) ?? [];
      if (existing !== undefined && existing.origin !== 'erp') continue; // born in the Force
      if (existing === undefined) {
        const id = uuidv7(now.getTime());
        await db.db.transaction(async (tx) => {
          await tx.insert(salesOrder).values({
            id,
            customerCode: header.customerCode,
            sellerCode: header.sellerCode,
            createdByAccountId: ownerId,
            status: 'sent',
            topCode: header.topCode,
            negotiationTypeCode: header.negotiationTypeCode,
            origin: 'erp',
            estimatedTotal: nonNegative(header.totalAmount),
            erpIpiAmount: header.ipiAmount === null ? null : nonNegative(header.ipiAmount),
            ...documentOf(header),
            clientRequestId: randomUUID(),
            erpNumber: header.erpNumber,
            configVersionId: current.id,
            datasetOrigin: 'sankhya',
            erpEnvironment,
            createdAt: negotiatedAtOf(header.negotiatedAt),
            // The ERP's change time (or the negotiation day), never the mirroring day: the manager device keeps 30 days by it (TEAM-1).
            updatedAt: changedAtOf(header, negotiatedAtOf(header.negotiatedAt)),
          });
          const rows = orderLines.map((line, index) => itemRowOf(id, line, index + 1));
          for (let start = 0; start < rows.length; start += ITEM_INSERT_CHUNK) {
            await tx.insert(salesOrderItem).values(rows.slice(start, start + ITEM_INSERT_CHUNK));
          }
        });
        updated += 1;
        continue;
      }

      // Already mirrored: refresh what changed in Sankhya.
      const storedLines = await db.db
        .select({
          productCode: salesOrderItem.productCode,
          quantity: salesOrderItem.quantity,
          unitPrice: salesOrderItem.unitListPrice,
          discountPercent: salesOrderItem.discountPercent,
          lineTotal: salesOrderItem.estimatedLineTotal,
          ipi: salesOrderItem.erpIpiAmount,
        })
        .from(salesOrderItem)
        .where(eq(salesOrderItem.orderId, existing.id));
      const incoming = orderLines.map((line, index) => itemRowOf(existing.id, line, index + 1));
      const sameItems =
        signatureOfLines(storedLines) ===
        signatureOfLines(incoming.map((r) => ({ productCode: r.productCode, quantity: r.quantity, unitPrice: r.unitListPrice ?? null, discountPercent: r.discountPercent ?? '0', lineTotal: r.estimatedLineTotal ?? null, ipi: r.erpIpiAmount ?? null })));
      const document = documentOf(header);
      const sameDocument =
        sameText(existing.erpFreightAmount === null ? null : Number(existing.erpFreightAmount), document.erpFreightAmount === null ? null : Number(document.erpFreightAmount)) &&
        sameText(existing.freightType, document.freightType) &&
        sameText(existing.carrierCode, document.carrierCode) &&
        sameText(existing.erpCarrierName, document.erpCarrierName) &&
        sameText(existing.notes, document.notes) &&
        sameText(existing.companyCode, document.companyCode) &&
        sameText(existing.loadOrder, document.loadOrder);
      const sameHeader =
        sameDocument &&
        existing.customerCode === header.customerCode &&
        existing.sellerCode === header.sellerCode &&
        existing.topCode === header.topCode &&
        existing.negotiationTypeCode === header.negotiationTypeCode &&
        existing.updatedAt.getTime() === changedAtOf(header, existing.updatedAt).getTime() &&
        Number(existing.estimatedTotal) === Number(nonNegative(header.totalAmount)) &&
        Number(existing.erpIpiAmount ?? -1) === Number(header.ipiAmount === null ? -1 : nonNegative(header.ipiAmount));
      const restoring = existing.removedAt !== null;
      if (sameItems && sameHeader && !restoring) {
        await db.db.update(salesOrder).set({ erpMissingChecks: 0 }).where(and(eq(salesOrder.id, existing.id), sql`${salesOrder.erpMissingChecks} <> 0`));
        continue;
      }
      await db.db.transaction(async (tx) => {
        await tx
          .update(salesOrder)
          .set({
            customerCode: header.customerCode,
            sellerCode: header.sellerCode,
            topCode: header.topCode,
            negotiationTypeCode: header.negotiationTypeCode,
            estimatedTotal: nonNegative(header.totalAmount),
            erpIpiAmount: header.ipiAmount === null ? null : nonNegative(header.ipiAmount),
            ...document,
            erpRemovedAt: null,
            erpMissingChecks: 0,
            // The devices read an order again only when its version moves.
            version: sql`${salesOrder.version} + 1`,
            updatedAt: changedAtOf(header, now),
          })
          .where(eq(salesOrder.id, existing.id));
        if (!sameItems) {
          await tx.delete(salesOrderItem).where(eq(salesOrderItem.orderId, existing.id));
          for (let start = 0; start < incoming.length; start += ITEM_INSERT_CHUNK) {
            await tx.insert(salesOrderItem).values(incoming.slice(start, start + ITEM_INSERT_CHUNK));
          }
        }
        if (restoring) {
          await audit.record({ action: AUDIT_ACTIONS.orderErpRestored, actorAccountId: null, detail: { orderId: existing.id, erpNumber: header.erpNumber } }, tx);
        }
      });
      updated += 1;
    }

    updated += await this.#settleAbsent(present, since, now, audit);
    if (updated > 0) this.deps.onOrdersChanged?.();
    return { checked: headers.length, updated };
  }

  /** Mirrored orders inside the window that the complete read no longer returned: counted, then removed (guarded against partial reads). */
  async #settleAbsent(present: ReadonlySet<number>, since: string, now: Date, audit: AuditService): Promise<number> {
    const { db, logger } = this.deps;
    const mirrored = await db.db
      .select({ id: salesOrder.id, erpNumber: salesOrder.erpNumber, removedAt: salesOrder.erpRemovedAt, checks: salesOrder.erpMissingChecks })
      .from(salesOrder)
      .where(and(eq(salesOrder.origin, 'erp'), gte(salesOrder.createdAt, negotiatedAtOf(since))));
    const live = mirrored.filter((row) => row.removedAt === null && row.erpNumber !== null);
    const absent = live.filter((row) => row.erpNumber !== null && !present.has(row.erpNumber));
    if (absent.length === 0) return 0;
    if (absent.length > MASS_ABSENCE_MIN && absent.length > live.length * MASS_ABSENCE_RATIO) {
      logger.warn({ mirrored: live.length, absent: absent.length }, 'external order absence ignored: the read looks partial (anti-mass-delete guard)');
      return 0;
    }
    let changed = 0;
    for (const row of absent) {
      const checks = row.checks + 1;
      if (checks < MISSING_CHECKS_TO_REMOVE) {
        await db.db.update(salesOrder).set({ erpMissingChecks: checks }).where(eq(salesOrder.id, row.id));
        continue;
      }
      await db.db.transaction(async (tx) => {
        await tx.update(salesOrder).set({ erpRemovedAt: now, erpMissingChecks: checks, updatedAt: now }).where(eq(salesOrder.id, row.id));
        await audit.record({ action: AUDIT_ACTIONS.orderErpRemoved, actorAccountId: null, detail: { orderId: row.id, erpNumber: row.erpNumber } }, tx);
      });
      changed += 1;
    }
    return changed;
  }

  #mirrorAccountId(): Promise<string> {
    // The account is created by migration 0074 with this fixed id: the worker role has no access to the account table.
    return Promise.resolve(EXTERNAL_MIRROR_ACCOUNT_ID);
  }
}
