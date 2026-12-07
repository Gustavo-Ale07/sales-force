import { erpProduct, salesOrder, salesOrderItem } from '@salesforce/db';
import { compareDecimalStrings, computeLineTotal, normalizeDecimalString, subtractTotals, sumTotals } from '@salesforce/domain';
import type { ErpOrderStageReading, WrittenOrder } from '@salesforce/sankhya';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { describeSyncFailure } from '../sync/failure.js';
import { uuidv7 } from '../platform/ids.js';
import type { OrderErpStatusDeps } from './order-erp-status.service.js';

export interface StoredOrderHeader {
  readonly id: string;
  readonly erpNumber: number;
  readonly topCode: number | null;
  readonly negotiationTypeCode: number | null;
  readonly estimatedTotal: string;
  readonly erpIpiAmount: string | null;
  readonly updatedAt: Date;
}

interface ErpLine {
  readonly productCode: number;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly discountPercent: string;
  readonly netTotal: string;
}

function erpLinesOf(written: WrittenOrder): ErpLine[] {
  return written.items.map((item) => {
    const gross = computeLineTotal(item.quantity, item.unitPrice);
    const discount = item.discountAmount === null ? '0.00' : normalizeDecimalString(item.discountAmount);
    const percent = item.discountPercent === null ? 0 : Number(item.discountPercent);
    return {
      productCode: item.productCode,
      quantity: normalizeDecimalString(item.quantity),
      unitPrice: normalizeDecimalString(item.unitPrice),
      discountPercent: percent > 0 && percent <= 99.99 ? normalizeDecimalString(item.discountPercent as string) : '0',
      netTotal: compareDecimalStrings(discount, gross) > 0 ? gross : subtractTotals(gross, discount),
    };
  });
}

const lineKey = (productCode: number, quantity: string, total: string | null): string => `${productCode}|${Number(quantity)}|${Number(total ?? 0)}`;

function sameAmount(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Number(a) === Number(b);
}

/**
 * Brings the header (and, when the note changed, the lines) of an order delivered by the Force to what Sankhya holds now: operation,
 * negotiation, values and last change. Sankhya is the record of the note (P-02); before this the Force kept what it had sent, so an
 * order whose operation changed there still read "Orçamento" (order 27041). Read-only toward the ERP. A real change moves `version`
 * (the devices read the order again) and `updatedAt`. Returns whether the order changed.
 */
export async function refreshOrderHeader(deps: OrderErpStatusDeps, order: StoredOrderHeader, reading: ErpOrderStageReading, signal?: AbortSignal): Promise<boolean> {
  const { db, gateway, logger } = deps;
  const header = reading.header;
  const topCode = reading.codtipoper ?? order.topCode;
  const negotiationTypeCode = header?.negotiationTypeCode ?? order.negotiationTypeCode;
  const erpIpiAmount = header?.ipiAmount ?? order.erpIpiAmount;
  const changedAt = header?.changedAt == null ? null : new Date(header.changedAt);
  const newer = changedAt !== null && changedAt.getTime() > order.updatedAt.getTime();

  let lines: ErpLine[] | null = null;
  const totalMoved =
    header?.totalAmount != null && Number(header.totalAmount) !== Number(sumTotals([order.estimatedTotal, header.ipiAmount ?? '0']));
  if (header !== undefined && (newer || totalMoved)) {
    try {
      const written = await gateway.readWrittenOrder(order.erpNumber, signal === undefined ? {} : { signal });
      if (written !== null && written.items.length > 0) {
        const stored = await db.db
          .select({ productCode: salesOrderItem.productCode, quantity: salesOrderItem.quantity, total: salesOrderItem.estimatedLineTotal })
          .from(salesOrderItem)
          .where(eq(salesOrderItem.orderId, order.id));
        const incoming = erpLinesOf(written);
        const before = stored.map((l) => lineKey(l.productCode, l.quantity, l.total)).sort().join(';');
        const after = incoming.map((l) => lineKey(l.productCode, l.quantity, l.netTotal)).sort().join(';');
        if (before !== after) lines = incoming;
      }
    } catch (error) {
      // The header still follows; the lines are read again by a later pass (the totals keep disagreeing until then).
      const failure = describeSyncFailure(error);
      logger.warn({ orderId: order.id, errorClass: failure.errorClass, errorCode: failure.errorCode }, 'ERP order lines read failed; the stored lines are kept');
      return false;
    }
  }

  const moved =
    topCode !== order.topCode ||
    negotiationTypeCode !== order.negotiationTypeCode ||
    !sameAmount(erpIpiAmount, order.erpIpiAmount) ||
    lines !== null ||
    newer;
  if (!moved) return false;

  const now = deps.now();
  const updatedAt = changedAt === null ? now : changedAt.getTime() > order.updatedAt.getTime() ? changedAt : order.updatedAt;
  return db.db.transaction(async (tx) => {
    const rows = await tx
      .update(salesOrder)
      .set({
        topCode,
        negotiationTypeCode,
        erpIpiAmount,
        ...(lines === null ? {} : { estimatedTotal: sumTotals(lines.map((line) => line.netTotal)) }),
        version: sql`${salesOrder.version} + 1`,
        updatedAt,
      })
      // An edit requested while the ERP was being read replaces the note: nothing of the old one is written.
      .where(and(eq(salesOrder.id, order.id), eq(salesOrder.status, 'sent'), eq(salesOrder.erpNumber, order.erpNumber)))
      .returning({ id: salesOrder.id });
    if (rows.length === 0) return false;
    if (lines === null) return true;

    const existing = await tx.select().from(salesOrderItem).where(eq(salesOrderItem.orderId, order.id)).orderBy(asc(salesOrderItem.lineNo));
    const missing = lines.map((line) => line.productCode).filter((code) => !existing.some((row) => row.productCode === code));
    const products =
      missing.length === 0
        ? []
        : await tx.select({ code: erpProduct.code, description: erpProduct.description, unit: erpProduct.unit }).from(erpProduct).where(inArray(erpProduct.code, missing));
    await tx.delete(salesOrderItem).where(eq(salesOrderItem.orderId, order.id));
    const unused = [...existing];
    await tx.insert(salesOrderItem).values(
      lines.map((line, index) => {
        const at = unused.findIndex((row) => row.productCode === line.productCode);
        const [kept] = at < 0 ? [] : unused.splice(at, 1);
        const product = products.find((p) => p.code === line.productCode);
        const priced = Number(line.unitPrice) > 0;
        return {
          id: kept?.id ?? uuidv7(now.getTime()),
          orderId: order.id,
          lineNo: index + 1,
          productCode: line.productCode,
          productDescription: kept?.productDescription ?? product?.description ?? `Produto ${line.productCode}`,
          unit: kept?.unit ?? product?.unit ?? null,
          quantity: line.quantity,
          unitListPrice: priced ? line.unitPrice : '0',
          priceState: priced ? 'priced' : 'zero',
          priceTableCode: kept?.priceTableCode ?? null,
          priceVersionId: kept?.priceVersionId ?? null,
          discountPercent: line.discountPercent,
          estimatedLineTotal: priced ? line.netTotal : null,
        };
      }),
    );
    return true;
  });
}
