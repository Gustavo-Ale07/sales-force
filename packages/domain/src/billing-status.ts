import type { ErpReleaseState } from './erp-release.js';

/**
 * Billing (faturamento) status of an order already included in the ERP. Pure: it maps FACTS read by the integration
 * layer; it knows no Sankhya table. NEEDS VALIDATION in the Sandbox (docs/sankhya-spike.md, billing block).
 *
 * Precedence, first match wins: cancelled > denied > awaiting_release > invoiced > awaiting_billing > sent.
 * `sent` = the note exists and was NOT confirmed (STATUSNOTA 'A') with no pending release: "Enviado (sem confirmação)".
 * A note that fits no state (e.g. confirmed, nothing pending, no sale note) has no billing state (`null`).
 */
export type ErpBillingState = 'cancelled' | 'denied' | 'awaiting_release' | 'invoiced' | 'awaiting_billing' | 'sent';

export const ERP_BILLING_STATES: readonly ErpBillingState[] = ['cancelled', 'denied', 'awaiting_release', 'invoiced', 'awaiting_billing', 'sent'];

export interface ErpBillingFacts {
  /** The note is gone from the ERP order header and was found in the cancellation tables. A missing note alone is NOT a cancellation. */
  readonly cancelled: boolean;
  readonly releaseState: ErpReleaseState | null;
  /** A released sale note (sale movement type, released status) exists with a link to this order. */
  readonly invoiced: boolean;
  /** STATUSNOTA of the order note ('A' not confirmed, 'L' confirmed). */
  readonly statusNota: string | null;
  /** PENDENTE of the order note. */
  readonly pending: string | null;
}

export function billingStateOf(facts: ErpBillingFacts): ErpBillingState | null {
  if (facts.cancelled) return 'cancelled';
  if (facts.releaseState === 'denied') return 'denied';
  if (facts.releaseState === 'awaiting') return 'awaiting_release';
  if (facts.invoiced) return 'invoiced';
  if (facts.statusNota === 'L' && facts.pending === 'S') return 'awaiting_billing';
  if (facts.statusNota === 'A') return 'sent';
  return null;
}

/** Nothing more changes: stop reading (cancelled, or invoiced). */
export function isFinalBillingState(state: ErpBillingState | null): boolean {
  return state === 'cancelled' || state === 'invoiced';
}

export interface BillingItemFacts {
  /** QTDNEG as a decimal string. */
  readonly ordered: string;
  /** QTDENTREGUE as a decimal string. */
  readonly delivered: string;
  /** PENDENTE of the item. */
  readonly pending: string | null;
}

export interface BillingItemQuantities {
  readonly invoiced: string;
  /** QTDNEG − QTDENTREGUE when the item is no longer pending (PENDENTE = 'N'); '0' otherwise. */
  readonly cut: string;
}

const SCALE = 6;

function toUnits(text: string): bigint | null {
  const match = /^(-?)(\d+)(?:[.,](\d+))?$/.exec(text.trim());
  if (match === null) return null;
  const fraction = (match[3] ?? '').slice(0, SCALE).padEnd(SCALE, '0');
  const units = BigInt(match[2] + fraction);
  return match[1] === '-' ? -units : units;
}

function fromUnits(units: bigint): string {
  const negative = units < 0n;
  const digits = (negative ? -units : units).toString().padStart(SCALE + 1, '0');
  const whole = digits.slice(0, -SCALE);
  const fraction = digits.slice(-SCALE).replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole}${fraction === '' ? '' : `.${fraction}`}`;
}

export interface UnbilledOrderLine {
  readonly lineNo: number;
  readonly productCode: number;
  readonly description: string;
  /** Ordered quantity, decimal string. */
  readonly quantity: string;
}

export interface UnbilledBillingItem {
  readonly sequence: number;
  readonly productCode: number;
  readonly invoiced: string;
}

export interface UnbilledProduct {
  readonly productCode: number;
  readonly description: string;
  /** Ordered minus invoiced, decimal string, always above zero. */
  readonly quantity: string;
}

/**
 * Products (and the quantity) of an order that were NOT invoiced. A line is matched to the billing item with the same
 * sequence (the ERP item sequence follows the line number) and the same product; a line with no such item is matched, in
 * order, with an unused billing item of the same product; no match = nothing invoiced for that line. Cut and pending
 * quantities both count as not invoiced. Exact decimals; lines fully invoiced do not appear. Call it only once the order
 * has an invoice reading: without billing items every line is reported as not invoiced.
 */
export function unbilledProducts(lines: readonly UnbilledOrderLine[], items: readonly UnbilledBillingItem[]): UnbilledProduct[] {
  const used = new Set<number>();
  const ordered = [...lines].sort((a, b) => a.lineNo - b.lineNo);
  const result: UnbilledProduct[] = [];
  const bySequence = new Map(items.map((item, index) => [`${item.sequence}:${item.productCode}`, index]));
  for (const line of ordered) {
    let index = bySequence.get(`${line.lineNo}:${line.productCode}`);
    if (index === undefined || used.has(index)) {
      index = items.findIndex((item, position) => !used.has(position) && item.productCode === line.productCode);
      if (index < 0) index = undefined;
    }
    let invoiced = 0n;
    if (index !== undefined) {
      used.add(index);
      invoiced = toUnits(items[index]?.invoiced ?? '0') ?? 0n;
    }
    const total = toUnits(line.quantity);
    if (total === null) continue;
    const rest = total - invoiced;
    if (rest > 0n) result.push({ productCode: line.productCode, description: line.description, quantity: fromUnits(rest) });
  }
  return result;
}

/** Per item: invoiced = QTDENTREGUE; cut = QTDNEG − QTDENTREGUE when PENDENTE = 'N' (never QTDFAT/QTDCONFERIDA). Exact decimals. */
export function billingItemQuantities(item: BillingItemFacts): BillingItemQuantities {
  const ordered = toUnits(item.ordered);
  const delivered = toUnits(item.delivered);
  if (ordered === null || delivered === null) return { invoiced: '0', cut: '0' };
  const cut = item.pending === 'N' && ordered > delivered ? ordered - delivered : 0n;
  return { invoiced: fromUnits(delivered), cut: fromUnits(cut) };
}
