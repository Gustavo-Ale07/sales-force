/**
 * Minimum order value (owner 2026-12-10), one rule for site, app and server. Two independent sources: the negotiation type
 * (Sankhya `TGFTPV.VENDAMIN`) and the seller rule kept in the Force. The compared total is the one Sankhya uses for its own
 * minimum sale: the note value, i.e. net items (after discount) plus IPI; the Force sends no freight amount.
 */
import { compareDecimalStrings, type DecimalString } from './money.js';

export type MinimumOrderAction = 'block' | 'warn';
export type MinimumOrderSource = 'negotiation' | 'seller';

export interface SellerMinimumOrderRule {
  readonly minimumValue: DecimalString;
  readonly action: MinimumOrderAction;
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
}

/** "2500" / "2500.5" -> "R$ 2.500,50", without locale APIs (identical on every runtime). */
export function formatMinimumValue(value: DecimalString): string {
  const [whole = '0', fraction = ''] = value.split('.');
  return `R$ ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${`${fraction}00`.slice(0, 2)}`;
}

export function minimumOrderMessage(source: MinimumOrderSource, minimumValue: DecimalString): string {
  const suffix = source === 'negotiation' ? ' para esta negociação' : '';
  return `Pedido mínimo de ${formatMinimumValue(minimumValue)}${suffix}.`;
}

/** Every minimum the total does not reach (reaching it exactly is enough). */
export function checkMinimumOrder(input: MinimumOrderInput): readonly MinimumOrderIssue[] {
  const issues: MinimumOrderIssue[] = [];
  const add = (source: MinimumOrderSource, minimumValue: DecimalString | null, action: MinimumOrderAction): void => {
    if (minimumValue === null || compareDecimalStrings(input.total, minimumValue) >= 0) return;
    issues.push({ source, minimumValue, action, message: minimumOrderMessage(source, minimumValue) });
  };
  add('negotiation', input.negotiationMinimum, input.negotiationAction);
  add('seller', input.sellerRule?.minimumValue ?? null, input.sellerRule?.action ?? 'warn');
  return issues;
}

/** The text of the blocking (or, when none blocks, of the warning) issues; null when the order reaches every minimum. */
export function minimumOrderOutcome(issues: readonly MinimumOrderIssue[]): { readonly action: MinimumOrderAction; readonly message: string } | null {
  if (issues.length === 0) return null;
  const blocking = issues.filter((issue) => issue.action === 'block');
  const shown = blocking.length > 0 ? blocking : issues;
  return { action: blocking.length > 0 ? 'block' : 'warn', message: shown.map((issue) => issue.message).join(' ') };
}
