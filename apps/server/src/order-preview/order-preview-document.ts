import { erpCustomer, salesOrder, salesOrderErpStage, type Database } from '@salesforce/db';
import { customerSituationLabel, documentStatusLabels, isCustomerInScope, type CustomerScope, type OrderDocumentModel } from '@salesforce/domain';
import { and, eq, isNull } from 'drizzle-orm';
import type { OrderMailDataReader } from '../mail/order-mail-data.js';
import { erpStageOf } from '../orders/order.mapper.js';

/**
 * The customer copy of an order, shared by the public link (API) and the e-mail request (worker): same access rule, same seal, same
 * figures.
 */

/** Force states of an order still being assembled: its document is sealed "Não confirmado". */
const BEING_ASSEMBLED: ReadonlySet<string> = new Set(['draft', 'awaiting_approval', 'approved', 'approval_rejected']);

/**
 * The seal follows the stage of the order (owner 2026-12-16): "Não confirmado" while being assembled; afterwards the Sankhya number
 * (when there is one) and the situation in neutral words (`customerSituationLabel`).
 */
export function sealed(model: OrderDocumentModel, status: string, stage: { readonly stage: string; readonly nunota: number | null } | null = null): OrderDocumentModel {
  const number = model.erpNumber ?? stage?.nunota ?? null;
  if (number === null && BEING_ASSEMBLED.has(status)) return { ...model, statusLabel: documentStatusLabels.unconfirmed };
  const word = model.kind === 'quote' ? 'Orçamento' : 'Pedido';
  const situation = customerSituationLabel(stage?.stage, status);
  return { ...model, statusLabel: number === null ? situation : `${word} nº ${number} · ${situation}` };
}

/** An order born in Sankhya shows Sankhya's own total, no local IPI estimate and no ERP note, as in the app (PAR-1). */
export function erpFigures(model: OrderDocumentModel, erp: { readonly total: string } | undefined): OrderDocumentModel {
  if (erp === undefined) return model;
  const { ipi: _estimate, ...rest } = model;
  // The ERP note may be internal to the back office: it never goes to the customer.
  return { ...rest, notes: null, totals: { ...model.totals, estimatedTotal: erp.total } };
}

/** The order, only while it exists and both it and its customer sit inside the scope; else `null`. */
export async function findReachableOrder(db: Database, scope: CustomerScope, orderId: string) {
  const [order] = await db.select().from(salesOrder).where(eq(salesOrder.id, orderId)).limit(1);
  if (order === undefined || order.erpRemovedAt !== null || !isCustomerInScope({ sellerCode: order.sellerCode }, scope)) return null;
  const [customer] = await db
    .select({ sellerCode: erpCustomer.sellerCode })
    .from(erpCustomer)
    .where(and(eq(erpCustomer.code, order.customerCode), isNull(erpCustomer.deletedAt)))
    .limit(1);
  if (customer === undefined || !isCustomerInScope({ sellerCode: customer.sellerCode }, scope)) return null;
  return order;
}

/** The sealed document model of the order as it is now; `null` when it is gone or no longer of that customer. */
export async function customerDocumentModel(
  db: Database,
  reader: OrderMailDataReader,
  order: { readonly id: string; readonly status: string } & Parameters<typeof erpStageOf>[0],
  customerCode: number,
): Promise<OrderDocumentModel | null> {
  const data = await reader.load(order.id);
  if (data === null) return null;
  const { model: estimated, detail } = await reader.documentOf(data);
  const model = erpFigures(estimated, detail.erpDocument);
  // Checked again on what is about to be printed: the order may have changed between the two reads.
  if (model.customerCode !== customerCode) return null;
  const [stageRow] = await db.select().from(salesOrderErpStage).where(eq(salesOrderErpStage.orderId, order.id));
  return sealed(model, order.status, erpStageOf(order, stageRow) ?? null);
}
