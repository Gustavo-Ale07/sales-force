import type { SyncStep, SyncStepId, SyncStepState } from "@salesforce/mobile-db";
import { currentStepText, failureCode, overallFraction, sellerSteps, stepFraction } from "./sync-steps-text";

const step = (id: SyncStepId, state: SyncStepState, over: Partial<SyncStep> = {}): SyncStep => ({ id, state, count: null, total: null, indeterminate: false, ...over });

const IDS: SyncStepId[] = ["push", "server", "customers", "products", "prices", "negotiation", "carriers", "save", "orders"];
function all(states: Partial<Record<SyncStepId, SyncStepState>>, fallback: SyncStepState = "pending", over: Partial<Record<SyncStepId, Partial<SyncStep>>> = {}): SyncStep[] {
  return IDS.map((id) => step(id, states[id] ?? fallback, over[id]));
}

describe("stepFraction", () => {
  it("is 1 when done and 0 when pending", () => {
    expect(stepFraction(step("customers", "done"))).toBe(1);
    expect(stepFraction(step("customers", "pending"))).toBe(0);
  });

  it("follows count over total while running, capped at 1", () => {
    expect(stepFraction(step("products", "running", { count: 120, total: 480 }))).toBe(0.25);
    expect(stepFraction(step("products", "running", { count: 600, total: 480 }))).toBe(1);
  });

  it("is unknown (null) when running without a total, with total 0 or without a count", () => {
    expect(stepFraction(step("products", "running"))).toBeNull();
    expect(stepFraction(step("products", "running", { count: 5, total: null }))).toBeNull();
    expect(stepFraction(step("products", "running", { count: 0, total: 0 }))).toBeNull();
    expect(stepFraction(step("products", "running", { count: null, total: 10 }))).toBeNull();
  });

  it("an error counts as finished (the failure is reported by the popup, not by the bar)", () => {
    expect(stepFraction(step("products", "error", { count: 1, total: 2 }))).toBe(1);
  });
});

describe("sellerSteps", () => {
  it("groups the nine internal steps into six labelled steps in the site's order, never showing counts", () => {
    const list = sellerSteps(all({}, "pending", { push: { total: 2 } }));
    expect(list.map((entry) => entry.label)).toEqual(["Seus clientes", "Catálogo de produtos", "Tabelas de preço", "Regras de venda", "Seus pedidos", "Fotos dos produtos"]);
    expect(list.every((entry) => entry.state === "pending")).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/count|total/);
  });

  it("a group is running when any member runs or some (not all) finished, done only when all finished", () => {
    const list = sellerSteps(all({ server: "done", customers: "running", products: "done", prices: "done", negotiation: "pending" }));
    const byId = Object.fromEntries(list.map((entry) => [entry.id, entry.state]));
    expect(byId).toMatchObject({ customers: "running", products: "done", prices: "done", rules: "pending" });
    expect(sellerSteps(all({ server: "done" })).find((entry) => entry.id === "customers")?.state).toBe("running");
  });

  it("a member in error counts as finished", () => {
    expect(sellerSteps(all({ products: "error" })).find((entry) => entry.id === "products")?.state).toBe("done");
  });

  it("skips groups with no member steps", () => {
    expect(sellerSteps([step("customers", "pending")]).map((entry) => entry.id)).toEqual(["customers"]);
    expect(sellerSteps([])).toEqual([]);
  });
});

describe("overallFraction", () => {
  it("is 0 for no steps and 1 when everything is done", () => {
    expect(overallFraction([])).toBe(0);
    expect(overallFraction(all({}, "done"))).toBe(1);
  });

  it("each of the six seller steps weighs the same, with the members' real progress inside", () => {
    const list = all({ server: "done", customers: "done" });
    expect(overallFraction(list)).toBeCloseTo(1 / 6, 5);
    const half = all({ products: "running" }, "pending", { products: { count: 1, total: 2 } });
    expect(overallFraction(half)).toBeCloseTo(0.5 / 6, 5);
  });

  it("averages the real per-step fractions, unknown running steps count as 0", () => {
    const list = [step("customers", "done"), step("products", "running", { count: 1, total: 2 }), step("prices", "running"), step("save", "pending")];
    expect(overallFraction(list)).toBeCloseTo((1 + 0.5 + 0 + 0) / 4, 5);
  });
});

describe("currentStepText", () => {
  it("names the running seller step", () => {
    expect(currentStepText(all({ server: "done", customers: "running" }))).toBe("Seus clientes");
  });

  it("falls back to the first pending step, then to the last step", () => {
    expect(currentStepText(all({}))).toBe("Seus clientes");
    expect(currentStepText(all({}, "done"))).toBe("Fotos dos produtos");
    expect(currentStepText([])).toBe("Fotos dos produtos");
  });
});

describe("failureCode", () => {
  it.each([
    ["no_internet", "offline"],
    ["server_unavailable", "service_unavailable"],
    ["sankhya_unavailable", "sankhya_unavailable"],
    ["auth", "unauthenticated"],
    ["error", "sync_failed"],
    ["anything else", "sync_failed"],
    [null, "sync_failed"],
    [undefined, "sync_failed"],
  ])("%s -> %s", (failure, code) => {
    expect(failureCode(failure as string | null | undefined)).toBe(code);
  });
});
