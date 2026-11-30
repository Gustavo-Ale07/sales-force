import { describe, expect, it } from "vitest";
import { PHASE1_REMOVED_ROUTES, PHASE1_SHOWS_INTEGRATION_PILL, isPhase1NavRoute, isPhase1MenuRoute, isPhase1SearchSection, phase1Notifications, showsCustomerBlock, showsHomeSection, showsSummaryTile } from "./phase1";

describe("Phase 1 registry (PAR-1)", () => {
  it("lists no Tarefas or old Configurações anywhere", () => {
    expect(isPhase1NavRoute("/tarefas")).toBe(false);
    expect(isPhase1NavRoute("/configuracoes")).toBe(false);
    expect(isPhase1MenuRoute("/configuracoes")).toBe(false);
    expect(isPhase1NavRoute("/clientes")).toBe(true);
    expect(isPhase1MenuRoute("/parametros")).toBe(true);
  });

  it("hides Aprovações, Integração, Limites de desconto and the customer spreadsheet import/export", () => {
    for (const route of ["/aprovacoes", "/integracao", "/limites-desconto"]) {
      expect(isPhase1NavRoute(route)).toBe(false);
      expect(isPhase1MenuRoute(route)).toBe(false);
    }
    expect(PHASE1_REMOVED_ROUTES).toEqual(expect.arrayContaining(["/aprovacoes", "/integracao", "/limites-desconto"]));
    expect(PHASE1_SHOWS_INTEGRATION_PILL).toBe(false);
    expect(isPhase1MenuRoute("/parametros")).toBe(true);
    expect(showsCustomerBlock("import")).toBe(false);
    expect(showsCustomerBlock("export")).toBe(false);
    expect(showsCustomerBlock("create")).toBe(true);
  });

  it("keeps the Início to the quick action and the month summary, without the tasks tile or the old indicators", () => {
    expect(showsHomeSection("monthSummary")).toBe(true);
    expect(showsHomeSection("indicators")).toBe(false);
    expect(showsSummaryTile("failedOrders")).toBe(true);
    expect(showsSummaryTile("tasks")).toBe(false);
  });

  it("drops notifications of a task from the list and the counter", () => {
    const items = [{ refType: "order" }, { refType: "task" }, { refType: "customer_registration" }];
    expect(phase1Notifications(items).map((item) => item.refType)).toEqual(["order", "customer_registration"]);
  });

  it("opens the quick search to pages and actions only", () => {
    expect(isPhase1SearchSection("Páginas")).toBe(true);
    expect(isPhase1SearchSection("Tarefas")).toBe(false);
    expect(showsCustomerBlock("portfolioIndicators")).toBe(false);
    expect(showsCustomerBlock("search")).toBe(true);
  });
});
