import { canAdministerDiscountLimits, canDecideApprovals, canSeeIntegration, canUseCommercial } from "@salesforce/contracts";
import { isOperationsRole } from "../lib/operations-role";
import { isPhase1MenuRoute, isPhase1NavRoute } from "../lib/phase1";
import { Bell, CalendarCheck, ChartColumn, GraduationCap, Hourglass, House, Package, Percent, Plug, Settings, ShieldCheck, ShoppingCart, SlidersHorizontal, Target, UserRound, Users, type LucideIcon } from "lucide-react";

export interface NavItem {
  to: "/" | "/clientes" | "/produtos" | "/pedidos" | "/integracao" | "/configuracoes" | "/aprovacoes" | "/aguardando-liberacao" | "/tarefas" | "/metas" | "/notificacoes" | "/gestao";
  label: string;
  icon: LucideIcon;
  /** Only the technical profile, whose top bar is the integration area (the administrator reaches it from the avatar menu). */
  integrationOnly?: boolean;
  /** Only the seller: manager and administrator manage goals in Parâmetros. */
  sellerOnly?: boolean;
  /** Only who decides discount approvals (manager, admin), W-20. */
  approverOnly?: boolean;
  /** Only when the API lets the caller see at least one release-queue sector (the count endpoint answered). */
  releaseQueueOnly?: boolean;
  /** Only the account the server granted the management panel (`Account.managementPanel`). */
  managementOnly?: boolean;
}

/**
 * Top bar: the daily work areas only (Início, Clientes, Vendas, Catálogo, Notificações) plus the two queues
 * that carry a counter for who may see them. Configuration lives in the avatar menu (`menuItemsFor`). Labels follow the
 * legacy system's vocabulary so a seller used to it finds each area without relearning; the routes are unchanged.
 */
const allNavItems: NavItem[] = [
  { to: "/", label: "Início", icon: House },
  { to: "/clientes", label: "Clientes", icon: Users },
  { to: "/pedidos", label: "Vendas", icon: ShoppingCart },
  { to: "/produtos", label: "Catálogo", icon: Package },
  { to: "/tarefas", label: "Tarefas", icon: CalendarCheck },
  { to: "/metas", label: "Metas", icon: Target, sellerOnly: true },
  { to: "/notificacoes", label: "Notificações", icon: Bell },
  { to: "/aguardando-liberacao", label: "Aguardando liberação", icon: Hourglass, releaseQueueOnly: true },
  { to: "/aprovacoes", label: "Aprovações", icon: ShieldCheck, approverOnly: true },
  { to: "/integracao", label: "Integração", icon: Plug, integrationOnly: true },
  { to: "/configuracoes", label: "Configurações", icon: Settings, integrationOnly: true },
  { to: "/gestao", label: "Gestão", icon: ChartColumn, managementOnly: true },
];

/**
 * Top-bar navigation for a role. The commercial areas are not for the technical profile (ROLE-1): it sees the
 * integration area only. Visibility here is convenience only: the server enforces access.
 */
export function navItemsFor(role: string | undefined, approvals = false, releaseQueue = false, management = false): NavItem[] {
  return allNavItems.filter((item) => {
    // Phase 1 registry: what is not listed there is not shown (Tarefas, Configurações).
    if (!isPhase1NavRoute(item.to)) return false;
    if (isOperationsRole(role)) return false;
    if (item.managementOnly) return management;
    if (item.sellerOnly) return role === "seller";
    if (item.releaseQueueOnly) return releaseQueue && role !== undefined && canUseCommercial(role);
    // D-M: in `erp` mode the release belongs to Sankhya; the approvals screen does not exist for the user.
    if (item.approverOnly && !approvals) return false;
    if (item.approverOnly) return role !== undefined && canDecideApprovals(role);
    if (item.integrationOnly) return role === "technical";
    return role === undefined || canUseCommercial(role);
  });
}

export interface MenuItem {
  to: "/perfil" | "/aprender" | "/parametros" | "/limites-desconto" | "/integracao" | "/configuracoes";
  label: string;
  icon: LucideIcon;
}

/**
 * Avatar-menu entries between the user header and "Sair": Perfil for everyone, Parâmetros for manager and
 * administrator, and the administrator's discount limits, integration and settings. Convenience only.
 */
export function menuItemsFor(role: string | undefined, approvals = false, fullAccess = false): MenuItem[] {
  const items: MenuItem[] = [{ to: "/perfil", label: "Perfil", icon: UserRound }];
  // "Aprender" is for every profile (owner 2026-12-16).
  if (role !== undefined) items.push({ to: "/aprender", label: "Aprender", icon: GraduationCap });
  if (role === undefined || isOperationsRole(role)) return items.filter((item) => isPhase1MenuRoute(item.to));
  if (role === "admin" || role === "manager") items.push({ to: "/parametros", label: "Parâmetros", icon: SlidersHorizontal });
  // A login with full access has the administrator's entries too (owner 2026-12-18); the server decides.
  if (approvals && (canAdministerDiscountLimits(role) || fullAccess)) items.push({ to: "/limites-desconto", label: "Limites de desconto", icon: Percent });
  if (fullAccess || (role === "admin" && canSeeIntegration(role))) {
    items.push({ to: "/integracao", label: "Integração", icon: Plug }, { to: "/configuracoes", label: "Configurações", icon: Settings });
  }
  return items.filter((item) => isPhase1MenuRoute(item.to));
}
