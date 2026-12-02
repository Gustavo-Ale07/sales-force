import { describe, expect, it } from 'vitest';
import { decideDirectoryAccess, decideDirectorySeller, parseDirectoryUserCode, type DirectoryFacts } from '../src/index.js';

const MAX = 2 * 60 * 60 * 1000;
const good: DirectoryFacts = { user: { sellerCode: 5 }, sellerActive: true, otherUsersOfSeller: 0, otherAccountsOfSeller: 0, mirrorAgeMs: 1000 };

describe('parseDirectoryUserCode', () => {
  it('accepts only a plain positive decimal that fits 32 bits', () => {
    expect(parseDirectoryUserCode('7')).toBe(7);
    expect(parseDirectoryUserCode('2147483647')).toBe(2_147_483_647);
    for (const bad of ['', '0', '07', '-1', '1.5', '1e3', ' 7', '7 ', 'abc', '2147483648', '99999999999']) {
      expect(parseDirectoryUserCode(bad)).toBeNull();
    }
  });
});

describe('decideDirectorySeller', () => {
  it('accepts an active, unambiguous, unclaimed seller from a fresh mirror', () => {
    expect(decideDirectorySeller(good, MAX)).toEqual({ ok: true, sellerCode: 5 });
  });

  it('refuses a never-synchronized or stale mirror first (fail closed)', () => {
    expect(decideDirectorySeller({ ...good, mirrorAgeMs: null }, MAX)).toEqual({ ok: false, refusal: 'directory_stale' });
    expect(decideDirectorySeller({ ...good, mirrorAgeMs: MAX + 1 }, MAX)).toEqual({ ok: false, refusal: 'directory_stale' });
    expect(decideDirectorySeller({ ...good, mirrorAgeMs: MAX }, MAX).ok).toBe(true);
  });

  it.each([
    ['user_missing', { user: null }],
    ['no_seller', { user: { sellerCode: null } }],
    ['no_seller', { user: { sellerCode: 0 } }],
    ['seller_inactive', { sellerActive: false }],
    ['seller_ambiguous', { otherUsersOfSeller: 1 }],
    ['seller_claimed', { otherAccountsOfSeller: 1 }],
  ] as const)('refuses with %s', (refusal, patch) => {
    expect(decideDirectorySeller({ ...good, ...patch }, MAX)).toEqual({ ok: false, refusal });
  });

  it('refuses a user the ERP reports as blocked, even when the seller relation is otherwise fine', () => {
    expect(decideDirectorySeller({ ...good, userBlocked: true }, MAX)).toEqual({ ok: false, refusal: 'user_blocked' });
  });

  it('never blocks on an unknown or false blocking fact (the ERP field is not validated yet)', () => {
    expect(decideDirectorySeller({ ...good, userBlocked: null }, MAX)).toEqual({ ok: true, sellerCode: 5 });
    expect(decideDirectorySeller({ ...good, userBlocked: false }, MAX)).toEqual({ ok: true, sellerCode: 5 });
  });

  it('lets staleness win over a blocked fact: an old mirror proves nothing', () => {
    expect(decideDirectorySeller({ ...good, userBlocked: true, mirrorAgeMs: MAX + 1 }, MAX)).toEqual({ ok: false, refusal: 'directory_stale' });
  });

  it('reports a missing user before a blocked one', () => {
    expect(decideDirectorySeller({ ...good, user: null, userBlocked: true }, MAX)).toEqual({ ok: false, refusal: 'user_missing' });
  });

  it('reports ambiguity before a claim by another account', () => {
    expect(decideDirectorySeller({ ...good, otherUsersOfSeller: 2, otherAccountsOfSeller: 1 }, MAX)).toEqual({ ok: false, refusal: 'seller_ambiguous' });
  });
});

describe('decideDirectoryAccess', () => {
  const base = { ...good, user: { sellerCode: 5, groupCode: null as number | null }, managerGroupCode: 10 as number | null };
  it('manager group member is a manager, linked to its seller only when that seller is valid, active and unclaimed', () => {
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: 5, groupCode: 10 } }, MAX)).toEqual({ ok: true, role: 'manager', sellerCode: 5 });
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: null, groupCode: 10 } }, MAX)).toEqual({ ok: true, role: 'manager', sellerCode: null });
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: 5, groupCode: 10 }, sellerActive: false }, MAX)).toEqual({ ok: true, role: 'manager', sellerCode: null });
  });
  it('any other user with an active seller is a seller; without a seller it is refused', () => {
    expect(decideDirectoryAccess(base, MAX)).toEqual({ ok: true, role: 'seller', sellerCode: 5 });
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: null, groupCode: 3 } }, MAX)).toEqual({ ok: false, refusal: 'no_seller' });
  });
  it('no configured manager group never makes a manager; stale, missing and blocked refuse first', () => {
    expect(decideDirectoryAccess({ ...base, managerGroupCode: null, user: { sellerCode: null, groupCode: 10 } }, MAX)).toEqual({ ok: false, refusal: 'no_seller' });
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: 5, groupCode: 10 }, mirrorAgeMs: null }, MAX)).toEqual({ ok: false, refusal: 'directory_stale' });
    expect(decideDirectoryAccess({ ...base, user: null }, MAX)).toEqual({ ok: false, refusal: 'user_missing' });
    expect(decideDirectoryAccess({ ...base, user: { sellerCode: 5, groupCode: 10 }, userBlocked: true }, MAX)).toEqual({ ok: false, refusal: 'user_blocked' });
  });
});
