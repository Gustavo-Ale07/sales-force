/**
 * Minimum order value (owner 2026-12-10), one rule for site, app and server. Independent sources, all of which must be
 * reached: the negotiation type (the ERP's minimum sale), the seller rule and the place rule (the customer's city, else
 * state) kept in the Force. The compared total is the one Sankhya uses for its own
 * minimum sale: the note value, i.e. net items (after discount) plus IPI; the Force sends no freight amount.
 */
import { compareDecimalStrings, type DecimalString } from './money.js';

export type MinimumOrderAction = 'block' | 'warn';
export type MinimumOrderSource = 'negotiation' | 'seller' | 'city' | 'state';

export interface SellerMinimumOrderRule {
  readonly minimumValue: DecimalString;
  readonly action: MinimumOrderAction;
}

/** A rule for the customers of one state (`city` null) or of one city of it. */
export interface PlaceMinimumOrderRule extends SellerMinimumOrderRule {
  readonly state: string;
  readonly city: string | null;
}

export interface CustomerPlace {
  readonly state: string | null;
  readonly city: string | null;
}

const placeKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toUpperCase();

/** The rule of the customer's city; without one, the rule of the state; without either, no regional minimum. */
export function placeRuleOf(rules: readonly PlaceMinimumOrderRule[], place: CustomerPlace | null): PlaceMinimumOrderRule | null {
  if (place === null || place.state === null) return null;
  const state = placeKey(place.state);
  const inState = rules.filter((rule) => placeKey(rule.state) === state);
  const city = place.city === null ? null : placeKey(place.city);
  return inState.find((rule) => rule.city !== null && placeKey(rule.city) === city) ?? inState.find((rule) => rule.city === null) ?? null;
}

export interface MinimumOrderIssue {
  readonly source: MinimumOrderSource;
  readonly minimumValue: DecimalString;
  readonly action: MinimumOrderAction;
  readonly message: string;
}

export interface MinimumOrderInput {
  /** Net items plus estimated IPI. */
  readonly total: DecimalString;
  /** Minimum of the chosen negotiation type; null when it has none. */
  readonly negotiationMinimum: DecimalString | null;
  /** What the Force does when the negotiation minimum is not reached. */
  readonly negotiationAction: MinimumOrderAction;
  /** The seller's own rule, else the "Todos os representantes" rule; null when neither exists. */
  readonly sellerRule: SellerMinimumOrderRule | null;
  /** The city or state rule of the customer of the order (`placeRuleOf`). */
  readonly placeRule?: PlaceMinimumOrderRule | null;
}

/** "2500" / "2500.5" -> "R$ 2.500,50", without locale APIs (identical on every runtime). */
export function formatMinimumValue(value: DecimalString): string {
  const [whole = '0', fraction = ''] = value.split('.');
  return `R$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${`${fraction}00`.slice(0, 2)}`;
}

const titled = (name: string): string =>
  placeKey(name)
    .toLowerCase()
    .replace(/(^|[ '-])(\S)/g, (_, before: string, letter: string) => `${before}${letter.toUpperCase()}`)
    .replace(/ (D[aeo]s?|E) /g, (word) => word.toLowerCase());

/** Says which minimum was not reached and its value. */
export function minimumOrderMessage(source: MinimumOrderSource, minimumValue: DecimalString, place?: { readonly state: string; readonly city: string | null }): string {
  const of = {
    negotiation: 'para esta negociação',
    seller: 'do representante',
    city: `para a cidade de ${titled(place?.city ?? '')}/${place?.state ?? ''}`,
    state: `para o estado ${place?.state ?? ''}`,
  }[source];
  return `Pedido mínimo de ${formatMinimumValue(minimumValue)} ${of}.`;
}

/** Every minimum the total does not reach (reaching it exactly is enough). */
export function checkMinimumOrder(input: MinimumOrderInput): readonly MinimumOrderIssue[] {
  const issues: MinimumOrderIssue[] = [];
  const add = (source: MinimumOrderSource, minimumValue: DecimalString | null, action: MinimumOrderAction, place?: PlaceMinimumOrderRule): void => {
    if (minimumValue === null || compareDecimalStrings(input.total, minimumValue) >= 0) return;
    issues.push({ source, minimumValue, action, message: minimumOrderMessage(source, minimumValue, place) });
  };
  add('negotiation', input.negotiationMinimum, input.negotiationAction);
  add('seller', input.sellerRule?.minimumValue ?? null, input.sellerRule?.action ?? 'warn');
  const place = input.placeRule ?? null;
  if (place !== null) add(place.city === null ? 'state' : 'city', place.minimumValue, place.action, place);
  return issues;
}

/** The text of the blocking (or, when none blocks, of the warning) issues; null when the order reaches every minimum. */
export function minimumOrderOutcome(issues: readonly MinimumOrderIssue[]): { readonly action: MinimumOrderAction; readonly message: string } | null {
  if (issues.length === 0) return null;
  const blocking = issues.filter((issue) => issue.action === 'block');
  const shown = blocking.length > 0 ? blocking : issues;
  return { action: blocking.length > 0 ? 'block' : 'warn', message: shown.map((issue) => issue.message).join(' ') };
}

/**
 * A negotiation type with a minimum can only be chosen once the order reaches it (owner 2026-12-10). The text shown beside the
 * disabled option, or null when it can be chosen. It never unselects: what happens to a chosen one is the warn/block setting.
 */
export function negotiationLockHint(total: DecimalString, minimum: DecimalString | null): string | null {
  return minimum === null || compareDecimalStrings(total, minimum) >= 0 ? null : `a partir de ${formatMinimumValue(minimum)}`;
}
