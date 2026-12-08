/**
 * PROD-GL-6 complement (owner 2026-12-02): after the Force includes and confirms an order, the ERP may open a release (event 44).
 * Once every release of the order is approved and the note is still not confirmed, the Force confirms it again, once per release
 * cycle. A new release (another level or event) is the normal path and is waited for; a denied release is never confirmed.
 * Pure and deterministic: the caller supplies the facts and stores the returned key to avoid repeating a cycle.
 */
import { RELEASE_LEVEL_EVENT, type ReleaseLine } from './release-level.js';

export interface ReconfirmFacts {
  /** `erp.confirmAfterInclude` of the installation. */
  readonly enabled: boolean;
  readonly isQuotation: boolean;
  /** ERP note status: 'L' = confirmed. */
  readonly statusNota: string | null;
  /** Release lines of the note that are not decided yet. */
  readonly pendingReleaseCount: number;
  readonly hasReprovedRelease: boolean;
  /** Every release line of the note; absent = not read. */
  readonly releaseLines: readonly ReleaseLine[] | undefined;
  /** Key of the last cycle already confirmed again for this order (null = none). */
  readonly lastReconfirmKey: string | null;
}

export type ReconfirmReason =
  | 'disabled'
  | 'quotation'
  | 'not_unconfirmed'
  | 'no_release_cycle'
  | 'release_pending'
  | 'release_denied'
  | 'already_reconfirmed';

export type ReconfirmDecision = { readonly action: 'reconfirm'; readonly key: string } | { readonly action: 'none'; readonly reason: ReconfirmReason };

/** Stable identity of a release cycle: the approved event 44 lines (level numbers), independent of reading order. */
export function reconfirmKeyOf(lines: readonly ReleaseLine[]): string {
  return lines
    .filter((line) => line.event === RELEASE_LEVEL_EVENT && line.released)
    .map((line) => `${line.event}:${line.cascadeSequence ?? 'x'}`)
    .sort()
    .join(',');
}

export function decideReconfirm(facts: ReconfirmFacts): ReconfirmDecision {
  if (!facts.enabled) return { action: 'none', reason: 'disabled' };
  if (facts.isQuotation) return { action: 'none', reason: 'quotation' };
  if (facts.statusNota === null || facts.statusNota === 'L') return { action: 'none', reason: 'not_unconfirmed' };
  const lines = facts.releaseLines;
  if (lines === undefined || !lines.some((line) => line.event === RELEASE_LEVEL_EVENT)) return { action: 'none', reason: 'no_release_cycle' };
  if (facts.hasReprovedRelease || lines.some((line) => line.reproved)) return { action: 'none', reason: 'release_denied' };
  if (facts.pendingReleaseCount > 0 || lines.some((line) => !line.released)) return { action: 'none', reason: 'release_pending' };
  const key = reconfirmKeyOf(lines);
  if (facts.lastReconfirmKey === key) return { action: 'none', reason: 'already_reconfirmed' };
  return { action: 'reconfirm', key };
}
