import { Inject, Injectable } from '@nestjs/common';
import {
  erpCarrier,
  erpCustomer,
  orderStageEvent,
  orderTracking,
  salesOrder,
  salesOrderErpStage,
  salesOrderItem,
  type Database,
} from '@salesforce/db';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

/** What the public tracking page may know of an order. Names and numbers only: no price, address, tax id or contact of the customer. */
export interface TrackingRecord {
  readonly orderId: string;
  readonly erpNumber: number;
  readonly createdAt: Date;
  readonly customerName: string;
  readonly carrierName: string | null;
  readonly invoiceNumber: number | null;
  readonly itemCount: number;
  /** Stored ERP stage; `null` = never read. */
  readonly stage: string | null;
}

/**
 * Read-only access for the public tracking page. It reads: sales_order, order_tracking, order_stage_event, the stored stage, the
 * order lines (count only), and the mirrors of customer (name), carrier (name). Nothing else.
 */
@Injectable()
export class OrderTrackingRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The order behind a canonical code; a removed order and a draft without a number do not exist for this page. */
  async findByCode(code: string): Promise<TrackingRecord | null> {
    const [row] = await this.db
      .select({
        orderId: salesOrder.id,
        erpNumber: salesOrder.erpNumber,
        createdAt: salesOrder.createdAt,
        customerName: erpCustomer.name,
        carrierCode: salesOrder.carrierCode,
        carrierMirrorName: erpCarrier.name,
        carrierOrderName: salesOrder.erpCarrierName,
        orderInvoiceNumber: salesOrder.erpInvoiceNumber,
        stageInvoiceNumber: salesOrderErpStage.invoiceNumber,
        stage: salesOrderErpStage.stage,
        itemCount: sql<number>`(select count(*)::int from ${salesOrderItem} where ${salesOrderItem.orderId} = ${salesOrder.id})`,
      })
      .from(orderTracking)
      .innerJoin(salesOrder, eq(salesOrder.id, orderTracking.orderId))
      .leftJoin(salesOrderErpStage, eq(salesOrderErpStage.orderId, salesOrder.id))
      .leftJoin(erpCustomer, eq(erpCustomer.code, salesOrder.customerCode))
      .leftJoin(erpCarrier, eq(erpCarrier.code, salesOrder.carrierCode))
      .where(and(eq(orderTracking.code, code), isNotNull(salesOrder.erpNumber), isNull(salesOrder.erpRemovedAt)));
    if (row === undefined || row.erpNumber === null) return null;
    const invoiceNumber = row.stageInvoiceNumber ?? row.orderInvoiceNumber;
    return {
      orderId: row.orderId,
      erpNumber: row.erpNumber,
      createdAt: row.createdAt,
      customerName: row.customerName ?? '',
      carrierName: row.carrierMirrorName ?? row.carrierOrderName,
      invoiceNumber: invoiceNumber !== null && invoiceNumber > 0 ? invoiceNumber : null,
      itemCount: row.itemCount,
      stage: row.stage,
    };
  }

  /** Recorded stage changes, oldest first. */
  events(orderId: string): Promise<{ stage: string; at: Date }[]> {
    return this.db
      .select({ stage: orderStageEvent.stage, at: orderStageEvent.occurredAt })
      .from(orderStageEvent)
      .where(eq(orderStageEvent.orderId, orderId))
      .orderBy(asc(orderStageEvent.occurredAt));
  }
}
