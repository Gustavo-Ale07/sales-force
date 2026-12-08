import { Inject, Injectable } from '@nestjs/common';
import {
  erpCommissionBand,
  erpCommissionCheck,
  erpCommissionRule,
  erpCommissionRuleGroup,
  erpCommissionRuleSeller,
  erpPanelCommissionLine,
  erpProduct,
  erpProductGroup,
  type Database,
} from '@salesforce/db';
import type { CommissionLine, CommissionRule } from '@salesforce/domain';
import { and, eq, inArray, lte } from 'drizzle-orm';
import { DATABASE } from '../platform/tokens.js';

export interface MirroredCommissionRules {
  readonly rules: CommissionRule[];
  /** The mirrored rules reproduced the ERP function on the last read: only then are drafts and simulations priced. */
  readonly reliable: boolean;
}

/**
 * Commission rules and lines mirrored from the ERP. Manager-only data: every caller checks the panel access first, and these
 * tables feed no other response nor any device sync.
 */
@Injectable()
export class CommissionRulesRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async load(): Promise<MirroredCommissionRules> {
    const [rules, bands, groups, sellers, checks] = await Promise.all([
      this.db.select().from(erpCommissionRule),
      this.db.select().from(erpCommissionBand),
      this.db.select().from(erpCommissionRuleGroup),
      this.db.select().from(erpCommissionRuleSeller),
      this.db.select({ ok: erpCommissionCheck.ok }).from(erpCommissionCheck),
    ]);
    const mapped = rules.map((rule): CommissionRule => ({
      code: rule.code,
      name: rule.name,
      kind: rule.kind === 'billing' ? 'billing' : 'item',
      groups: groups.filter((row) => row.ruleCode === rule.code).map((row) => row.groupCode),
      sellers: sellers.filter((row) => row.ruleCode === rule.code).map((row) => row.sellerCode),
      bands: bands
        .filter((band) => band.ruleCode === rule.code)
        .map((band) => ({
          rate: band.rate,
          rateType: band.rateType === 'percent' ? 'percent' : 'fixed',
          basis: band.basis === 'discount' ? 'discount' : 'value',
          ceiling: band.ceiling,
        })),
    }));
    return { rules: mapped, reliable: mapped.length > 0 && checks.length > 0 && checks.every((check) => check.ok) };
  }

  /** `invoice`: the lines of the month. `open`: orders still in the company, of the month or earlier. */
  lines(source: 'invoice' | 'open', month: string): Promise<CommissionLine[]> {
    const table = erpPanelCommissionLine;
    const first = `${month}-01`;
    return this.db
      .select({
        sellerCode: table.sellerCode,
        productGroup: table.productGroup,
        discountPercent: table.discountPercent,
        promo: table.promo,
        items: table.items,
        base: table.base,
        commission: table.commission,
      })
      .from(table)
      .where(and(eq(table.source, source), source === 'invoice' ? eq(table.month, first) : lte(table.month, first)));
  }

  async groupNames(): Promise<Map<number, string>> {
    const rows = await this.db.select({ code: erpProductGroup.code, name: erpProductGroup.name }).from(erpProductGroup);
    return new Map(rows.map((row) => [row.code, row.name]));
  }

  /** Each product with its description and parent group (the group the ERP function looks the rule up by). */
  async products(codes: readonly number[]): Promise<Map<number, { name: string; parentGroup: number | null }>> {
    if (codes.length === 0) return new Map();
    const rows = await this.db
      .select({ code: erpProduct.code, name: erpProduct.description, parentGroup: erpProductGroup.parentCode })
      .from(erpProduct)
      .leftJoin(erpProductGroup, eq(erpProductGroup.code, erpProduct.groupCode))
      .where(inArray(erpProduct.code, [...new Set(codes)]));
    return new Map(rows.map((row) => [row.code, { name: row.name, parentGroup: row.parentGroup }]));
  }
}
