import { describe, expect, it } from 'vitest';
import { hashShareToken, isShareLinkUsable, newShareToken, sameHash, shareLinkState, toShareIssue } from '../../src/customer-share/share-link.js';
import { maskShareToken } from '../../src/observability/logger.js';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const base = {
  id: 'x',
  customerCode: 1,
  createdAt: new Date('2026-11-29T12:00:00.000Z'),
  expiresAt: new Date('2026-12-06T12:00:00.000Z'),
  openedAt: null,
  usedAt: null,
  revokedAt: null,
  orderId: null,
};

describe('share link token and state', () => {
  it('makes 43-char base64url tokens from 32 bytes and stores only a SHA-256 hex', () => {
    const token = newShareToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newShareToken()).not.toBe(token);
    expect(hashShareToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(sameHash(hashShareToken(token), hashShareToken(token))).toBe(true);
    expect(sameHash(hashShareToken(token), hashShareToken('other'))).toBe(false);
  });

  it('derives the state: answered beats revoked beats expired; opened only while open', () => {
    expect(shareLinkState(base, NOW)).toBe('generated');
    expect(shareLinkState({ ...base, openedAt: NOW }, NOW)).toBe('opened');
    expect(shareLinkState({ ...base, expiresAt: NOW }, NOW)).toBe('expired');
    expect(shareLinkState({ ...base, revokedAt: NOW, expiresAt: NOW }, NOW)).toBe('revoked');
    expect(shareLinkState({ ...base, usedAt: NOW, revokedAt: NOW }, NOW)).toBe('answered');
    expect(isShareLinkUsable({ ...base, openedAt: NOW }, NOW)).toBe(true);
    expect(isShareLinkUsable({ ...base, usedAt: NOW }, NOW)).toBe(false);
  });

  it('maps a draft-builder issue to the public items[n] path', () => {
    expect(toShareIssue({ path: 'items[2].quantity', code: 'invalid_quantity_step' })).toMatchObject({ path: 'items[2]', code: 'invalid_quantity_step' });
  });

  it('masks the token in a request path and leaves other paths alone', () => {
    const token = newShareToken();
    expect(maskShareToken(`/api/v1/public/share/${token}`)).not.toContain(token);
    expect(maskShareToken(`/api/v1/public/share/${token}/products/3/image`)).not.toContain(token);
    expect(maskShareToken(`/api/v1/public/order-preview/${token}`)).not.toContain(token);
    expect(maskShareToken('/api/v1/orders/abc')).toBe('/api/v1/orders/abc');
  });
});
