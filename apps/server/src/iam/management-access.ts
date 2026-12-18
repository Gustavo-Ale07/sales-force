import type { AccountRole } from '@salesforce/domain';

/**
 * Who may release the owner view and register the summary's address: the administrator, and the managers whose login the
 * installation lists (`OWNER_VIEW_GRANTOR_LOGINS`). No list = the administrator alone.
 */
export function canGrantOwnerView(
  user: { readonly role: AccountRole; readonly username: string; readonly fullAccess?: boolean },
  logins: readonly string[] | null,
): boolean {
  if (user.role === 'admin' || user.fullAccess === true) return true;
  if (user.role !== 'manager' || logins === null) return false;
  const login = user.username.trim().toLowerCase();
  return logins.some((entry) => entry.trim().toLowerCase() === login);
}

/**
 * The single answer to "may this account use the management panel": the `manager` role (never admin) and, when the installation
 * lists logins (`MANAGEMENT_PANEL_LOGINS`), only those. `null` = no list, every manager. Used by the route service and by the
 * `managementPanel` hint of the session; the hint is never an authorization by itself.
 */
export function canUseManagementPanel(
  user: { readonly role: AccountRole; readonly username: string; readonly fullAccess?: boolean },
  logins: readonly string[] | null,
): boolean {
  if (user.fullAccess === true) return true;
  if (user.role !== 'manager') return false;
  if (logins === null) return true;
  const login = user.username.trim().toLowerCase();
  return logins.some((entry) => entry.trim().toLowerCase() === login);
}
