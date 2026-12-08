import { Inject, Injectable } from '@nestjs/common';
import type { ManagementRegions, ManagementRegionsQuery } from '@salesforce/contracts';
import { inRegion, panelRegions, regionState, type RegionCustomer, type RegionInput } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import { render, type Cell, type Table } from '../imports/tabular.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import type { CurrentUser } from '../iam/current-user.js';
import { ManagementContext } from './context.service.js';
import { ManagementRepository } from './management.repository.js';
import { RegionsRepository } from './regions.repository.js';

const AREA_TITLES = { country: 'Estado', state: 'Cidade', city: 'Bairro' } as const;

export function assertPath(query: Pick<ManagementRegionsQuery, 'uf' | 'city' | 'neighborhood'>): void {
  const missing = query.city !== undefined && query.uf === undefined ? 'uf' : query.neighborhood !== undefined && query.city === undefined ? 'city' : null;
  if (missing !== null) {
    throw new AppError('validation_failed', { details: { issues: [{ path: missing, code: 'required', message: 'Informe a área anterior.' }] } });
  }
}

/** "Regiões" of the management panel: invoiced sales of the month by the customer's address. */
@Injectable()
export class RegionsService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(RegionsRepository) private readonly repository: RegionsRepository,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async regions(user: CurrentUser, query: ManagementRegionsQuery): Promise<ManagementRegions> {
    const opened = await this.context.open(user, query);
    assertPath(query);
    const syncedAt = await this.repository.syncedAt();
    const data = syncedAt === null ? { customers: [], cities: [], products: [] } : await this.read(opened.month, opened.selected);
    const area =
      query.uf === undefined
        ? null
        : {
            uf: query.uf,
            ...(query.city === undefined ? {} : { city: query.city }),
            ...(query.neighborhood === undefined ? {} : { neighborhood: query.neighborhood }),
          };
    const soldHere = (sellerCode: number) =>
      data.customers.some(
        (customer) => customer.sellerCode === sellerCode && Number(customer.amount ?? 0) !== 0 && (area === null || inRegion(customer, area)),
      );
    const view = panelRegions({
      ...data,
      ...(query.uf === undefined ? {} : { uf: query.uf }),
      ...(query.city === undefined ? {} : { city: query.city }),
      ...(query.neighborhood === undefined ? {} : { neighborhood: query.neighborhood }),
    });
    const names = await this.management.productNames(view.products.map((product) => product.productCode));
    return {
      ...view,
      month: opened.month,
      availableMonths: opened.availableMonths,
      syncedAt: syncedAt?.toISOString() ?? null,
      referenceDate: opened.referenceDate,
      groupOptions: opened.groupOptions,
      supervisorOptions: opened.supervisorOptions,
      sellers: view.sellers.filter((sellerCode) => opened.listed(sellerCode, soldHere(sellerCode))).map((sellerCode) => {
        const seller = opened.sellers.get(sellerCode);
        return { sellerCode, name: seller?.name ?? `Vendedor ${sellerCode}`, region: seller?.region ?? null };
      }),
      products: view.products.map((product) => ({ ...product, name: names.get(product.productCode) ?? String(product.productCode) })),
    };
  }

  /** The group/supervisor filter keeps the customers whose portfolio seller it selects. */
  private async read(month: string, selected: ReadonlySet<number> | null): Promise<Pick<RegionInput, 'customers' | 'cities' | 'products'>> {
    const [purchases, partners, cities, products] = await Promise.all([
      this.repository.purchases(month),
      this.repository.customers(),
      this.repository.cities(),
      this.repository.products(month),
    ]);
    const bought = new Map(purchases.map((row) => [row.customerCode, row]));
    const keeps = (sellerCode: number | null) => selected === null || (sellerCode !== null && selected.has(sellerCode));
    const customers: RegionCustomer[] = [];
    for (const partner of partners) {
      const purchase = bought.get(partner.code);
      bought.delete(partner.code);
      // Who did not buy only matters as a place without sale, and only while still a customer.
      if (purchase === undefined && !(partner.active && partner.isCustomer && partner.deletedAt === null)) continue;
      if (!keeps(partner.sellerCode)) continue;
      customers.push({
        customerCode: partner.code,
        name: partner.name,
        state: partner.state,
        city: partner.city,
        neighborhood: partner.neighborhood,
        sellerCode: partner.sellerCode,
        amount: purchase?.amount ?? null,
        documents: purchase?.documents ?? 0,
      });
    }
    // Invoiced to a partner the mirror does not have: it counts in the country, without a place.
    if (selected === null) {
      for (const purchase of bought.values()) {
        customers.push({
          customerCode: purchase.customerCode,
          name: `Cliente ${purchase.customerCode}`,
          state: null,
          city: null,
          neighborhood: null,
          sellerCode: null,
          amount: purchase.amount,
          documents: purchase.documents,
        });
      }
    }
    return { customers, cities, products };
  }

  /** What the open level lists: its areas with sale, or the customers of a neighbourhood. Audited. */
  async file(user: CurrentUser, query: ManagementRegionsQuery): Promise<{ body: Buffer; fileName: string }> {
    const panel = await this.regions(user, query);
    // Spreadsheet cells are numbers so they can be summed; output formatting only.
    const cell = (value: string | null): Cell => (value === null ? null : Number(value));
    const state = panel.uf === null ? null : (regionState(panel.uf)?.name ?? panel.uf);
    const here = panel.neighborhood ?? panel.city ?? state ?? 'Brasil';
    const table: Table =
      panel.level === 'neighborhood'
        ? {
            sheet: 'Regiões',
            headers: ['Cliente', 'Pedidos', 'Faturado'],
            rows: [
              [here, panel.customers.reduce((sum, customer) => sum + customer.orders, 0), cell(panel.value)],
              ...panel.customers.map((customer): Cell[] => [customer.name, customer.orders, cell(customer.value)]),
            ],
            widths: [40, 10, 16],
          }
        : {
            sheet: 'Regiões',
            headers: [AREA_TITLES[panel.level], 'Faturado', 'Participação'],
            rows: [
              [here, cell(panel.value), cell(panel.share)],
              ...panel.areas.filter((item) => Number(item.value) > 0).map((item): Cell[] => [item.name, cell(item.value), cell(item.share)]),
            ],
            widths: [40, 16, 14],
          };
    const body = await render(table, 'xlsx');
    await this.audit.record({
      action: AUDIT_ACTIONS.dataExported,
      actorAccountId: user.accountId,
      detail: { resource: 'management_regions', format: 'xlsx', rows: table.rows.length - 1, month: panel.month, level: panel.level, channel: user.channel },
    });
    return { body, fileName: `gestao-regioes-${panel.month}.xlsx` };
  }
}
