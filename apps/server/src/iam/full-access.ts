import type { AccountRole } from '@salesforce/domain';

/**
 * Full access (owner 2026-12-18): the logins the installation lists (`FULL_ACCESS_LOGINS`, never in the repository) do and see
 * everything the Force has, on the site and in the app: everything of the manager and of the administrator, the management panel,
 * the owner view, every parameter tab, both approval levels and every seller. Only an administrator or manager account can
 * get it: a listed login of a seller, technical or operations account gets nothing. The list is read on every request, so
 * taking a login off the configuration takes the access away at the next call. Authorization stays on the server and the actions
 * stay audited under the account's own id.
 */
export function hasFullAccess(
  user: { readonly role: AccountRole | string; readonly username: string },
  logins: readonly string[] | null | undefined,
): boolean {
  if (logins === null || logins === undefined || logins.length === 0) return false;
  if (user.role !== 'admin' && user.role !== 'manager') return false;
  const login = user.username.trim().toLowerCase();
  return login !== '' && logins.some((entry) => entry.trim().toLowerCase() === login);
}
