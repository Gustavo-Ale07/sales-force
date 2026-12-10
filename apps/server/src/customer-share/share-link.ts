import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ShareLinkState, ShareLinkView } from '@salesforce/contracts';

/** The parts of a link row the state and the view depend on (kept apart from the Drizzle row type). */
export interface ShareLinkFacts {
  readonly id: string;
  readonly customerCode: number;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly openedAt: Date | null;
  readonly usedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly orderId: string | null;
}

/** 32 CSPRNG bytes in base64url without padding: 43 characters (256 bits). Shown once; only its hash is stored. */
export function newShareToken(random: (size: number) => Buffer = randomBytes): string {
  return random(32).toString('base64url');
}

/** SHA-256 of the token as lower-case hex (what `customer_share_link.token_hash` stores). */
export function hashShareToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Constant-time equality of two hex hashes of the same length. */
export function sameHash(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Derived, never stored: an answered link stays answered; revoked beats expired; opened only while still open. */
export function shareLinkState(link: ShareLinkFacts, now: Date): ShareLinkState {
  if (link.usedAt !== null) return 'answered';
  if (link.revokedAt !== null) return 'revoked';
  if (link.expiresAt.getTime() <= now.getTime()) return 'expired';
  return link.openedAt !== null ? 'opened' : 'generated';
}

/** A link the customer can still use: not answered, not revoked, not expired. */
export function isShareLinkUsable(link: ShareLinkFacts, now: Date): boolean {
  const state = shareLinkState(link, now);
  return state === 'generated' || state === 'opened';
}

export function toShareLinkView(link: ShareLinkFacts, now: Date): ShareLinkView {
  return {
    id: link.id,
    customerCode: link.customerCode,
    state: shareLinkState(link, now),
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt.toISOString(),
    openedAt: link.openedAt === null ? null : link.openedAt.toISOString(),
    usedAt: link.usedAt === null ? null : link.usedAt.toISOString(),
    revokedAt: link.revokedAt === null ? null : link.revokedAt.toISOString(),
    orderId: link.orderId,
  };
}

const ISSUE_TEXT: Readonly<Record<string, string>> = {
  invalid_quantity: 'quantidade inválida',
  invalid_quantity_step: 'quantidade fora do pacote fechado',
  quantity_above_ceiling: 'quantidade acima do máximo permitido',
  duplicate_product: 'produto repetido',
  product_unknown: 'produto indisponível',
  product_not_sellable: 'produto indisponível',
  product_without_mobility: 'produto indisponível',
  product_without_price: 'produto sem preço',
};

/** Draft-builder issue (`items[n].field`) to the public shape: path `items[n]` and a message naming the item. */
export function toShareIssue(issue: { readonly path: string; readonly code: string; readonly message?: string }): { path: string; code: string; message: string } {
  // The minimum order message is the owner's text with the value: shown as it is.
  if (issue.code === 'minimum_order' && issue.message !== undefined) return { path: issue.path, code: issue.code, message: issue.message };
  const match = /^items\[(\d+)\]/.exec(issue.path);
  const index = match?.[1] === undefined ? null : Number(match[1]);
  const text = ISSUE_TEXT[issue.code] ?? 'item inválido';
  return index === null
    ? { path: issue.path, code: issue.code, message: text }
    : { path: `items[${index}]`, code: issue.code, message: `Item ${index + 1}: ${text}` };
}
