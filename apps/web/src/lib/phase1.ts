/**
 * Single registry of what the site SHOWS in Phase 1 (PAR-1): the sales force that replaces Vidya Force. Everything outside
 * these sets stays in the code, the database and the server, but is hidden from the interface; it comes back by adding its
 * name here when its phase starts. Not a feature-flag system: the sets are constants. Mirrors `apps/mobile/src/phase1.ts`.
 */

/** Top-bar items (by route); each is still role-gated in `nav-items.ts`. Aprovações and Integração are out of the view (owner, Phase 1). */
export const PHASE1_NAV_ROUTES = ["/", "/clientes", "/pedidos", "/produtos", "/metas", "/notificacoes", "/gestao"] as const;
export type Phase1NavRoute = (typeof PHASE1_NAV_ROUTES)[number];

/** Avatar-menu items (by route). Limites de desconto is out of the view (owner, 2026-11-30); Parâmetros > Descontos stays. */
export const PHASE1_MENU_ROUTES = ["/perfil", "/aprender", "/parametros"] as const;
export type Phase1MenuRoute = (typeof PHASE1_MENU_ROUTES)[number];

/** Former routes that are not part of Phase 1: they stay registered only to send the visitor to the Início. */
export const PHASE1_REMOVED_ROUTES = ["/tarefas", "/aguardando-liberacao", "/configuracoes", "/aparelhos", "/aprovacoes", "/integracao", "/limites-desconto"] as const;

/** Whether the top bar shows the "Integração: ..." status pill (hidden in Phase 1). */
export const PHASE1_SHOWS_INTEGRATION_PILL = false;

/** Sections of the Início screen. */
export const PHASE1_HOME_SECTIONS = ["quickActions", "monthSummary"] as const;
export type Phase1HomeSection = (typeof PHASE1_HOME_SECTIONS)[number];

/** Tiles of the "Resumo do mês" panel. */
export const PHASE1_SUMMARY_TILES = ["goal", "realized", "reached", "positivation", "pendingOrders", "failedOrders"] as const;
export type Phase1SummaryTile = (typeof PHASE1_SUMMARY_TILES)[number];

/** What a notification may point at. `task` is Phase 2+ and is never listed, counted or opened. */
export const PHASE1_NOTIFICATION_REF_TYPES = ["order", "customer_registration", "owner_view"] as const;

/** Sections of the quick navigation (Ctrl K / ⌘ K): pages and actions only; no CRM, agenda or report entries. */
export const PHASE1_SEARCH_SECTIONS = ["Páginas", "Ações"] as const;

/** Tabs of the "Ficha do Cliente". Financeiro is kept on doubt; Análise do cliente and Engajamento are placeholders of later phases. */
export const PHASE1_FICHA_TABS = ["cadastro", "financeiro", "vendas"] as const;

/** Blocks of the Clientes page. The portfolio indicator tiles (a dashboard extra) are not in the list. */
export const PHASE1_CUSTOMER_BLOCKS = ["list", "search", "create"] as const;
export type Phase1CustomerBlock = (typeof PHASE1_CUSTOMER_BLOCKS)[number] | "portfolioIndicators" | "import" | "export";

const includes = (set: readonly string[], value: string): boolean => set.includes(value);

export const isPhase1NavRoute = (to: string): boolean => includes(PHASE1_NAV_ROUTES, to);
export const isPhase1MenuRoute = (to: string): boolean => includes(PHASE1_MENU_ROUTES, to);
export const showsHomeSection = (section: Phase1HomeSection | "indicators"): boolean => includes(PHASE1_HOME_SECTIONS, section);
export const showsSummaryTile = (tile: Phase1SummaryTile | "tasks"): boolean => includes(PHASE1_SUMMARY_TILES, tile);
export const showsCustomerBlock = (block: Phase1CustomerBlock): boolean => includes(PHASE1_CUSTOMER_BLOCKS, block);
export const isPhase1NotificationRef = (refType: string): boolean => includes(PHASE1_NOTIFICATION_REF_TYPES, refType);
export const isPhase1SearchSection = (group: string): boolean => includes(PHASE1_SEARCH_SECTIONS, group);

/** Notifications of a type outside Phase 1 are not listed and not counted. */
export function phase1Notifications<T extends { readonly refType: string }>(items: readonly T[]): T[] {
  return items.filter((item) => isPhase1NotificationRef(item.refType));
}
