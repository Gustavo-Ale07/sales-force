import { describe, expect, it } from 'vitest';
import { hasFullAccess } from '../../src/iam/full-access.js';
import { authorizeRoute } from '../../src/iam/policy.js';

describe('hasFullAccess', () => {
  const logins = ['chefe', ' Outro '];

  it('matches the listed login of a manager or administrator, ignoring case and spaces', () => {
    expect(hasFullAccess({ role: 'manager', username: 'CHEFE' }, logins)).toBe(true);
    expect(hasFullAccess({ role: 'admin', username: 'outro' }, logins)).toBe(true);
  });

  it('is nothing for an unlisted login, an empty list, or a role that is not manager or administrator', () => {
    expect(hasFullAccess({ role: 'manager', username: 'ninguem' }, logins)).toBe(false);
    expect(hasFullAccess({ role: 'manager', username: 'chefe' }, null)).toBe(false);
    expect(hasFullAccess({ role: 'manager', username: 'chefe' }, [])).toBe(false);
    for (const role of ['seller', 'technical', 'operations']) expect(hasFullAccess({ role, username: 'chefe' }, logins)).toBe(false);
    expect(hasFullAccess({ role: 'manager', username: '  ' }, [' '])).toBe(false);
  });
});

describe('authorizeRoute with full access', () => {
  it('passes the role gate of a route that has a policy entry', () => {
    expect(authorizeRoute({ role: 'manager', channel: 'web' }, 'getDiscountLimits')).toMatchObject({ allowed: false });
    expect(authorizeRoute({ role: 'manager', channel: 'web', fullAccess: true }, 'getDiscountLimits')).toEqual({ allowed: true });
  });

  it('still denies an operation that has no policy entry, and a role with no channel', () => {
    expect(authorizeRoute({ role: 'manager', channel: 'web', fullAccess: true }, 'noSuchOperation')).toEqual({ allowed: false, reason: 'no_policy' });
    expect(authorizeRoute({ role: 'ghost', channel: 'web', fullAccess: true }, 'getDiscountLimits')).toEqual({ allowed: false, reason: 'channel_not_permitted' });
  });
});
