import { Inject, Injectable } from '@nestjs/common';
import type { CommissionSimulation, CommissionSimulationRequest, ManagementOrderCommission } from '@salesforce/contracts';
import { erpSeller, salesOrder, salesOrderItem, type Database } from '@salesforce/db';
import { computeLineTotal, discountedValue, displayName, forecastCommission, isCommissionOutsideSeller } from '@salesforce/domain';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { DATABASE } from '../platform/tokens.js';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { CommissionRulesRepository } from './commission-rules.repository.js';
import { ManagementContext } from './context.service.js';
import { ManagementRepository } from './management.repository.js';

/** Above this a value is a typing error, not a sale (totals are numeric(14,2)). */
const MAX_VALUE = 999_999_999_999;

/**
 * Commission forecast of an order and the simulator. Manager only, same gate as the panel, checked before any read. Both only
 * read: nothing is stored, audited or sent to a device. While the mirrored rules do not reproduce the ERP, no number is given.
 */
@Injectable()
export class ForecastService {
  constructor(
    @Inject(ManagementContext) private readonly context: ManagementContext,
    @Inject(ManagementRepository) private readonly management: ManagementRepository,
    @Inject(CommissionRulesRepository) private readonly commissionRules: CommissionRulesRepository,
    @Inject(DATABASE) private readonly db: Database,
    @Inject(ForceConfigRepository) private readonly forceConfig: ForceConfigRepository,
  ) {}

  async order(user: CurrentUser, id: string): Promise<ManagementOrderCommission> {
    this.context.assertAllowed(user);
    const [order] = await this.db
      .select({ sellerCode: salesOrder.sellerCode })
      .from(salesOrder)
      .where(and(eq(salesOrder.id, id), isNull(salesOrder.erpRemovedAt)));
    if (order === undefined) throw new AppError('not_found');

    const { sellerCode } = order;
    const sellerName = sellerCode === null ? null : await this.sellerName(sellerCode);
    const outside = new Set((await this.forceConfig.commissionOutsideSellers()).codes);
    // Commission calculated outside the Force: nothing is shown for the order.
    if (sellerCode !== null && isCommissionOutsideSeller(outside, sellerCode)) {
      return { available: false, outsideForce: true, sellerCode, sellerName, base: '0.00', commission: '0.00', lines: [] };
    }
    const { rules, reliable } = await this.commissionRules.load();
    // Without a representative there is no rule to apply.
    if (!reliable || sellerCode === null) {
      return { available: false, outsideForce: false, sellerCode, sellerName, base: '0.00', commission: '0.00', lines: [] };
    }

    const items = await this.db.select().from(salesOrderItem).where(eq(salesOrderItem.orderId, id)).orderBy(asc(salesOrderItem.lineNo));
    const products = await this.commissionRules.products(items.map((item) => item.productCode));
    const lines = items.map((item) => ({
      productCode: item.productCode,
      productName: item.productDescription,
      gross: item.unitListPrice === null ? '0.00' : computeLineTotal(item.quantity, item.unitListPrice),
      discountPercent: item.discountPercent,
      base: item.estimatedLineTotal ?? '0.00',
      groupCode: products.get(item.productCode)?.parentGroup ?? null,
    }));
    const priced = forecastCommission(rules, sellerCode, lines, outside);
    return {
      available: true,
      outsideForce: false,
      sellerCode,
      sellerName,
      base: priced.base,
      commission: priced.commission,
      lines: lines.map(({ groupCode: _group, ...line }, index) => ({ ...line, ...priced.lines[index]! })),
    };
  }

  async simulate(user: CurrentUser, request: CommissionSimulationRequest): Promise<CommissionSimulation> {
    this.context.assertAllowed(user);
    assertRanges(request);
    const { rules, reliable } = await this.commissionRules.load();
    if (!reliable) return { available: false, outsideForce: false, scenarios: [] };
    const outside = new Set((await this.forceConfig.commissionOutsideSellers()).codes);
    const outsideForce = isCommissionOutsideSeller(outside, request.sellerCode);

    const products = await this.commissionRules.products(request.lines.flatMap((line) => (line.productCode === null ? [] : [line.productCode])));
    return {
      available: true,
      outsideForce,
      scenarios: request.scenarios.map((scenario) => {
        const lines = request.lines.map((line) => {
          const discountPercent = scenario.discountPercent ?? line.discountPercent;
          return {
            groupCode: line.productCode === null ? null : (products.get(line.productCode)?.parentGroup ?? null),
            discountPercent,
            base: discountedValue(line.gross, discountPercent),
          };
        });
        const priced = forecastCommission(rules, request.sellerCode, lines, outside);
        return { discountPercent: scenario.discountPercent, base: priced.base, commission: priced.commission, ratePercent: priced.ratePercent };
      }),
    };
  }

  private async sellerName(sellerCode: number): Promise<string> {
    const record = (await this.management.sellers()).get(sellerCode);
    if (record !== undefined) return displayName(record.userName ?? record.nickname);
    const [seller] = await this.db.select({ name: erpSeller.name }).from(erpSeller).where(eq(erpSeller.code, sellerCode));
    return seller === undefined ? `Vendedor ${sellerCode}` : displayName(seller.name);
  }
}

/** The contract takes any decimal; a discount above 100 % or an absurd value is refused. */
function assertRanges(request: CommissionSimulationRequest): void {
  const discounts = [...request.lines.map((line) => line.discountPercent), ...request.scenarios.map((s) => s.discountPercent)];
  const issue =
    discounts.some((discount) => discount !== null && Number(discount) > 100)
      ? { path: 'discountPercent', code: 'out_of_range', message: 'Desconto acima de 100%.' }
      : request.lines.some((line) => Number(line.gross) > MAX_VALUE)
        ? { path: 'lines', code: 'out_of_range', message: 'Valor acima do limite.' }
        : null;
  if (issue !== null) throw new AppError('validation_failed', { details: { issues: [issue] } });
}
