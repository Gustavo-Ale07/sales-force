import { Inject, Injectable } from '@nestjs/common';
import {
  erpCustomer,
  erpPanelCommissionBilling,
  erpPanelCommissionNote,
  erpPanelDocument,
  salesOrder,
  syncState,
  type Database,
} from '@salesforce/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';
import { openAtMonth } from './management.repository.js';

export type PanelDocument = typeof erpPanelDocument.$inferSelect;

/** Keeps `in (...)` lists far from the protocol's parameter limit. */
const BATCH = 5_000;

async function inBatches<T>(codes: readonly number[], read: (batch: number[]) => Promise<T[]>): Promise<T[]> {
  const unique = [...new Set(codes)];
  const rows: T[] = [];
  for (let at = 0; at < unique.length; at += BATCH) rows.push(...(await read(unique.slice(at, at + BATCH))));
  return rows;
}

/** Reads behind the number cards. No row scope, like the rest of the panel: access is checked before any of them. */
@Injectable()
export class DetailRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Invoices of the month. */
  invoices(month: string): Promise<PanelDocument[]> {
    const table = erpPanelDocument;
    return this.db
      .select()
      .from(table)
      .where(and(eq(table.kind, 'invoice'), eq(table.month, `${month}-01`)));
  }

  /** Orders open at the end of the month. */
  openOrders(month: string): Promise<PanelDocument[]> {
    const table = erpPanelDocument;
    return this.db
      .select()
      .from(table)
      .where(and(eq(table.kind, 'order'), openAtMonth(table.month, table.billedMonth, month)));
  }

  async commissionSyncedAt(): Promise<Date | null> {
    const [state] = await this.db.select({ at: syncState.lastSuccessAt }).from(syncState).where(eq(syncState.entity, 'managementCommission'));
    return state?.at ?? null;
  }

  commissionNotes(month: string) {
    return this.db.select().from(erpPanelCommissionNote).where(eq(erpPanelCommissionNote.month, `${month}-01`));
  }

  commissionBilling(month: string) {
    return this.db.select().from(erpPanelCommissionBilling).where(eq(erpPanelCommissionBilling.month, `${month}-01`));
  }

  /** Order each invoice came from, by the invoice's `nunota`. */
  async originOrders(invoices: readonly number[]): Promise<Map<number, number>> {
    const table = erpPanelDocument;
    const rows = await inBatches(invoices, (batch) =>
      this.db
        .select({ nunota: table.nunota, orderNunota: table.orderNunota })
        .from(table)
        .where(and(eq(table.kind, 'invoice'), inArray(table.nunota, batch))),
    );
    return new Map(rows.flatMap((row) => (row.orderNunota === null ? [] : [[row.nunota, row.orderNunota]])));
  }

  /** Same naming as the portfolio lists of the panel: trade name, else name. */
  async customerNames(codes: readonly number[]): Promise<Map<number, string>> {
    const rows = await inBatches(codes, (batch) =>
      this.db
        .select({ code: erpCustomer.code, name: erpCustomer.name, tradeName: erpCustomer.tradeName })
        .from(erpCustomer)
        .where(inArray(erpCustomer.code, batch)),
    );
    return new Map(rows.map((row) => [row.code, row.tradeName?.trim() || row.name]));
  }

  /** Force order of each ERP order number; orders removed from the ERP are not offered. */
  async forceOrderIds(erpNumbers: readonly number[]): Promise<Map<number, string>> {
    const rows = await inBatches(erpNumbers, (batch) =>
      this.db
        .select({ id: salesOrder.id, erpNumber: salesOrder.erpNumber })
        .from(salesOrder)
        .where(and(inArray(salesOrder.erpNumber, batch), isNull(salesOrder.erpRemovedAt)))
        .orderBy(asc(salesOrder.id)),
    );
    return new Map(rows.flatMap((row) => (row.erpNumber === null ? [] : [[row.erpNumber, row.id]])));
  }
}
