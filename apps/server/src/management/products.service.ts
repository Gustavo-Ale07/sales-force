import { Inject, Injectable } from '@nestjs/common';
import type { ManagementProducts, ManagementProductsQuery, ManagementRef } from '@salesforce/contracts';
import { abcCurve, abcPeriodMonths } from '@salesforce/domain';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { render, type Cell, type Table } from '../imports/tabular.js';
import { ManagementContext } from './context.service.js';
import { DetailRepository } from './detail.repository.js';
import { ProductsRepository, type ItemSale } from './products.repository.js';

type Panel = Awaited<ReturnType<ManagementContext['open']>>;

const byName = (a: ManagementRef, b: ManagementRef): number => a.name.localeCompare(b.name, 'pt-BR') || a.code - b.code;

/** Tab "Produtos": ABC curve by invoiced item value. Manager only, checked by the shared context before any read. */
@Injectable()
export class ProductsService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(ProductsRepository) private readonly repository: ProductsRepository,
    @Inject(DetailRepository) private readonly customers: DetailRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /**
   * The curve of a filter, with the sales it came from and the filter options. The detail behind the three cards uses this
   * very function. The caller opened the panel (access checked).
   */
  async curve(panel: Panel, query: Omit<ManagementProductsQuery, 'month'>) {
    const period = query.period ?? 'month';
    const { firstMonth, syncedAt } = await this.repository.coverage();
    const covered = abcPeriodMonths(panel.month, period).filter((month) => firstMonth === null || month >= firstMonth);
    const months = covered.length === 0 ? [panel.month] : covered;

    const all = await this.repository.sales(months);
    const ofCustomer = query.customer === undefined ? all : await this.repository.sales(months, query.customer);
    const [products, groups] = await Promise.all([this.repository.products(all.map((sale) => sale.productCode)), this.repository.groups()]);

    // "Grupo" is the parent of the product's own group; a group without a parent stands for itself.
    const groupOf = (subgroup: number): number => groups.get(subgroup)?.parentCode ?? subgroup;
    const sales: ItemSale[] = ofCustomer.filter((sale) => {
      if (query.seller !== undefined && sale.sellerCode !== query.seller) return false;
      const subgroup = products.get(sale.productCode)?.subgroup ?? null;
      if (query.productSubgroup !== undefined && subgroup !== query.productSubgroup) return false;
      return query.productGroup === undefined || (subgroup !== null && groupOf(subgroup) === query.productGroup);
    });
    const curve = abcCurve(sales);
    const name = (productCode: number): string => products.get(productCode)?.name ?? String(productCode);

    const subgroups = new Set([...products.values()].flatMap((product) => (product.subgroup === null ? [] : [product.subgroup])));
    const groupName = (code: number): string => groups.get(code)?.name ?? String(code);
    const sellerRef = (code: number): ManagementRef => ({ code, name: panel.sellers.get(code)?.name ?? `Vendedor ${code}` });

    return {
      period,
      months,
      syncedAt,
      sales,
      total: curve.total,
      classes: curve.classes,
      items: curve.items.map((item) => ({ ...item, name: name(item.productCode) })),
      options: {
        productGroups: [...new Set([...subgroups].map(groupOf))].map((code) => ({ code, name: groupName(code) })).sort(byName),
        productSubgroups: [...subgroups]
          .map((code) => ({ code, name: groupName(code), groupCode: groupOf(code) }))
          .sort(byName),
        // Who sold in the period: an inactive seller appears only because it has value there.
        sellers: [...new Set(all.flatMap((sale) => (sale.sellerCode > 0 && Number(sale.value) !== 0 ? [sale.sellerCode] : [])))]
          .map(sellerRef)
          .sort(byName),
      },
    };
  }

  async products(user: CurrentUser, query: ManagementProductsQuery): Promise<ManagementProducts> {
    const panel = await this.context.open(user, { ...(query.month === undefined ? {} : { month: query.month }) });
    const curve = await this.curve(panel, query);
    const customerName =
      query.customer === undefined ? null : ((await this.customers.customerNames([query.customer])).get(query.customer) ?? null);
    return {
      month: panel.month,
      availableMonths: panel.availableMonths,
      syncedAt: curve.syncedAt?.toISOString() ?? null,
      period: curve.period,
      from: curve.months[0] ?? panel.month,
      to: panel.month,
      total: curve.total,
      classes: curve.classes,
      items: curve.items,
      ...curve.options,
      customerName,
    };
  }

  /** The table of the screen. Audited, without content. */
  async file(user: CurrentUser, query: ManagementProductsQuery): Promise<{ body: Buffer; fileName: string }> {
    const view = await this.products(user, query);
    // Spreadsheet cells are numbers so they can be summed; output formatting only.
    const table: Table = {
      sheet: 'Produtos',
      headers: ['Código', 'Produto', 'Valor', 'Participação', 'Participação acumulada', 'Classe'],
      rows: view.items.map((item): Cell[] => [
        item.productCode,
        item.name,
        Number(item.value),
        Number(item.share),
        Number(item.cumulative),
        item.abc,
      ]),
      widths: [10, 48, 16, 14, 22, 8],
    };
    const body = await render(table, 'xlsx');
    await this.audit.record({
      action: AUDIT_ACTIONS.dataExported,
      actorAccountId: user.accountId,
      detail: { resource: 'management_products', format: 'xlsx', rows: view.items.length, month: view.month, period: view.period, channel: user.channel },
    });
    return { body, fileName: `gestao-produtos-${view.month}.xlsx` };
  }
}
