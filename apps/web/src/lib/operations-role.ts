/**
 * The `operations` profile (internal staff, web only) may use its own profile (photo) and logout, nothing else (the release queue screen left the menu, owner 2026-12-03).
 * Convenience for the client (menu, route guard, which requests to skip); the server enforces it and answers 403 otherwise.
 */
export function isOperationsRole(role: string | undefined): boolean {
  return role === "operations";
}

/**
 * The home page of the `operations` profile. "Aguardando liberação" left the menu for every profile (owner 2026-12-03), so the profile
 * lands on its own page; the former home address would only redirect to the Início and loop.
 */
export const OPERATIONS_HOME = "/perfil";

/** The other page it may open: "Meu perfil", for its own photo (no sync block). */
export const OPERATIONS_PROFILE = "/perfil";
