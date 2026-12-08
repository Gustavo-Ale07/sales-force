import { isValidSellerCode } from './scope.js';

/**
 * Eligibility of a verified ERP user to get a `seller` Force account from the OFFICIAL user -> seller relation (CFG-2).
 * Deterministic and free of infrastructure (P-14): the caller reads the facts, this function only decides. It never
 * matches by name, e-mail or any other coincidence of codes: the only inputs are the stable ERP user code and what the
 * ERP itself says about that user and its seller.
 */

export type DirectoryRefusal =
  /** The directory identity is not the decimal ERP user code. */
  | 'invalid_identity'
  /** The mirror of the relation was never synchronized, or is older than the accepted age: no link is improvised. */
  | 'directory_stale'
  /** The user is not in the mirror (removed from the ERP, or not yet synchronized). */
  | 'user_missing'
  /** The ERP says the user is blocked (AUTH-6 hook; only ever raised from a fresh mirror and a validated blocking field). */
  | 'user_blocked'
  /** The user has no seller in the ERP. Valid credentials, no commercial access. */
  | 'no_seller'
  /** The seller is missing from the mirror, inactive or deleted in the ERP. */
  | 'seller_inactive'
  /** More than one ERP user claims the same seller: which one is the seller is not provable. */
  | 'seller_ambiguous'
  /** Another Force account already holds a link to that seller (never stolen, never duplicated). */
  | 'seller_claimed'
  /** No current installation configuration to record the link against. */
  | 'no_configuration'
  /** Another account holds this handle or identity (concurrent creation or a local account in the way). */
  | 'conflict';

export interface DirectoryFacts {
  /** `null` = the user is not in the mirror (or soft-deleted). */
  readonly user: { readonly sellerCode: number | null } | null;
  readonly sellerActive: boolean;
  /**
   * Whether the ERP blocks the user (AUTH-6 addendum). `null`/omitted = unknown: the blocking field of the ERP user is NOT validated yet
   * (NEEDS VALIDATION), so unknown never blocks. Only an explicit `true` on a fresh mirror refuses.
   */
  readonly userBlocked?: boolean | null;
  /** Other non-deleted ERP users whose seller is this seller. */
  readonly otherUsersOfSeller: number;
  /** Other Force accounts (not the one being decided for) linked to this seller. */
  readonly otherAccountsOfSeller: number;
  /** Age of the last successful mirror of the relation, or `null` when it never succeeded. */
  readonly mirrorAgeMs: number | null;
}

export type DirectoryDecision =
  | { readonly ok: true; readonly sellerCode: number }
  | { readonly ok: false; readonly refusal: DirectoryRefusal };

export interface DirectoryAccessFacts extends Omit<DirectoryFacts, 'user'> {
  /** `null` = the user is not in the mirror (or soft-deleted). `groupCode` is the ERP user group (null when unknown). */
  readonly user: { readonly sellerCode: number | null; readonly groupCode: number | null } | null;
  /** The ERP group whose members are managers (installation configuration); `null` = no manager group configured. */
  readonly managerGroupCode: number | null;
}

export type DirectoryAccessDecision =
  | { readonly ok: true; readonly role: 'manager' | 'seller'; readonly sellerCode: number | null }
  | { readonly ok: false; readonly refusal: DirectoryRefusal };

/**
 * Role of a verified ERP user, read from the ERP itself at every login (owner ruling 2026-12-02): a member of the manager group is a
 * `manager` (linked to its seller only when that seller is valid, active and unclaimed; never required); any other user needs an
 * active, unambiguous, unclaimed seller and is a `seller`; a user with neither gets nothing (`no_seller`). Staleness, missing user and
 * a blocked user refuse first, exactly as for sellers.
 */
export function decideDirectoryAccess(facts: DirectoryAccessFacts, maxMirrorAgeMs: number): DirectoryAccessDecision {
  const isManager = facts.managerGroupCode !== null && facts.user?.groupCode === facts.managerGroupCode;
  if (!isManager) {
    const seller = decideDirectorySeller({ ...facts, user: facts.user === null ? null : { sellerCode: facts.user.sellerCode } }, maxMirrorAgeMs);
    return seller.ok ? { ok: true, role: 'seller', sellerCode: seller.sellerCode } : seller;
  }
  if (facts.mirrorAgeMs === null || facts.mirrorAgeMs > maxMirrorAgeMs) return { ok: false, refusal: 'directory_stale' };
  if (facts.user === null) return { ok: false, refusal: 'user_missing' };
  if (facts.userBlocked === true) return { ok: false, refusal: 'user_blocked' };
  const sellerCode = facts.user.sellerCode;
  const linkable = isValidSellerCode(sellerCode) && facts.sellerActive && facts.otherUsersOfSeller === 0 && facts.otherAccountsOfSeller === 0;
  return { ok: true, role: 'manager', sellerCode: linkable ? sellerCode : null };
}

/** The ERP user code as the identity carries it: a plain positive decimal that fits a 32-bit integer. */
export function parseDirectoryUserCode(externalUserId: string): number | null {
  if (!/^[1-9]\d{0,9}$/.test(externalUserId)) return null;
  const code = Number(externalUserId);
  return code <= 2_147_483_647 ? code : null;
}

export function decideDirectorySeller(facts: DirectoryFacts, maxMirrorAgeMs: number): DirectoryDecision {
  if (facts.mirrorAgeMs === null || facts.mirrorAgeMs > maxMirrorAgeMs) return { ok: false, refusal: 'directory_stale' };
  if (facts.user === null) return { ok: false, refusal: 'user_missing' };
  if (facts.userBlocked === true) return { ok: false, refusal: 'user_blocked' };
  const sellerCode = facts.user.sellerCode;
  if (!isValidSellerCode(sellerCode)) return { ok: false, refusal: 'no_seller' };
  if (!facts.sellerActive) return { ok: false, refusal: 'seller_inactive' };
  if (facts.otherUsersOfSeller > 0) return { ok: false, refusal: 'seller_ambiguous' };
  if (facts.otherAccountsOfSeller > 0) return { ok: false, refusal: 'seller_claimed' };
  return { ok: true, sellerCode };
}
