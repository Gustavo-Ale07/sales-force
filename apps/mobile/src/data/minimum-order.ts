import { checkMinimumOrder, isIpiFreeTopRules, minimumOrderOutcome, type MinimumOrderAction, type SellerMinimumOrderRule } from "@salesforce/domain";
import { ApiRequestError } from "./api";
import { previewDraft, type EditorLine } from "./order-draft";
import type { OrderEntryConfiguration } from "./ports";

/** What the device keeps of `GET /minimum-order/mine`. Without it only the negotiation minimum applies, as a warning. */
export interface CachedMinimumOrder {
  readonly negotiationAction: MinimumOrderAction;
  readonly rule: SellerMinimumOrderRule | null;
}

/** The question the server asks before creating a document below a minimum that only warns; `null` for any other failure. */
export function minimumWarningOf(error: unknown): string | null {
  return error instanceof ApiRequestError && error.status === 409 && error.reason === "minimum_order_warning" ? error.message : null;
}

/** The server's refusal of a minimum set to block, with the owner's text and the value; `null` for any other failure. */
export function minimumRefusalOf(error: unknown): string | null {
  return error instanceof ApiRequestError && error.issues.some((issue) => issue.code === "minimum_order") ? error.message : null;
}

/** The same check the site and the server make, from the cached rules and negotiation types (works offline). */
export function minimumOrderOf(input: {
  readonly lines: readonly EditorLine[];
  readonly topCode: number | null;
  readonly negotiationTypeCode: number | null;
  readonly sales: OrderEntryConfiguration["sales"] | null;
  readonly cached: CachedMinimumOrder | null;
}): { readonly action: MinimumOrderAction; readonly message: string } | null {
  const { sales, cached, lines } = input;
  if (sales === null || lines.length === 0) return null;
  const preview = previewDraft(lines, { ipiFree: isIpiFreeTopRules(sales.orderTops?.rules, input.topCode ?? sales.orderTops?.defaultTopCode ?? null) });
  if (!preview.valid) return null;
  return minimumOrderOutcome(
    checkMinimumOrder({
      total: preview.ipi.grandTotalEstimated,
      negotiationMinimum: sales.negotiationTypes.find((type) => type.code === input.negotiationTypeCode)?.minimumOrderValue ?? null,
      negotiationAction: cached?.negotiationAction ?? "warn",
      sellerRule: cached?.rule ?? null,
    }),
  );
}
