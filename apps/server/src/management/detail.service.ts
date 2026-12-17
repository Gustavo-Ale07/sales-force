import { Inject, Injectable } from '@nestjs/common';
import type { ManagementDetail, ManagementDetailCard, ManagementDetailItem, ManagementDetailQuery } from '@salesforce/contracts';
import {
  commissionPanel,
  isCommissionOutsideSeller,
  isBillingOnlySeller,
  inRegion,
  invoicedWeeksFromDocuments,
  managementCalendar,
  managementMonthRows,
  managementTotal,
  orderBalancesFromDocuments,
  panelRegions,
  shiftMonth,
  subtractTotals,
  sumTotals,
  managementSellerAnalysis,
  soldProducts,
  type ManagementData,
  type ManagementRow,
} from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { CommissionRulesRepository } from './commission-rules.repository.js';
import { ManagementContext } from './context.service.js';
import { CalendarRepository, PERFORMANCE_AVERAGE_FROM } from './calendar.repository.js';
import { CustomersService } from './customers.service.js';
import { DetailRepository, type PanelDocument } from './detail.repository.js';
import { ProductsService } from './products.service.js';
import { ManagementRepository } from './management.repository.js';
import { RegionsRepository } from './regions.repository.js';
import { assertPath } from './regions.service.js';

type Panel = Awaited<ReturnType<ManagementContext['open']>>;
type DocumentCard = 'invoiced' | 'invoicedWeek' | 'openOrders' | 'previousBalance';
type SummedCard = Exclude<DocumentCard, 'previousBalance'>;
type CustomerCard = 'newCustomers' | 'reactivated' | 'atRisk' | 'stopped' | 'servedCustomers';
type AbcCard = 'abcA' | 'abcB' | 'abcC';
type CommissionCard = 'commissionConventional' | 'commissionPromo' | 'commissionBilling' | 'commissionPayable';
type BySeller = ManagementDetail['bySeller'];
type Body = Pick<ManagementDetail, 'unit' | 'total' | 'bySeller' | 'parts' | 'items' | 'average'>;

const FIGURE_OF = { invoiced: 'invoiced', invoicedWeek: 'week', openOrders: 'openOrders', previousBalance: 'previousBalance' } as const;
const COMMISSION_OF = { commissionConventional: 'conventional', commissionPromo: 'promo', commissionBilling: 'billing', commissionPayable: 'payable' } as const;
const CUSTOMER_LIST_OF = { newCustomers: 'newCustomers', reactivated: 'reactivations', atRisk: 'atRisk', stopped: 'stopped', servedCustomers: 'served' } as const;
const ABC_OF = { abcA: 'A', abcB: 'B', abcC: 'C' } as const;

const isDocumentCard = (card: ManagementDetailCard): card is DocumentCard => card in FIGURE_OF;
const isAbcCard = (card: ManagementDetailCard): card is AbcCard => card in ABC_OF;
const isCommissionCard = (card: ManagementDetailCard): card is CommissionCard => card in COMMISSION_OF;

// Ordering only; no arithmetic is done on these numbers.
const largestFirst = <T extends { value: string; name: string }>(rows: T[]): T[] =>
  rows.sort((a, b) => Number(b.value) - Number(a.value) || a.name.localeCompare(b.name, 'pt-BR'));
const byValue = (items: ManagementDetailItem[]): ManagementDetailItem[] =>
  items.sort((a, b) => Number(b.value) - Number(a.value) || (b.date ?? '').localeCompare(a.date ?? '') || a.key.localeCompare(b.key));

const sellerName = (panel: Panel, code: number): string => panel.sellers.get(code)?.name ?? (code === 0 ? 'Sem vendedor' : `Vendedor ${code}`);

/** The group/supervisor filter of the tabs, narrowed to one representative when asked. */
const keeper = (panel: Panel, seller: number | undefined) => (code: number) =>
  (panel.selected === null || panel.selected.has(code)) && (seller === undefined || code === seller);

/** The cards of one representative have no meaning without one. */
function oneSeller(query: ManagementDetailQuery): number {
  if (query.seller === undefined) {
    throw new AppError('validation_failed', { details: { issues: [{ path: 'seller', code: 'required', message: 'Informe o representante.' }] } });
  }
  return query.seller;
}

const productItem = (productCode: number, label: string, value: string, seller: string | null): ManagementDetailItem => ({
  key: `product-${productCode}`,
  kind: 'product',
  label,
  number: null,
  customerCode: null,
  customerName: null,
  sellerName: seller,
  date: null,
  value,
  orderId: null,
});

/**
 * "What adds up to this number" of the management panel. Every figure comes from the same domain functions the tabs use;
 * `ManagementContext.open` checks the access before any read.
 */
/** An order invoiced in parts has one row per part: the lists show the order once. */
function perOrder(rows: readonly PanelDocument[]): PanelDocument[] {
  const orders = new Map<number, PanelDocument>();
  for (const row of rows) {
    const known = orders.get(row.nunota);
    orders.set(row.nunota, known === undefined ? row : { ...known, amount: sumTotals([known.amount, row.amount]) });
  }
  return [...orders.values()];
}

function plainSum(panel: Panel, documents: readonly PanelDocument[]): { total: string; bySeller: BySeller } {
  const sellers = [...new Set(documents.map((document) => document.sellerCode))];
  return {
    total: sumTotals(documents.map((document) => document.amount)),
    bySeller: largestFirst(
      sellers.map((sellerCode) => ({
        sellerCode,
        name: sellerName(panel, sellerCode),
        value: sumTotals(documents.filter((document) => document.sellerCode === sellerCode).map((document) => document.amount)),
      })),
    ),
  };
}

@Injectable()
export class DetailService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(DetailRepository) private readonly repository: DetailRepository,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
    @Inject(RegionsRepository) private readonly regions: RegionsRepository,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(ProductsService) private readonly products: ProductsService,
    @Inject(CommissionRulesRepository) private readonly commissionRules: CommissionRulesRepository,
    @Inject(ForceConfigRepository) private readonly forceConfig: ForceConfigRepository,
    @Inject(CalendarRepository) private readonly workCalendar: CalendarRepository,
  ) {}

  async detail(user: CurrentUser, query: ManagementDetailQuery): Promise<ManagementDetail> {
    const panel = await this.context.open(user, query);
    const area = [query.scope, query.uf, query.city, query.neighborhood].some((part) => part !== undefined);
    if (area && query.card !== 'invoiced') {
      throw new AppError('validation_failed', {
        details: { issues: [{ path: 'card', code: 'area_not_supported', message: 'A área vale apenas para o faturado.' }] },
      });
    }
    assertPath(query);
    const { card } = query;
    const body = isDocumentCard(card)
      ? await this.documents(panel, card, query)
      : isCommissionCard(card)
        ? await this.commission(panel, card, query.seller)
        : isAbcCard(card)
          ? await this.abc(panel, card, query)
          : card === 'monthSales'
            ? await this.monthSales(panel, query.seller)
            : card === 'productsSold'
              ? await this.productsSold(panel, oneSeller(query))
              : card === 'performance'
                ? await this.performance(panel, oneSeller(query))
                : await this.portfolio(user, card, query);
    return { card, month: panel.month, ...body };
  }

  /** The products behind "Produtos vendidos" of one representative: same rows and rule as the card. */
  private async productsSold(panel: Panel, seller: number): Promise<Body> {
    const synced = (await this.management.syncedAt()) !== null && keeper(panel, seller)(seller);
    const sold = synced ? soldProducts(await this.management.products(seller, [panel.month]), seller, panel.month) : [];
    const names = await this.management.productNames(sold.map((product) => product.productCode));
    const name = sellerName(panel, seller);
    return {
      unit: 'count',
      total: String(sold.length),
      bySeller: sold.length === 0 ? [] : [{ sellerCode: seller, name, value: String(sold.length) }],
      parts: [],
      items: sold.map((product) =>
        productItem(product.productCode, names.get(product.productCode) ?? String(product.productCode), product.value, name),
      ),
    };
  }

  /** The months that form the average behind "Performance". The total is the card's percent, empty when there is none. */
  private async performance(panel: Panel, seller: number): Promise<Body> {
    const empty: Body = { unit: 'percent', total: '', average: null, bySeller: [], parts: [], items: [] };
    if ((await this.management.syncedAt()) === null || !keeper(panel, seller)(seller)) return empty;
    const [sales, orders] = await Promise.all([this.management.sales({ sellerCode: seller }), this.management.orders({ sellerCode: seller })]);
    const analysis = managementSellerAnalysis(
      { sales, orders, goals: [], products: [] },
      seller,
      panel.month,
      this.weekStart(panel),
      panel.historyStart,
      this.context.today(),
      { calendar: await this.workCalendar.calendar(), averageFrom: PERFORMANCE_AVERAGE_FROM },
    );
    return {
      ...empty,
      total: analysis.performance.percent ?? '',
      average: analysis.performanceBase.average,
      items: analysis.performanceBase.months.map(({ month, value }) => ({
        key: `month-${month}`,
        kind: 'month' as const,
        number: null,
        customerCode: null,
        customerName: null,
        sellerName: sellerName(panel, seller),
        date: month,
        value,
        orderId: null,
      })),
    };
  }

  /** The products of one class of the ABC curve, from the very curve the tab shows. */
  private async abc(panel: Panel, card: AbcCard, query: ManagementDetailQuery): Promise<Body> {
    const curve = await this.products.curve(panel, {
      ...(query.period === undefined ? {} : { period: query.period }),
      ...(query.productGroup === undefined ? {} : { productGroup: query.productGroup }),
      ...(query.productSubgroup === undefined ? {} : { productSubgroup: query.productSubgroup }),
      ...(query.seller === undefined ? {} : { seller: query.seller }),
      ...(query.customer === undefined ? {} : { customer: query.customer }),
    });
    const items = curve.items.filter((item) => item.abc === ABC_OF[card]);
    const inClass = new Set(items.map((item) => item.productCode));
    const sales = curve.sales.filter((sale) => inClass.has(sale.productCode));
    return {
      unit: 'money',
      total: curve.classes.find((entry) => entry.abc === ABC_OF[card])?.value ?? '0.00',
      bySeller: largestFirst(
        [...new Set(sales.map((sale) => sale.sellerCode))].map((sellerCode) => ({
          sellerCode,
          name: sellerName(panel, sellerCode),
          value: sumTotals(sales.filter((sale) => sale.sellerCode === sellerCode).map((sale) => sale.value)),
        })),
      ),
      parts: [],
      items: items.map((item) => productItem(item.productCode, item.name, item.value, null)),
    };
  }

  private weekStart(panel: Panel): string {
    return managementCalendar(panel.month, this.context.today(), panel.historyStart).weekStart;
  }

  /** Per seller and total of the month tab's figures, for whatever sales and order rows are given. */
  private figures(panel: Panel, data: Pick<ManagementData, 'sales' | 'orders' | 'frozen'>) {
    const rows = managementMonthRows({ ...data, goals: [] }, panel.month, this.weekStart(panel));
    const bySeller = (field: 'invoiced' | 'week' | 'openOrders' | 'previousBalance' | 'monthSales'): BySeller =>
      largestFirst(
        rows
          .filter((row: ManagementRow) => Number(row.figures[field]) !== 0)
          .map((row) => ({ sellerCode: row.sellerCode, name: sellerName(panel, row.sellerCode), value: row.figures[field] })),
      );
    return { total: managementTotal(rows), bySeller };
  }

  /** The summaries the sync derives from these very documents, then the month tab's own figures. */
  private summed(panel: Panel, card: SummedCard, documents: readonly PanelDocument[]): { total: string; bySeller: BySeller } {
    const rows = documents.map((document) => ({
      documentId: document.nunota,
      number: document.number,
      sellerCode: document.sellerCode,
      customerCode: document.customerCode,
      date: document.date,
      month: document.month.slice(0, 7),
      weekStart: document.weekStart,
      amount: document.amount,
      orderId: document.orderNunota,
      fromEarlier: document.fromEarlier,
      billedMonth: document.billedMonth?.slice(0, 7) ?? null,
    }));
    const figures = this.figures(
      panel,
      card === 'openOrders' ? { sales: [], orders: orderBalancesFromDocuments(rows) } : { sales: invoicedWeeksFromDocuments(rows), orders: [] },
    );
    return { total: figures.total[FIGURE_OF[card]], bySeller: figures.bySeller(FIGURE_OF[card]) };
  }

  /** The sum "Regiões" does, over documents already narrowed to the area. */
  private areaSum(panel: Panel, uf: string, documents: readonly PanelDocument[]): { total: string; bySeller: BySeller } {
    const valueOf = (rows: readonly PanelDocument[]): string =>
      panelRegions({
        customers: rows.map((row) => ({
          customerCode: row.customerCode,
          name: '',
          state: uf,
          city: null,
          neighborhood: null,
          sellerCode: null,
          amount: row.amount,
          documents: 1,
        })),
        cities: [],
        products: [],
      }).value;
    const sellers = [...new Set(documents.map((document) => document.sellerCode))];
    return {
      total: valueOf(documents),
      bySeller: largestFirst(
        sellers.map((sellerCode) => ({
          sellerCode,
          name: sellerName(panel, sellerCode),
          value: valueOf(documents.filter((document) => document.sellerCode === sellerCode)),
        })),
      ),
    };
  }

  /**
   * The orders behind the previous balance: the ones frozen at the turn of the month, or, for a month without that record, what
   * was ordered before it and not invoiced at its turn.
   */
  private async balanceDocuments(panel: Panel): Promise<PanelDocument[]> {
    const frozen = await this.management.frozen(panel.month);
    if (frozen === null) return perOrder(await this.repository.openOrders(shiftMonth(panel.month, -1)));
    return frozen.rows.map((row) => ({
      kind: 'order',
      nunota: row.nunota,
      number: row.nunota,
      sellerCode: row.sellerCode,
      customerCode: row.customerCode,
      date: row.date,
      month: `${row.date.slice(0, 7)}-01`,
      weekStart: row.date,
      amount: row.amount,
      orderNunota: row.nunota,
      orderDate: null,
      fromEarlier: false,
      billedMonth: null,
      syncedAt: new Date(0),
    }));
  }

  private async documents(panel: Panel, card: DocumentCard, query: ManagementDetailQuery): Promise<Body> {
    // Orders (open now, or the previous balance) are listed one per order; invoices one per note.
    const orders = card === 'openOrders' || card === 'previousBalance';
    let documents: PanelDocument[] = [];
    const regional = query.uf !== undefined || query.scope === 'region';
    if (regional && card !== 'previousBalance') {
      documents = await this.areaInvoices(panel, query);
    } else if ((await this.management.syncedAt()) !== null) {
      const keeps = keeper(panel, query.seller);
      const read =
        card === 'previousBalance'
          ? await this.balanceDocuments(panel)
          : card === 'openOrders'
            ? perOrder(await this.repository.openOrders(panel.month))
            : await this.repository.invoices(panel.month);
      documents = read.filter((document) => keeps(document.sellerCode));
    }
    const weekStart = this.weekStart(panel);
    if (card === 'invoicedWeek') documents = documents.filter((document) => document.weekStart === weekStart);

    const { total, bySeller } =
      card === 'previousBalance'
        ? plainSum(panel, documents)
        : regional
          ? this.areaSum(panel, query.uf ?? '', documents)
          : this.summed(panel, card, documents);

    const [names, ids] = await Promise.all([
      this.repository.customerNames(documents.map((document) => document.customerCode)),
      this.repository.forceOrderIds(documents.flatMap((document) => (document.orderNunota === null ? [] : [document.orderNunota]))),
    ]);
    return {
      unit: 'money',
      total,
      bySeller,
      parts: [],
      items: byValue(
        documents.map((document) => ({
          key: `${document.kind}-${document.nunota}`,
          kind: 'document' as const,
          // An order is identified as in "Vendas" (its ERP single number); an invoice by its note number.
          number: orders ? (document.orderNunota ?? document.nunota) : document.number,
          customerCode: document.customerCode,
          customerName: names.get(document.customerCode) ?? `Cliente ${document.customerCode}`,
          sellerName: sellerName(panel, document.sellerCode),
          date: document.date,
          value: document.amount,
          orderId: document.orderNunota === null ? null : (ids.get(document.orderNunota) ?? null),
        })),
      ),
    };
  }

  /** As in "Regiões": the area is the customer's address and the group/supervisor filter follows the customer's portfolio seller. */
  private async areaInvoices(panel: Panel, query: ManagementDetailQuery): Promise<PanelDocument[]> {
    if ((await this.regions.syncedAt()) === null) return [];
    const [invoices, partners] = await Promise.all([this.repository.invoices(panel.month), this.regions.customers()]);
    const bySeller = (invoice: PanelDocument) => query.seller === undefined || invoice.sellerCode === query.seller;
    // The whole country without a filter keeps every invoice, as "Regiões" does (customers without an address included).
    if (query.uf === undefined && panel.selected === null) return invoices.filter(bySeller);
    const area = query.uf === undefined ? null : {
      uf: query.uf,
      ...(query.city === undefined ? {} : { city: query.city }),
      ...(query.neighborhood === undefined ? {} : { neighborhood: query.neighborhood }),
    };
    const inside = new Set(
      partners
        .filter((partner) => panel.selected === null || (partner.sellerCode !== null && panel.selected.has(partner.sellerCode)))
        .filter((partner) => area === null || inRegion(partner, area))
        .map((partner) => partner.code),
    );
    return invoices.filter((invoice) => inside.has(invoice.customerCode) && bySeller(invoice));
  }

  /** From the very summaries the month tab reads; its parts are the three cards that have their own list. */
  private async monthSales(panel: Panel, seller: number | undefined): Promise<Body> {
    const keeps = keeper(panel, seller);
    const read = (await this.management.syncedAt()) !== null;
    const [sales, orders, frozen] = read
      ? await Promise.all([this.management.sales({ month: panel.month }), this.management.orders({ month: panel.month }), this.management.frozen(panel.month)])
      : [[], [], null];
    const { total, bySeller } = this.figures(panel, {
      sales: sales.filter((row) => keeps(row.sellerCode)),
      orders: orders.filter((row) => keeps(row.sellerCode)),
      frozen: frozen === null ? null : { month: frozen.month, rows: frozen.rows.filter((row) => keeps(row.sellerCode)) },
    });
    return {
      unit: 'money',
      total: total.monthSales,
      bySeller: bySeller('monthSales'),
      parts: [
        { card: 'invoiced', value: total.invoiced, sign: 1 },
        { card: 'openOrders', value: total.openOrders, sign: 1 },
        // What the month leaves out is the earlier orders as they stand now; it is the previous balance unless one of them was cut.
        { card: 'previousBalance', value: subtractTotals(total.total, total.monthSales), sign: -1 },
      ],
      items: [],
    };
  }

  private async portfolio(user: CurrentUser, card: CustomerCard, query: ManagementDetailQuery): Promise<Body> {
    const { panel, customers, lists } = await this.customers.lists(user, query);
    const codeOf = new Map(customers.map((customer) => [customer.customerCode, customer.sellerCode]));
    const listed = lists[CUSTOMER_LIST_OF[card]].filter(
      (customer) => query.seller === undefined || (codeOf.get(customer.customerCode) ?? 0) === query.seller,
    );
    const counts = new Map<number | null, number>();
    for (const customer of listed) {
      const code = codeOf.get(customer.customerCode) ?? null;
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    // New, reactivated and served bought in the month; for the others `months` is the time since the last purchase.
    const boughtNow = card === 'newCustomers' || card === 'reactivated' || card === 'servedCustomers';
    return {
      unit: 'count',
      total: String(listed.length),
      bySeller: largestFirst(
        [...counts].map(([sellerCode, count]) => ({
          sellerCode,
          name: sellerCode === null ? 'Sem vendedor' : sellerName(panel, sellerCode),
          value: String(count),
        })),
      ),
      parts: [],
      items: listed.map((customer) => ({
        key: `customer-${customer.customerCode}`,
        kind: 'customer' as const,
        number: null,
        customerCode: customer.customerCode,
        customerName: customer.name,
        sellerName: customer.sellerName,
        date: boughtNow ? panel.month : shiftMonth(panel.month, -customer.months),
        value: customer.value,
        orderId: null,
      })),
    };
  }

  private async commission(panel: Panel, card: CommissionCard, seller: number | undefined): Promise<Body> {
    const keeps = keeper(panel, seller);
    const synced = (await this.repository.commissionSyncedAt()) !== null;
    const [allNotes, allBilling] = synced
      ? await Promise.all([this.repository.commissionNotes(panel.month), this.repository.commissionBilling(panel.month)])
      : [[], []];
    const rules = synced ? (await this.commissionRules.load()).rules : [];
    // Sellers with commission calculated outside the Force have no document or line in any commission list.
    const outsideSellerCodes = new Set((await this.forceConfig.commissionOutsideSellers()).codes);
    const inForce = (sellerCode: number): boolean => !isCommissionOutsideSeller(outsideSellerCodes, sellerCode);
    const notes = allNotes.filter(
      (note) =>
        keeps(note.sellerCode) &&
        inForce(note.sellerCode) &&
        // Billing-only sellers take no item commission; the rule lives in the domain, shared with the tab.
        !isBillingOnlySeller(rules, note.sellerCode) &&
        card !== 'commissionBilling' &&
        (card === 'commissionPayable' || note.promo === (card === 'commissionPromo')),
    );
    const billing = card === 'commissionBilling' || card === 'commissionPayable' ? allBilling.filter((row) => keeps(row.sellerCode) && inForce(row.sellerCode)) : [];
    const field = COMMISSION_OF[card];
    const figures = commissionPanel({ items: notes, billing, invoiced: [], rules, outsideSellerCodes });

    const byNote = new Map<string, typeof notes>();
    for (const note of notes) {
      const key = `note-${note.nunota}-${note.sellerCode}`;
      const rows = byNote.get(key);
      if (rows === undefined) byNote.set(key, [note]);
      else rows.push(note);
    }
    const [names, origins] = await Promise.all([
      this.repository.customerNames(notes.map((note) => note.customerCode)),
      this.repository.originOrders(notes.map((note) => note.nunota)),
    ]);
    const ids = await this.repository.forceOrderIds([...origins.values()]);

    const items: ManagementDetailItem[] = [...byNote].flatMap(([key, rows]) => {
      const [note] = rows;
      if (note === undefined) return [];
      const order = origins.get(note.nunota);
      return [
        {
          key,
          kind: 'document' as const,
          number: note.number,
          customerCode: note.customerCode,
          customerName: names.get(note.customerCode) ?? `Cliente ${note.customerCode}`,
          sellerName: sellerName(panel, note.sellerCode),
          date: note.date,
          value: commissionPanel({ items: rows, billing: [], invoiced: [] }).total[field],
          orderId: order === undefined ? null : (ids.get(order) ?? null),
        },
      ];
    });
    for (const row of billing) {
      items.push({
        key: `billing-${row.sellerCode}`,
        kind: 'billing',
        number: null,
        customerCode: null,
        customerName: null,
        sellerName: sellerName(panel, row.sellerCode),
        date: null,
        value: row.commission,
        orderId: null,
      });
    }
    return {
      unit: 'money',
      total: figures.total[field],
      bySeller: largestFirst(
        figures.sellers.map((row) => ({ sellerCode: row.sellerCode, name: sellerName(panel, row.sellerCode), value: row[field] ?? '0.00' })),
      ),
      parts: [],
      items: byValue(items),
    };
  }
}
