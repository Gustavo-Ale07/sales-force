import {
  account,
  accountSellerLink,
  erpCarrier,
  erpCustomer,
  installationConfigurationVersion,
  salesOrder,
  salesOrderErpStage,
  salesOrderItem,
  type Database,
} from '@salesforce/db';
import {
  documentFreightLabels,
  documentIpiPercent,
  documentKindOf,
  documentStatusLabels,
  isIpiFreeTop,
  orderDocumentConditions,
  renderOrderHtml,
  resolveDocumentCarrier,
  toOrderDocument,
  type InstallationConfiguration,
  type OrderDocumentCustomerRegistry,
  type OrderDocumentModel,
} from '@salesforce/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { validateInstallationConfiguration } from '../configuration/validate.js';
import { MirrorRepository } from '../mirror/mirror.repository.js';
import { freightTypeOf, ipiOverrideOf, toOrderDetail } from '../orders/order.mapper.js';
import type { OrderItemRow, OrderRow } from '../orders/orders.repository.js';

/** Everything a customer e-mail needs of an order, read at send time (nothing is stored in the queue row). */
export interface OrderMailData {
  readonly order: OrderRow;
  readonly items: readonly OrderItemRow[];
  readonly customerName: string;
  /** Raw registry text (may hold several addresses). */
  readonly customerEmail: string | null;
  readonly customerRegistry: OrderDocumentCustomerRegistry;
  /** E-mail of the representative of the order's seller, else of the account that created it; `null` = none. */
  readonly replyTo: string | null;
  readonly carrierName: string | null;
  readonly invoiceNumber: number | null;
  readonly configuration: InstallationConfiguration | null;
}

/** Reads an order and the mirrors around it. Read-only; the worker role has SELECT on all of it (the account e-mail by column grant). */
export class OrderMailDataReader {
  private readonly mirror: MirrorRepository;

  constructor(private readonly db: Database) {
    this.mirror = new MirrorRepository(db);
  }

  async load(orderId: string): Promise<OrderMailData | null> {
    const [order] = await this.db.select().from(salesOrder).where(eq(salesOrder.id, orderId));
    if (order === undefined) return null;
    const [items, [customer], [carrier], [stage], configuration, replyTo] = await Promise.all([
      this.db.select().from(salesOrderItem).where(eq(salesOrderItem.orderId, orderId)).orderBy(asc(salesOrderItem.lineNo)),
      this.db.select().from(erpCustomer).where(and(eq(erpCustomer.code, order.customerCode), isNull(erpCustomer.deletedAt))),
      order.carrierCode === null ? Promise.resolve([]) : this.db.select({ name: erpCarrier.name }).from(erpCarrier).where(eq(erpCarrier.code, order.carrierCode)),
      this.db.select({ invoiceNumber: salesOrderErpStage.invoiceNumber }).from(salesOrderErpStage).where(eq(salesOrderErpStage.orderId, orderId)),
      this.currentConfiguration(),
      this.replyToOf(order),
    ]);
    const invoice = stage?.invoiceNumber ?? order.erpInvoiceNumber;
    return {
      order,
      items,
      customerName: customer?.name ?? `Cliente ${order.customerCode}`,
      customerEmail: customer?.email ?? null,
      customerRegistry: {
        postalCode: customer?.postalCode ?? null,
        street: customer?.street ?? null,
        number: customer?.addressNumber ?? null,
        complement: customer?.complement ?? null,
        neighborhood: customer?.neighborhood ?? null,
        city: customer?.city ?? null,
        state: customer?.state ?? null,
        phone: customer?.phone ?? null,
        email: customer?.email ?? null,
      },
      replyTo,
      carrierName: carrier?.name ?? order.erpCarrierName,
      invoiceNumber: invoice !== null && invoice !== undefined && invoice > 0 ? invoice : null,
      configuration,
    };
  }

  private async currentConfiguration(): Promise<InstallationConfiguration | null> {
    const [row] = await this.db
      .select({ payload: installationConfigurationVersion.payload })
      .from(installationConfigurationVersion)
      .where(eq(installationConfigurationVersion.isCurrent, true));
    if (row === undefined) return null;
    const result = validateInstallationConfiguration(row.payload);
    return result.ok ? result.value : null;
  }

  /** The active account linked to the order's seller; without one, the active account that created the order; else none. */
  private async replyToOf(order: OrderRow): Promise<string | null> {
    if (order.sellerCode !== null) {
      const [linked] = await this.db
        .select({ email: account.email })
        .from(accountSellerLink)
        .innerJoin(account, eq(account.id, accountSellerLink.accountId))
        .where(and(eq(accountSellerLink.sellerCode, order.sellerCode), eq(account.status, 'active')))
        .orderBy(asc(account.id))
        .limit(1);
      if (linked !== undefined) return linked.email;
    }
    const [creator] = await this.db
      .select({ email: account.email })
      .from(account)
      .where(and(eq(account.id, order.createdByAccountId), eq(account.status, 'active')));
    return creator?.email ?? null;
  }

  /**
   * The order as the document the clients print (same domain template, same allow-list): totals, IPI and the per-line figures come
   * from the very mapper the order screen uses. Never cost or margin (the allow-list drops them).
   */
  async orderDetailAndHtml(data: OrderMailData, brandName: string, issuedAt: Date): Promise<{ readonly html: string; readonly detail: ReturnType<typeof toOrderDetail> }> {
    const { model, detail } = await this.documentOf(data);
    const html = renderOrderHtml(model, {
      brandName,
      issuedAt: issuedAt.toISOString(),
      ...(detail.erpNumber == null ? {} : { title: `${model.kind === 'quote' ? 'Orçamento' : 'Pedido'} ${detail.erpNumber}` }),
    });
    return { html, detail };
  }

  /** The allow-listed document model of the order (no cost, margin or tax id) and the detail it was built from. */
  async documentOf(data: OrderMailData): Promise<{ readonly model: OrderDocumentModel; readonly detail: ReturnType<typeof toOrderDetail> }> {
    const codes = data.items.map((item) => item.productCode);
    const [ipiLookup, barcodes] = await Promise.all([this.mirror.ipiLookup(codes), this.mirror.productBarcodes(codes)]);
    const sales = data.configuration?.sales;
    const override = sales === undefined ? null : ipiOverrideOf(data.order.erpIpiAmount ?? null, isIpiFreeTop(sales, data.order.topCode));
    const detail = toOrderDetail(
      data.order,
      data.items,
      { customerName: data.customerName, customerActive: null, customerBlockedRaw: null, customerSellerCode: null, customerLive: null },
      new Map(),
      null,
      {},
      ipiLookup,
      false,
      null,
      null,
      null,
      null,
      barcodes,
      override,
    );
    const model = toOrderDocument({
      kind: documentKindOf(data.order.topCode, sales === undefined ? {} : { quoteTopCodes: sales.quoteTopCodes, quotationTopCode: sales.quotationTopCode }),
      erpNumber: detail.erpNumber,
      customerCode: detail.customerCode,
      customerName: detail.customerName,
      customerRegistry: data.customerRegistry,
      carrierName: resolveDocumentCarrier(data.carrierName, null),
      conditions: orderDocumentConditions({
        negotiationTypeCode: detail.negotiationTypeCode,
        ...(sales === undefined ? {} : { negotiationTypes: sales.negotiationTypes.map((type) => ({ code: type.code, label: type.label })) }),
        freightLabel: detail.freightType === null ? null : documentFreightLabels[freightTypeOf(data.order.freightType) ?? 'SEM_FRETE'],
      }),
      statusLabel: documentStatusLabels[detail.status as keyof typeof documentStatusLabels] ?? documentStatusLabels.sent,
      createdAt: detail.createdAt,
      notes: detail.notes,
      items: detail.items.map((item) => ({ ...item, ipiPercent: documentIpiPercent(item.ipi), barcode: (item as { barcode?: string | null }).barcode ?? null })),
      totals: detail.totals,
      ...(detail.ipi === undefined ? {} : { ipi: detail.ipi }),
    });
    return { model, detail };
  }
}
