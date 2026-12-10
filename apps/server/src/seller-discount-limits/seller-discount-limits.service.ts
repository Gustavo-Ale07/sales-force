import { Inject, Injectable } from '@nestjs/common';
import type { MyDiscountLimitsResponse } from '@salesforce/contracts';
import { discountExceedsLimit, indexSellerDiscountRules, normalizeDecimalString, resolveSellerDiscountLimit, type SellerDiscountRuleKind } from '@salesforce/domain';
import type { CurrentUser } from '../iam/current-user.js';
import { ForceConfigRepository } from '../force-config/force-config.repository.js';
import { MirrorRepository } from '../mirror/mirror.repository.js';

/** Shown to the seller by the editor, the app and the server alike (owner 2026-12-09). */
export const DISCOUNT_ABOVE_LIMIT_MESSAGE = 'Desconto acima do permitido. Fale com o time comercial.';

export interface DiscountLimitCheckItem {
  readonly lineNo: number;
  readonly productCode: number;
  readonly discountPercent: string;
}

/**
 * Per-seller discount limits: rules kept in the Force database and edited on the site (owner ruling 2026-11-27). The seller reads only its OWN
 * rules (offline sync); the resolution is the shared domain function.
 */
@Injectable()
export class SellerDiscountLimitsService {
  constructor(
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(ForceConfigRepository) private readonly config: ForceConfigRepository,
  ) {}

  /**
   * The seller's rules as the resolution sees them: its own, plus the default rule "Todos os representantes" (seller 0) as kind
   * `default`, which the shared resolution applies only to a product without its own ceiling (owner 2026-12-10).
   */
  private async effectiveRules(sellerCode: number): Promise<{ kind: SellerDiscountRuleKind; code: number | null; percent: string }[]> {
    const [own, defaults] = await Promise.all([this.config.rulesOfSeller(sellerCode), this.config.rulesOfSeller(0)]);
    const mapped = own.map((rule) => ({ kind: rule.kind === 'none' ? ('general' as const) : rule.kind, code: rule.code, percent: rule.percent }));
    const fallback = defaults.find((rule) => rule.kind === 'none');
    return fallback === undefined ? mapped : [...mapped, { kind: 'default' as const, code: null, percent: fallback.percent }];
  }

  /** Only the caller's own seller rules; a caller without a seller link has none. */
  async mine(user: CurrentUser): Promise<MyDiscountLimitsResponse> {
    const sellerCode = user.role === 'seller' ? (user.sellerCodes[0] ?? null) : null;
    if (sellerCode === null) return { sellerCode: null, rules: [] };
    const rules = await this.effectiveRules(sellerCode);
    return { sellerCode, rules: rules.map((rule) => ({ ...rule, percent: normalizeDecimalString(rule.percent) })) };
  }

  /**
   * Revalidation on send (P-08, P-10): the lines whose discount is strictly above the limit the seller has TODAY
   * (product > subgroup/group nearest > general > product DESCMAX > default). Empty when none exceeds or none is configured.
   */
  async exceededLines(sellerCode: number | null, items: readonly DiscountLimitCheckItem[]): Promise<number[]> {
    const discounted = items.filter((item) => item.discountPercent !== '0' && item.discountPercent !== '0.00');
    if (discounted.length === 0) return [];
    const [ruleRows, parents, facts] = await Promise.all([
      sellerCode === null ? Promise.resolve([]) : this.effectiveRules(sellerCode),
      this.mirror.groupParentMap(),
      this.mirror.productDiscountFacts(discounted.map((item) => item.productCode)),
    ]);
    const rules = indexSellerDiscountRules(ruleRows);
    return discounted
      .filter((item) => {
        const fact = facts.get(item.productCode);
        const resolved = resolveSellerDiscountLimit({
          productCode: item.productCode,
          groupCode: fact?.groupCode ?? null,
          erpMaxPercent: fact?.maxDiscountPercent ?? null,
          rules,
          parentOf: (code) => parents.get(code) ?? null,
        });
        return discountExceedsLimit(item.discountPercent, resolved.limit);
      })
      .map((item) => item.lineNo);
  }
}
