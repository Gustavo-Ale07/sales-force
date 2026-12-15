import type { ApiSchema } from "@salesforce/contracts/client";

export type SyncRefresh = ApiSchema<"SyncRefresh">;
export type SyncRefreshStep = ApiSchema<"SyncRefreshStep">;

/** How often the dialog asks the API for the progress of the worker. */
export const REFRESH_POLL_MS = 1_500;

/** No step started after this long: the action line says it is waiting for the service. */
export const REFRESH_WAITING_AFTER_S = 15;
/** Nothing advanced for this long: the dialog stops blocking and offers to try again or close. */
export const REFRESH_STALLED_AFTER_S = 60;

/** "14:05" in Brasília time, whatever the browser's zone. */
export function clockTime(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).format(new Date(iso));
}

export function failedSteps(refresh: SyncRefresh): SyncRefreshStep[] {
  return refresh.steps.filter((step) => step.status === "failed");
}

/** Profiles that receive the detail from the server (D-AC); everyone else gets only the basics. Mirrors the contract. */
const DETAIL_ROLES: readonly string[] = ["admin", "manager", "technical"];
export function seesRefreshDetail(role: string): boolean {
  return DETAIL_ROLES.includes(role);
}

type ScreenStepState = "done" | "current" | "pending";

/**
 * The stages of the sync screen, in display order (PAR-1 with the app). Each one lists the real worker entities it covers
 * and, for the seller (who receives only phases), the phase it belongs to. There is no "photos" step in the web refresh
 * (photos load on demand), so that stage is not listed here.
 */
const SCREEN_STAGES: readonly { label: string; entities: readonly string[]; phase: "cadastros" | "precos" | "pedidos" }[] = [
  { label: "Seus clientes", entities: ["sellers", "customers"], phase: "cadastros" },
  { label: "Catálogo de produtos", entities: ["products", "productGroups"], phase: "cadastros" },
  { label: "Tabelas de preço", entities: ["priceTables", "priceTableVersions", "listPrices", "ipiRates"], phase: "precos" },
  { label: "Regras de venda", entities: ["configuration", "carriers"], phase: "cadastros" },
  { label: "Seus pedidos", entities: ["openTitles", "orderStatus"], phase: "pedidos" },
];

const PHASE_ORDER = ["cadastros", "precos", "pedidos", "concluido"] as const;

/** Real state of each stage from what the server returned: the detail steps (manager) or the phase (seller). Never invented. */
export function refreshScreenSteps(
  refresh: { steps: readonly SyncRefreshStep[] } | { phase: (typeof PHASE_ORDER)[number]; status: string } | undefined,
): { label: string; state: ScreenStepState }[] {
  return SCREEN_STAGES.map((stage) => {
    let state: ScreenStepState = "pending";
    if (refresh && "steps" in refresh) {
      const own = refresh.steps.filter((step) => stage.entities.includes(step.entity));
      if (own.length > 0 && own.every((step) => step.status === "ok" || step.status === "failed" || step.status === "skipped")) state = "done";
      else if (own.some((step) => step.status !== "pending")) state = "current";
    } else if (refresh) {
      const now = PHASE_ORDER.indexOf(refresh.phase);
      const mine = PHASE_ORDER.indexOf(stage.phase);
      state = now > mine ? "done" : now === mine && refresh.status !== "pending" ? "current" : "pending";
    }
    return { label: stage.label, state };
  });
}

/** Steps finished (ok, failed or skipped) out of all, and the matching percentage. */
export function stepProgress(steps: readonly SyncRefreshStep[]): { finished: number; total: number; percent: number } {
  const total = steps.length;
  const finished = steps.filter((step) => step.status === "ok" || step.status === "failed" || step.status === "skipped").length;
  return { finished, total, percent: total === 0 ? 0 : Math.floor((finished / total) * 100) };
}
