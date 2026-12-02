import { describe, expect, it } from 'vitest';
import { decideReconfirm, type ReconfirmFacts } from '../src/order-reconfirm.js';

const released = (cascadeSequence: number, event = 44) => ({ event, cascadeSequence, released: true, reproved: false });
const base: ReconfirmFacts = {
  enabled: true,
  isQuotation: false,
  statusNota: 'A',
  pendingReleaseCount: 0,
  hasReprovedRelease: false,
  releaseLines: [released(1), released(2)],
  lastReconfirmKey: null,
};

describe('decideReconfirm (PROD-GL-6 complement: confirm again once every release of the sent order is approved)', () => {
  it('asks to confirm again when every release is approved and the note is still not confirmed', () => {
    const decision = decideReconfirm(base);
    expect(decision.action).toBe('reconfirm');
  });

  it('asks once per release cycle: the same approved lines never repeat', () => {
    const first = decideReconfirm(base);
    if (first.action !== 'reconfirm') throw new Error('expected reconfirm');
    expect(decideReconfirm({ ...base, lastReconfirmKey: first.key })).toEqual({ action: 'none', reason: 'already_reconfirmed' });
  });

  it('a new cycle (another level approved later) asks again', () => {
    const first = decideReconfirm(base);
    if (first.action !== 'reconfirm') throw new Error('expected reconfirm');
    const next = decideReconfirm({ ...base, releaseLines: [released(1), released(2), released(3)], lastReconfirmKey: first.key });
    expect(next.action).toBe('reconfirm');
    expect(next.action === 'reconfirm' && next.key).not.toBe(first.key);
  });

  it('the key does not depend on the order the lines are read', () => {
    const a = decideReconfirm(base);
    const b = decideReconfirm({ ...base, releaseLines: [released(2), released(1)] });
    expect(a).toEqual(b);
  });

  it('waits while any release is still pending', () => {
    expect(decideReconfirm({ ...base, pendingReleaseCount: 1 })).toEqual({ action: 'none', reason: 'release_pending' });
    expect(decideReconfirm({ ...base, releaseLines: [released(1), { event: 44, cascadeSequence: 2, released: false, reproved: false }] })).toEqual({ action: 'none', reason: 'release_pending' });
  });

  it('never confirms a denied release', () => {
    expect(decideReconfirm({ ...base, hasReprovedRelease: true })).toEqual({ action: 'none', reason: 'release_denied' });
    expect(decideReconfirm({ ...base, releaseLines: [released(1), { event: 44, cascadeSequence: 2, released: true, reproved: true }] })).toEqual({ action: 'none', reason: 'release_denied' });
  });

  it('does nothing when the note is already confirmed', () => {
    expect(decideReconfirm({ ...base, statusNota: 'L' })).toEqual({ action: 'none', reason: 'not_unconfirmed' });
    expect(decideReconfirm({ ...base, statusNota: null })).toEqual({ action: 'none', reason: 'not_unconfirmed' });
  });

  it('does nothing when the Force never opened a release (no release line: it was never confirmed by the Force)', () => {
    expect(decideReconfirm({ ...base, releaseLines: [] })).toEqual({ action: 'none', reason: 'no_release_cycle' });
    expect(decideReconfirm({ ...base, releaseLines: undefined })).toEqual({ action: 'none', reason: 'no_release_cycle' });
    expect(decideReconfirm({ ...base, releaseLines: [released(1, 12)] })).toEqual({ action: 'none', reason: 'no_release_cycle' });
  });

  it('does nothing when the installation does not confirm after include, and never for a quotation', () => {
    expect(decideReconfirm({ ...base, enabled: false })).toEqual({ action: 'none', reason: 'disabled' });
    expect(decideReconfirm({ ...base, isQuotation: true })).toEqual({ action: 'none', reason: 'quotation' });
  });
});
