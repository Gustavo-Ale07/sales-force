import type { SyncStep, SyncStepId } from "@salesforce/mobile-db";

/**
 * The six things the seller sees (same names and order as the site's loading screen, PAR-1); each groups internal steps of the pipeline.
 * The pipeline has no photo download of its own: "Fotos dos produtos" follows the final local save step.
 */
export type SellerStepId = "customers" | "products" | "prices" | "rules" | "orders" | "photos";
export type SellerStepState = "pending" | "running" | "done";

export interface SellerStep {
  readonly id: SellerStepId;
  readonly label: string;
  readonly state: SellerStepState;
}

const LABEL: Readonly<Record<SellerStepId, string>> = {
  customers: "Seus clientes",
  products: "Catálogo de produtos",
  prices: "Tabelas de preço",
  rules: "Regras de venda",
  orders: "Seus pedidos",
  photos: "Fotos dos produtos",
};

/** Internal step -> seller step. The send queue ("push") belongs to "Seus pedidos". */
const GROUPS: ReadonlyArray<{ readonly id: SellerStepId; readonly members: readonly SyncStepId[] }> = [
  { id: "customers", members: ["server", "customers"] },
  { id: "products", members: ["products"] },
  { id: "prices", members: ["prices"] },
  { id: "rules", members: ["negotiation", "carriers"] },
  { id: "orders", members: ["push", "orders"] },
  { id: "photos", members: ["save"] },
];

/** 0..1 when the step can tell how far it is; `null` = unknown. */
export function stepFraction(step: SyncStep): number | null {
  if (step.state === "done" || step.state === "error") return 1;
  if (step.state === "pending") return 0;
  if (step.total !== null && step.total > 0 && step.count !== null) return Math.min(1, step.count / step.total);
  return null;
}

/** A member that ended (even with a kept-previous remark) counts as finished: the run's failure is reported by the popup, not here. */
const finished = (step: SyncStep): boolean => step.state === "done" || step.state === "error";

/** The short list of at most six steps with their state (no counts, no times). */
export function sellerSteps(steps: readonly SyncStep[]): readonly SellerStep[] {
  const out: SellerStep[] = [];
  for (const group of GROUPS) {
    const members = steps.filter((step) => (group.members as readonly string[]).includes(step.id));
    if (members.length === 0) continue;
    const done = members.filter(finished).length;
    const running = members.some((step) => step.state === "running");
    const state: SellerStepState = done === members.length ? "done" : running || done > 0 ? "running" : "pending";
    out.push({ id: group.id, label: LABEL[group.id], state });
  }
  return out;
}

/** Overall progress 0..1: each seller step weighs the same; inside a step, the real fractions of its pipeline members (unknown = 0 until done). */
export function overallFraction(steps: readonly SyncStep[]): number {
  const fractions: number[] = [];
  for (const group of GROUPS) {
    const members = steps.filter((step) => (group.members as readonly string[]).includes(step.id));
    if (members.length === 0) continue;
    fractions.push(members.reduce((sum, step) => sum + (stepFraction(step) ?? 0), 0) / members.length);
  }
  if (fractions.length === 0) return 0;
  return Math.min(1, fractions.reduce((sum, value) => sum + value, 0) / fractions.length);
}

/** Text for the screen reader's live region: which seller step is current ("Clientes"), never a count. */
export function currentStepText(steps: readonly SyncStep[]): string {
  const list = sellerSteps(steps);
  const current = list.find((step) => step.state === "running") ?? list.find((step) => step.state === "pending");
  return current === undefined ? "Fotos dos produtos" : current.label;
}

/** Catalog code of the popup that explains a failed run (the seller-safe cause set by the sync engine). */
export function failureCode(failure: string | null | undefined): string {
  switch (failure) {
    case "no_internet":
      return "offline";
    case "server_unavailable":
      return "service_unavailable";
    case "sankhya_unavailable":
      return "sankhya_unavailable";
    case "auth":
      return "unauthenticated";
    default:
      return "sync_failed";
  }
}
