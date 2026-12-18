import type { AccountRole } from "@salesforce/contracts";
import { queryOptions } from "@tanstack/react-query";

/**
 * Authentication boundary of the web app.
 *
 * The UI only depends on this interface. `createApiAuthClient` (api-auth-client.ts) implements it over the typed API
 * client (`POST /auth/login`, `POST /auth/logout`, `GET /auth/session`, same origin, HttpOnly session cookie).
 * No token or session data is ever stored in browser storage.
 * `AuthUser` is a UI-side projection of the contract `Account`.
 */
export interface AuthUser {
  id: string;
  name: string;
  username: string;
  /** Contract role (`admin`, `manager`, `seller`, `technical`). Convenience for the UI only; the server enforces access. */
  role: AccountRole;
  /** Human-readable profile name (pt-BR). */
  roleLabel?: string;
  /** Seller codes linked to the account by configuration. */
  sellerCodes: readonly number[];
  /** Opaque version of the own profile photo (cache key of `/me/photo`), `null` when there is none. */
  photoVersion?: string | null;
  /** The server grants this account the management panel ("Gestão"). Convenience for the UI only. */
  managementPanel?: boolean;
  /** The server lists this login with full access (everything of manager and administrator). Convenience for the UI only. */
  fullAccess?: boolean;
}

export interface LoginCredentials {
  username: string;
  password: string;
}

export type LoginFailureReason =
  /** Wrong username or password (same message whether or not the username exists). */
  | "invalid_credentials"
  /** Sankhya accepted the credentials but the Force access of this user is not configured (403 `access_not_configured`). */
  | "access_not_configured"
  /** Progressive lockout after repeated failures. */
  | "locked"
  | "rate_limited"
  /**
   * The profile may not use the web channel (AUTH-3, enforced by the server). Currently unreachable:
   * today the server folds this case into `invalid_credentials` to avoid revealing the reason a login
   * failed (see `mapLoginFailure`). Kept for the UI copy it already has, ready for when AUTH-3 gets its
   * own distinguishable server signal.
   */
  | "channel_forbidden"
  /** Network failure, 5xx or auth service not wired. */
  | "unavailable";

export type LoginResult =
  | { ok: true; user: AuthUser }
  | { ok: false; reason: LoginFailureReason; retryAfterSeconds?: number; correlationId?: string };

export interface AuthClient {
  /** Current session user, or null when not authenticated. Must not throw for 401. */
  getSession(): Promise<AuthUser | null>;
  login(credentials: LoginCredentials): Promise<LoginResult>;
  logout(): Promise<void>;
}

/** Default until the API client is wired: nobody is signed in and login reports the service as unavailable. */
export const unconfiguredAuthClient: AuthClient = {
  getSession: () => Promise.resolve(null),
  login: () => Promise.resolve({ ok: false, reason: "unavailable" }),
  logout: () => Promise.resolve(),
};

export const sessionQueryKey = ["session"] as const;

export function sessionQueryOptions(authClient: AuthClient) {
  return queryOptions({
    queryKey: sessionQueryKey,
    queryFn: () => authClient.getSession(),
    staleTime: 60_000,
  });
}
