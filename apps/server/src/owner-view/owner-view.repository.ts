import { Inject, Injectable } from '@nestjs/common';
import {
  account,
  erpCustomer,
  erpOpenTitle,
  erpOwnerExcludedItem,
  erpOwnerOrderLine,
  erpOwnerSoldProduct,
  erpOwnerStock,
  erpPanelCustomerProductMonth,
  erpPanelDocument,
  erpPanelProductName,
  erpProduct,
  installationConfigurationVersion,
  notification,
  ownerDigestAddress,
  ownerViewAccess,
  salesOrder,
  salesOrderSentItem,
  syncState,
  type Database,
} from '@salesforce/db';
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { validateInstallationConfiguration } from '../configuration/validate.js';
import type { AuditWriter } from '../iam/audit.service.js';
import { DATABASE } from '../platform/tokens.js';

type Executor = AuditWriter & Pick<Database, 'select' | 'delete' | 'update' | 'insert'>;

/** Makes the addresses matched by `scope` equal to `wanted`: drops what is gone, adds what is new, keeps the rest and its sent day. */
async function replaceAddresses(tx: Executor, scope: SQL | undefined, accountId: string | null, wanted: readonly string[], by: string, at: Date): Promise<void> {
  const table = ownerDigestAddress;
  const have = new Set((await tx.select({ address: table.address }).from(table).where(scope)).map((row) => row.address));
  const want = new Set(wanted);
  const gone = [...have].filter((address) => !want.has(address));
  if (gone.length > 0) await tx.delete(table).where(inArray(table.address, gone));
  const fresh = [...want].filter((address) => !have.has(address));
  // A concurrent edit adding the same address leaves one row: the address is still written once.
  if (fresh.length > 0) await tx.insert(table).values(fresh.map((address) => ({ address, accountId, createdAt: at, createdBy: by }))).onConflictDoNothing();
}

/** Reads and the access list of the owner view. No row scope: the caller checks the permission before any read. */
@Injectable()
export class OwnerViewRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async access(accountId: string) {
    const [row] = await this.db.select({ digestEnabled: ownerViewAccess.digestEnabled }).from(ownerViewAccess).where(eq(ownerViewAccess.accountId, accountId));
    return row ?? null;
  }

  /** Who may be granted, plus who already holds a grant (even if deactivated or moved to another role), so it can be removed. */
  async accounts() {
    const eligible = and(eq(account.status, 'active'), inArray(account.role, ['admin', 'manager', 'seller']));
    return this.db
      .select({
        accountId: account.id,
        name: account.displayName,
        role: account.role,
        granted: sql<boolean>`${ownerViewAccess.accountId} is not null`,
        email: ownerViewAccess.email,
        eligible: sql<boolean>`${eligible}`,
      })
      .from(account)
      .leftJoin(ownerViewAccess, eq(ownerViewAccess.accountId, account.id))
      .where(or(eligible, isNotNull(ownerViewAccess.accountId)))
      .orderBy(asc(account.displayName));
  }

  /** The further addresses of the 7h summary: of a person (`accountId`) or of someone who only receives it (`null`). */
  extraAddresses() {
    return this.db
      .select({ address: ownerDigestAddress.address, accountId: ownerDigestAddress.accountId })
      .from(ownerDigestAddress)
      .orderBy(asc(ownerDigestAddress.createdAt), asc(ownerDigestAddress.address));
  }

  /**
   * Grants or removes, with the caller's audit entry in the same transaction. `extras` (granting only) replaces the person's
   * further addresses; removing the access removes them. Removing also blanks the summaries already made.
   */
  async change(
    accountId: string,
    granted: boolean,
    email: string | null,
    grantedBy: string,
    at: Date,
    audit: (tx: Executor) => Promise<void>,
    extras?: readonly string[],
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      if (granted) {
        await tx.insert(ownerViewAccess).values({ accountId, grantedBy, grantedAt: at, email }).onConflictDoUpdate({ target: ownerViewAccess.accountId, set: { email } });
        if (extras !== undefined) await replaceAddresses(tx, eq(ownerDigestAddress.accountId, accountId), accountId, extras, grantedBy, at);
      } else {
        await tx.delete(ownerDigestAddress).where(eq(ownerDigestAddress.accountId, accountId));
        await tx.delete(ownerViewAccess).where(eq(ownerViewAccess.accountId, accountId));
        const ofOwner = and(eq(notification.accountId, accountId), eq(notification.category, 'owner'));
        await tx.update(notification).set({ pushState: 'skipped' }).where(and(ofOwner, eq(notification.pushState, 'pending')));
        await tx.update(notification).set({ body: 'Resumo indisponível' }).where(ofOwner);
      }
      await audit(tx);
    });
  }

  /** Replaces the list of who only receives the 7h summary, with the caller's audit entry in the same transaction. */
  async replaceRecipients(emails: readonly string[], by: string, at: Date, audit: (tx: Executor) => Promise<void>): Promise<void> {
    await this.db.transaction(async (tx) => {
      await replaceAddresses(tx, isNull(ownerDigestAddress.accountId), null, emails, by, at);
      await audit(tx);
    });
  }

  /** The current installation configuration's sales section (operation codes); `null` when there is none valid. */
  async salesConfiguration() {
    const [current] = await this.db
      .select({ payload: installationConfigurationVersion.payload })
      .from(installationConfigurationVersion)
      .where(eq(installationConfigurationVersion.isCurrent, true));
    const validated = current === undefined ? null : validateInstallationConfiguration(current.payload);
    return validated?.ok === true ? validated.value.sales : null;
  }

  async setDigest(accountId: string, enabled: boolean): Promise<void> {
    await this.db.update(ownerViewAccess).set({ digestEnabled: enabled }).where(eq(ownerViewAccess.accountId, accountId));
  }

  /** Last successful reading of each entity asked; missing = never read. */
  async readAt(entities: readonly string[]): Promise<Map<string, Date>> {
    const rows = await this.db.select({ entity: syncState.entity, at: syncState.lastSuccessAt }).from(syncState).where(inArray(syncState.entity, [...entities]));
    return new Map(rows.flatMap((row) => (row.at === null ? [] : [[row.entity, row.at] as const])));
  }

  openTitles() {
    return this.db
      .select({ customerCode: erpOpenTitle.customerCode, dueDate: erpOpenTitle.dueDate, amount: erpOpenTitle.amount, paidAmount: erpOpenTitle.paidAmount })
      .from(erpOpenTitle)
      .where(isNull(erpOpenTitle.deletedAt));
  }

  soldProducts() {
    return this.db.select({ productCode: erpOwnerSoldProduct.productCode, quantity: erpOwnerSoldProduct.quantity, value: erpOwnerSoldProduct.amount }).from(erpOwnerSoldProduct);
  }

  stock() {
    return this.db.select({ productCode: erpOwnerStock.productCode, onHand: erpOwnerStock.onHand, reserved: erpOwnerStock.reserved }).from(erpOwnerStock);
  }

  /** Items of the orders first invoiced in the month (`YYYY-MM`). */
  orderLines(month: string, nextMonth: string) {
    const table = erpOwnerOrderLine;
    return this.db
      .select()
      .from(table)
      .where(and(gte(table.invoiceDay, `${month}-01`), sql`${table.invoiceDay} < ${`${nextMonth}-01`}::date`));
  }

  /** Items removed from the orders first invoiced in the month. */
  excludedItems(month: string, nextMonth: string) {
    const table = erpOwnerExcludedItem;
    return this.db
      .select({ nunota: table.nunota, productCode: table.productCode, invoiceDay: table.invoiceDay, quantity: table.quantity, value: table.amount })
      .from(table)
      .where(and(gte(table.invoiceDay, `${month}-01`), sql`${table.invoiceDay} < ${`${nextMonth}-01`}::date`));
  }

  /** What the Force first sent of the orders with these ERP numbers. */
  async sentLines(numbers: readonly number[]) {
    if (numbers.length === 0) return [];
    return this.db
      .select({
        nunota: salesOrder.erpNumber,
        productCode: salesOrderSentItem.productCode,
        quantity: salesOrderSentItem.quantity,
        unitNet: salesOrderSentItem.netUnitPrice,
      })
      .from(salesOrderSentItem)
      .innerJoin(salesOrder, eq(salesOrder.id, salesOrderSentItem.orderId))
      .where(inArray(salesOrder.erpNumber, [...numbers]));
  }

  async products(codes: readonly number[]) {
    if (codes.length === 0) return new Map<number, { name: string; active: boolean }>();
    const [catalog, names] = await Promise.all([
      this.db.select({ code: erpProduct.code, name: erpProduct.description, active: erpProduct.active }).from(erpProduct).where(inArray(erpProduct.code, [...codes])),
      this.db.select({ code: erpPanelProductName.productCode, name: erpPanelProductName.name }).from(erpPanelProductName).where(inArray(erpPanelProductName.productCode, [...codes])),
    ]);
    const map = new Map<number, { name: string; active: boolean }>(names.map((row) => [row.code, { name: row.name, active: true }]));
    for (const row of catalog) map.set(row.code, { name: row.name, active: row.active });
    return map;
  }

  customers() {
    return this.db
      .select({ code: erpCustomer.code, name: erpCustomer.name, tradeName: erpCustomer.tradeName, state: erpCustomer.state, active: erpCustomer.active, isCustomer: erpCustomer.isCustomer })
      .from(erpCustomer)
      .where(isNull(erpCustomer.deletedAt));
  }

  /** Invoiced value by day and customer since a day. */
  invoicedSince(day: string) {
    const table = erpPanelDocument;
    return this.db
      .select({ day: table.date, customerCode: table.customerCode, value: sql<string>`sum(${table.amount})::text` })
      .from(table)
      .where(and(eq(table.kind, 'invoice'), gte(table.date, day)))
      .groupBy(table.date, table.customerCode);
  }

  /** Open balance of the orders not invoiced yet, by customer. */
  openOrders() {
    const table = erpPanelDocument;
    return this.db
      .select({ customerCode: table.customerCode, value: sql<string>`sum(${table.amount})::text` })
      .from(table)
      .where(and(eq(table.kind, 'order'), isNull(table.billedMonth)))
      .groupBy(table.customerCode);
  }

  /** Quotations made in the Force since `since` that were not turned into an order (a converted one changes operation). */
  async openQuotes(quoteTopCodes: readonly number[], since: Date) {
    if (quoteTopCodes.length === 0) return [];
    return this.db
      .select({ customerCode: salesOrder.customerCode, value: sql<string>`sum(${salesOrder.estimatedTotal})::text` })
      .from(salesOrder)
      .where(and(inArray(salesOrder.topCode, [...quoteTopCodes]), inArray(salesOrder.status, ['draft', 'sent']), gte(salesOrder.createdAt, since), isNull(salesOrder.erpRemovedAt)))
      .groupBy(salesOrder.customerCode);
  }

  /** Invoiced item value by customer, product group and month, between two months (`YYYY-MM`). */
  groupPurchases(fromMonth: string, toMonth: string) {
    const table = erpPanelCustomerProductMonth;
    return this.db
      .select({
        customerCode: table.customerCode,
        groupCode: sql<number>`coalesce(${erpProduct.groupCode}, 0)`.mapWith(Number),
        groupName: sql<string | null>`max(${erpProduct.groupName})`,
        month: sql<string>`to_char(${table.month}, 'YYYY-MM')`,
        value: sql<string>`sum(${table.amount})::text`,
      })
      .from(table)
      .innerJoin(erpProduct, eq(erpProduct.code, table.productCode))
      .where(and(gte(table.month, `${fromMonth}-01`), lte(table.month, `${toMonth}-01`)))
      .groupBy(table.customerCode, sql`coalesce(${erpProduct.groupCode}, 0)`, table.month);
  }
}
