import type { AccountRole } from '@salesforce/domain';
import { Inject, Injectable } from '@nestjs/common';
import { account, accountSellerLink, customerShareLink, salesOrder, salesOrderItem, type CustomerShareLinkRow, type Database } from '@salesforce/db';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
/** The database or an open transaction. */
export type ShareExecutor = Database | Transaction;

/** Advisory-lock namespace of the per-customer active-link ceiling ('SH'). */
const LINK_LOCK_NAMESPACE = 0x5348;

/**
 * Persistence of `customer_share_link` (SHARE-1). The token is never here: only its SHA-256. Every state change that
 * must happen once is a conditional UPDATE (`... WHERE used_at IS NULL RETURNING`), so concurrent calls cannot both win.
 */
@Injectable()
export class CustomerShareRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  /**
   * Inserts a link unless the customer already has `maxActive` active ones (not used, not revoked, not expired). The
   * count and the insert run under a per-customer advisory lock, so two requests cannot both take the last slot.
   */
  async insertWithinLimit(
    row: typeof customerShareLink.$inferInsert,
    now: Date,
    maxActive: number,
    writeAudit: (tx: Transaction) => Promise<void>,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${LINK_LOCK_NAMESPACE}, ${row.customerCode})`);
      const [counted] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(customerShareLink)
        .where(
          and(
            eq(customerShareLink.customerCode, row.customerCode),
            isNull(customerShareLink.usedAt),
            isNull(customerShareLink.revokedAt),
            gt(customerShareLink.expiresAt, now),
          ),
        );
      if ((counted?.n ?? 0) >= maxActive) return false;
      await tx.insert(customerShareLink).values(row);
      await writeAudit(tx);
      return true;
    });
  }

  /**
   * The customer's most recent orders that count as history for "itens de sempre": with an ERP number, not removed from the ERP, not a
   * quote, bonus or other non-sale TOP (the caller's rule), newest first by creation, at most `limit`, each with its lines in line order. Drafts and quotes never count.
   */
  async recentOrdersWithItems(
    customerCode: number,
    isNonSale: (topCode: number | null) => boolean,
    limit: number,
  ): Promise<{ orderId: string; lines: { productCode: number; quantity: string }[] }[]> {
    const picked: string[] = [];
    const batch = 20;
    for (let offset = 0; picked.length < limit && offset < batch * 10; offset += batch) {
      const rows = await this.db
        .select({ id: salesOrder.id, topCode: salesOrder.topCode })
        .from(salesOrder)
        .where(and(eq(salesOrder.customerCode, customerCode), isNotNull(salesOrder.erpNumber), isNull(salesOrder.erpRemovedAt)))
        .orderBy(desc(salesOrder.createdAt), desc(salesOrder.id))
        .limit(batch)
        .offset(offset);
      for (const row of rows) {
        if (picked.length < limit && !isNonSale(row.topCode)) picked.push(row.id);
      }
      if (rows.length < batch) break;
    }
    if (picked.length === 0) return [];
    const items = await this.db
      .select({ orderId: salesOrderItem.orderId, productCode: salesOrderItem.productCode, quantity: salesOrderItem.quantity })
      .from(salesOrderItem)
      .where(inArray(salesOrderItem.orderId, picked))
      .orderBy(asc(salesOrderItem.lineNo));
    return picked.map((orderId) => ({
      orderId,
      lines: items.filter((item) => item.orderId === orderId).map((item) => ({ productCode: item.productCode, quantity: item.quantity })),
    }));
  }

  async listByCustomer(customerCode: number): Promise<CustomerShareLinkRow[]> {
    return this.db
      .select()
      .from(customerShareLink)
      .where(eq(customerShareLink.customerCode, customerCode))
      .orderBy(desc(customerShareLink.createdAt), desc(customerShareLink.id))
      .limit(100);
  }

  /** The generating seller can still act: the links of a disabled account stop working (same neutral refusal). */
  async ownerIsActive(accountId: string): Promise<boolean> {
    const [row] = await this.db.select({ status: account.status }).from(account).where(eq(account.id, accountId)).limit(1);
    return row?.status === 'active';
  }

  /** A seller still reaches the customer only while the customer sits in their own portfolio (P-21); other profiles keep their scope. */
  async ownerStillReaches(accountId: string, customerSellerCode: number | null): Promise<boolean> {
    const [row] = await this.db.select({ role: account.role }).from(account).where(eq(account.id, accountId)).limit(1);
    if (row === undefined) return false;
    if (row.role !== 'seller') return true;
    if (customerSellerCode === null) return false;
    const [link] = await this.db
      .select({ sellerCode: accountSellerLink.sellerCode })
      .from(accountSellerLink)
      .where(and(eq(accountSellerLink.accountId, accountId), eq(accountSellerLink.sellerCode, customerSellerCode)))
      .limit(1);
    return link !== undefined;
  }

  /** Profile of the account that made the link (it exists: the caller already checked it still reaches the customer). */
  async roleOf(accountId: string): Promise<AccountRole> {
    const [row] = await this.db.select({ role: account.role }).from(account).where(eq(account.id, accountId)).limit(1);
    return (row?.role ?? 'seller') as AccountRole;
  }

  async findById(id: string): Promise<CustomerShareLinkRow | null> {
    const [row] = await this.db.select().from(customerShareLink).where(eq(customerShareLink.id, id)).limit(1);
    return row ?? null;
  }

  async findByHash(tokenHash: string): Promise<CustomerShareLinkRow | null> {
    const [row] = await this.db.select().from(customerShareLink).where(eq(customerShareLink.tokenHash, tokenHash)).limit(1);
    return row ?? null;
  }

  /** First read of the page: true only for the call that stamped `opened_at`. */
  async markOpened(id: string, now: Date, executor: ShareExecutor): Promise<boolean> {
    const rows = await executor
      .update(customerShareLink)
      .set({ openedAt: now })
      .where(and(eq(customerShareLink.id, id), isNull(customerShareLink.openedAt)))
      .returning({ id: customerShareLink.id });
    return rows.length > 0;
  }

  /** The one-use claim: true only for the call that marked the (still valid) link as used. */
  async claimUse(id: string, now: Date, executor: ShareExecutor): Promise<boolean> {
    const rows = await executor
      .update(customerShareLink)
      .set({ usedAt: now })
      .where(
        and(
          eq(customerShareLink.id, id),
          isNull(customerShareLink.usedAt),
          isNull(customerShareLink.revokedAt),
          gt(customerShareLink.expiresAt, now),
        ),
      )
      .returning({ id: customerShareLink.id });
    return rows.length > 0;
  }

  async setOrder(id: string, orderId: string, executor: ShareExecutor): Promise<void> {
    await executor.update(customerShareLink).set({ orderId }).where(eq(customerShareLink.id, id));
  }

  /** Revokes an unused, unrevoked link: true only for the call that did it. */
  async revoke(id: string, now: Date, executor: ShareExecutor): Promise<boolean> {
    const rows = await executor
      .update(customerShareLink)
      .set({ revokedAt: now })
      .where(and(eq(customerShareLink.id, id), isNull(customerShareLink.usedAt), isNull(customerShareLink.revokedAt)))
      .returning({ id: customerShareLink.id });
    return rows.length > 0;
  }
}
