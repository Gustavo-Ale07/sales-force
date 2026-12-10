import { checkMinimumOrder, isIpiFreeTopRules, minimumOrderOutcome, negotiationLockHint, placeRuleOf, type CustomerPlace, type MinimumOrderAction, type PlaceMinimumOrderRule, type SellerMinimumOrderRule } from "@salesforce/domain";
import { ApiRequestError } from "./api";
import { previewDraft, type EditorLine } from "./order-draft";
import type { CustomerRepository, OrderEntryConfiguration } from "./ports";

/** What the device keeps of `GET /minimum-order/mine`. Without it only the negotiation minimum applies, as a warning. */
export interface CachedMinimumOrder {
  readonly negotiationAction: MinimumOrderAction;
  readonly rule: SellerMinimumOrderRule | null;
  readonly places?: readonly PlaceMinimumOrderRule[];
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
  /** City and state of the customer, from the device copy; unknown = no regional rule here (the server still checks). */
  readonly place?: CustomerPlace | null;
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
      placeRule: placeRuleOf(cached?.places ?? [], input.place ?? null),
    }),
  );
}

/** The negotiation types as picker options: below its minimum a type is listed, disabled, with the value. Sellers only. */
export function negotiationOptions(input: {
  readonly types: OrderEntryConfiguration["sales"]["negotiationTypes"];
  readonly lines: readonly EditorLine[];
  readonly topCode: number | null;
  readonly sales: OrderEntryConfiguration["sales"];
  readonly isSeller: boolean;
}): readonly { readonly code: number; readonly label: string; readonly disabled?: boolean; readonly hint?: string }[] {
  const { types, lines, sales } = input;
  const preview = input.isSeller ? previewDraft(lines, { ipiFree: isIpiFreeTopRules(sales.orderTops?.rules, input.topCode ?? sales.orderTops?.defaultTopCode ?? null) }) : null;
  return types.map((type) => {
    const hint = preview === null || !preview.valid ? null : negotiationLockHint(lines.length === 0 ? "0" : preview.ipi.grandTotalEstimated, type.minimumOrderValue ?? null);
    return { code: type.code, label: type.label, ...(hint === null ? {} : { disabled: true, hint }) };
  });
}

/** Where the customer is, as stored on this device; null when it is not there (or there is no local copy). */
export async function placeOfCustomer(customers: Pick<CustomerRepository, "cached"> | undefined, customerCode: number): Promise<CustomerPlace | null> {
  try {
    const found = customers?.cached === undefined ? null : await customers.cached(customerCode);
    const registry = (found as { registry?: { city: string | null; state: string | null } } | null)?.registry;
    return registry === undefined ? null : { city: registry.city, state: registry.state };
  } catch {
    return null;
  }
}
