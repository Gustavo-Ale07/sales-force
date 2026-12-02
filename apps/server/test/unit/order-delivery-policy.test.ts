import { SankhyaGatewayError } from '@salesforce/sankhya';
import { describe, expect, it } from 'vitest';
import {
  AUTH_RETRY_DELAY_MS,
  MAX_DELIVERY_ATTEMPTS,
  withJitter,
  backoffMs,
  decideFailure,
  type FailureFacts,
} from '../../src/integration/order-delivery.policy.js';

const err = (kind: ConstructorParameters<typeof SankhyaGatewayError>[0], retryAfterMs?: number) =>
  new SankhyaGatewayError(kind, { code: `c_${kind}`, message: 'x', ...(retryAfterMs === undefined ? {} : { retryAfterMs }) });

const facts = (over: Partial<FailureFacts> = {}): FailureFacts => ({
  phase: 'include',
  attemptCount: 1,
  mayExist: false,
  hasErpNumber: false,
  ...over,
});

describe('backoffMs (D-2)', () => {
  it('doubles from 30 s and is capped at 15 min', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(backoffMs)).toEqual([30_000, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000]);
  });
});

describe('decideFailure', () => {
  it.each(['validation', 'permanent'] as const)('%s at include is final: rejected, never retried', (kind) => {
    expect(decideFailure(err(kind), facts())).toEqual({ kind: 'reject', errorClass: kind, errorCode: `c_${kind}` });
  });

  it('a refusal at include stays final even after an earlier ambiguous attempt (origin check proved absence)', () => {
    expect(decideFailure(err('validation'), facts({ mayExist: true })).kind).toBe('reject');
  });

  it('K2: several ERP notes with the same origin id reject the delivery (ambiguous_origin), never park or retry it', () => {
    const ambiguous = new SankhyaGatewayError('permanent', { code: 'ambiguous_origin', message: 'x' });
    for (const phase of ['verify', 'include'] as const) {
      expect(decideFailure(ambiguous, facts({ phase, mayExist: true }))).toMatchObject({ kind: 'reject', errorCode: 'ambiguous_origin' });
    }
  });

  it('a permanent failure while verifying a possibly-sent order parks it instead of rejecting a real order', () => {
    expect(decideFailure(err('permanent'), facts({ phase: 'verify', mayExist: true })).kind).toBe('park');
    expect(decideFailure(err('permanent'), facts({ phase: 'verify', mayExist: false })).kind).toBe('reject');
  });

  it('a refusal at confirmation or reread parks: the order exists in the ERP', () => {
    for (const phase of ['verify', 'reread', 'confirm'] as const) {
      expect(decideFailure(err('validation'), facts({ phase, mayExist: true, hasErpNumber: true })).kind).toBe('park');
    }
  });

  it('a timeout or 5xx at confirmation retries only the confirmation (unknown, backoff); after the last attempt it parks, never rejects', () => {
    expect(decideFailure(err('temporary'), facts({ phase: 'confirm', mayExist: true, hasErpNumber: true, attemptCount: 2 }))).toMatchObject({
      kind: 'retry',
      status: 'unknown',
    });
    expect(decideFailure(err('unavailable'), facts({ phase: 'confirm', mayExist: true, hasErpNumber: true, attemptCount: MAX_DELIVERY_ATTEMPTS })).kind).toBe('park');
  });

  it('PROD-GL-5: a repeated auth failure at include (nothing created) is rejected with a clear permission error', () => {
    expect(decideFailure(err('auth'), facts({ phase: 'include', attemptCount: 2, mayExist: false, hasErpNumber: false }))).toEqual({
      kind: 'reject',
      errorClass: 'auth',
      errorCode: 'erp_permission_denied',
    });
    expect(decideFailure(err('auth'), facts({ phase: 'include', attemptCount: 1 }))).toMatchObject({ kind: 'retry' });
    expect(decideFailure(err('auth'), facts({ phase: 'include', attemptCount: 5, hasErpNumber: true }))).toMatchObject({ kind: 'retry' });
  });

  it('auth retries slowly without consuming an attempt', () => {
    expect(decideFailure(err('auth'), facts({ attemptCount: 1 }))).toEqual({
      kind: 'retry',
      status: 'pending',
      delayMs: AUTH_RETRY_DELAY_MS,
      consumesAttempt: false,
      errorClass: 'auth',
      errorCode: 'c_auth',
    });
    expect(decideFailure(err('auth'), facts({ mayExist: true }))).toMatchObject({ status: 'unknown' });
  });

  it.each(['unavailable', 'temporary'] as const)('%s at include is ambiguous: unknown, backoff, re-verify by origin', (kind) => {
    expect(decideFailure(err(kind), facts({ attemptCount: 2 }))).toMatchObject({
      kind: 'retry',
      status: 'unknown',
      delayMs: 60_000,
      consumesAttempt: true,
    });
  });

  it('a temporary failure while only verifying keeps the row pending (nothing was sent)', () => {
    expect(decideFailure(err('unavailable'), facts({ phase: 'verify' }))).toMatchObject({ kind: 'retry', status: 'pending' });
    expect(decideFailure(err('unavailable'), facts({ phase: 'verify', mayExist: true }))).toMatchObject({ kind: 'retry', status: 'unknown' });
  });

  it('rate limit honors Retry-After when longer than the backoff and keeps an unsent row pending', () => {
    expect(decideFailure(err('rate_limit', 120_000), facts())).toMatchObject({ kind: 'retry', status: 'pending', delayMs: 120_000 });
    expect(decideFailure(err('rate_limit', 1_000), facts())).toMatchObject({ delayMs: 30_000 });
  });

  it('a temporary failure is never a definitive error: after the attempt budget it keeps waiting at the slowest cadence', () => {
    for (const kind of ['temporary', 'unavailable', 'rate_limit'] as const) {
      const outcome = decideFailure(err(kind), facts({ attemptCount: MAX_DELIVERY_ATTEMPTS + 20 }));
      expect(outcome).toMatchObject({ kind: 'retry', consumesAttempt: false });
    }
  });

  it('an unclassified error still gives up after the attempt budget (class "exhausted")', () => {
    expect(decideFailure(new TypeError('boom'), facts({ attemptCount: MAX_DELIVERY_ATTEMPTS }))).toMatchObject({ kind: 'reject', errorClass: 'exhausted' });
  });

  it('the retry delay gets +-20% jitter', () => {
    expect(withJitter(10_000, () => 0)).toBe(8_000);
    expect(withJitter(10_000, () => 0.5)).toBe(10_000);
    expect(withJitter(10_000, () => 1)).toBe(12_000);
  });

  it('exhausted attempts when the ERP number is known park it, never calling an included order a failed send (D-4)', () => {
    expect(decideFailure(err('temporary'), facts({ phase: 'reread', attemptCount: MAX_DELIVERY_ATTEMPTS, mayExist: true, hasErpNumber: true })).kind).toBe('park');
  });

  it('an unclassified error is treated as ambiguous and retried (it may have happened after the send)', () => {
    expect(decideFailure(new TypeError('boom'), facts())).toMatchObject({ kind: 'retry', status: 'unknown', errorClass: 'unclassified' });
  });
});
