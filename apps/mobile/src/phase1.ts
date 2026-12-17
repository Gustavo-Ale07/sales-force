/**
 * Single registry of what the app SHOWS in Phase 1 (PAR-1). Everything outside these sets stays in the code, the local
 * database and the server, but is hidden from the interface; it comes back by adding its name here when its phase starts.
 * Not a feature-flag system: the sets are constants.
 */

/** Tabs of the bottom navigation. "management" exists only for an account with the management panel. */
export const PHASE1_TABS = ["home", "customers", "sales", "catalog", "management", "profile"] as const;

/** Full-screen panels opened from the header or from the Home. */
export const PHASE1_PANELS = ["notifications", "goals", "learn", "parameters"] as const;
export type Phase1Panel = (typeof PHASE1_PANELS)[number];

/** Sections of the Início screen. */
export const PHASE1_HOME_SECTIONS = ["quickActions", "monthSummary"] as const;
export type Phase1HomeSection = (typeof PHASE1_HOME_SECTIONS)[number];

/** Tiles of the "Resumo do mês" panel. */
export const PHASE1_SUMMARY_TILES = ["goal", "realized", "reached", "positivation", "pendingOrders", "failedOrders"] as const;
export type Phase1SummaryTile = (typeof PHASE1_SUMMARY_TILES)[number];

/** What a notification (and a push) may point at. `task` is Phase 2+ and never listed, counted or opened. */
export const PHASE1_NOTIFICATION_REF_TYPES = ["order", "customer_registration", "owner_view"] as const;

/** Shell-level destinations a push or a notification can open; anything else goes to the Início. */
export const PHASE1_HEADER_ACTIONS = ["notifications", "profile"] as const;

/** Spreadsheet imports offered in the app. "customers" stays in the code and the server, hidden from the interface. */
export const PHASE1_IMPORT_KINDS = ["order_items"] as const;

export function showsImportKind(kind: string): boolean {
  return (PHASE1_IMPORT_KINDS as readonly string[]).includes(kind);
}

export function isPhase1Panel(panel: string): panel is Phase1Panel {
  return (PHASE1_PANELS as readonly string[]).includes(panel);
}

export function showsHomeSection(section: Phase1HomeSection | "indicators" | "onDevice"): boolean {
  return (PHASE1_HOME_SECTIONS as readonly string[]).includes(section);
}

export function showsSummaryTile(tile: Phase1SummaryTile | "tasks"): boolean {
  return (PHASE1_SUMMARY_TILES as readonly string[]).includes(tile);
}

export function isPhase1NotificationRef(refType: string): boolean {
  return (PHASE1_NOTIFICATION_REF_TYPES as readonly string[]).includes(refType);
}

/** Notifications of a type outside Phase 1 are not listed and not counted. */
export function phase1Notifications<T extends { readonly refType: string }>(items: readonly T[]): T[] {
  return items.filter((item) => isPhase1NotificationRef(item.refType));
}
