import type { Account } from "../auth/auth-port";

const ROLE_LABEL: Record<Account["role"], string> = { admin: "Administrador", manager: "Gerente", seller: "Vendedor", technical: "Técnico", operations: "Operações" };

export function roleLabel(account: Account): string {
  return ROLE_LABEL[account.role];
}

const fold = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The role line under the name, or `null` when the name already carries it ("Fulano (gerente)"): the role shows once. */
export function roleLineOf(account: Account): string | null {
  return fold(account.displayName).includes(fold(roleLabel(account))) ? null : roleLabel(account);
}

/** Up to two initials for the avatar fallback. */
export function initialsOf(displayName: string): string {
  // Letters only: "Suporte (gerente)" is "SG", never "S(".
  const parts = displayName.split(/\s+/).map((part) => part.replace(/[^\p{L}]/gu, "")).filter((part) => part.length > 0);
  const first = parts[0] === undefined ? "" : (Array.from(parts[0])[0] ?? "");
  const lastWord = parts.length > 1 ? parts[parts.length - 1] : undefined;
  const last = lastWord === undefined ? "" : (Array.from(lastWord)[0] ?? "");
  return (first + last).toLocaleUpperCase("pt-BR") || "?";
}
