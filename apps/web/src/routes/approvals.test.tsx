import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customersPage, customerDetail, dashboard, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const shellData = {
  "GET /dashboard": { body: dashboard() },
  "GET /customers": { body: customersPage([]) },
  "GET /customers/:code": { body: customerDetail() },
  "GET /orders": { body: ordersPage([]) },
};

/**
 * W-20 approval queue: the screen (`routes/approvals.tsx`) stays in the code but is outside the Phase 1 view
 * (`lib/phase1.ts`); its address only sends the visitor to the Início, for every role, without asking for the queue.
 */
describe("W-20 approval queue (fora da vista na Fase 1)", () => {
  it.each(["seller", "manager", "admin"] as const)("sends %s who types /aprovacoes to the Início without asking for the queue", async (role) => {
    const { router, calls } = renderApp("/aprovacoes", { handlers: shellData, role });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(callsTo(calls, "GET", "/approvals")).toHaveLength(0);
  });

  it("has no Aprovações entry in the top bar for the manager", async () => {
    renderApp("/", { handlers: shellData, role: "manager" });
    await screen.findByRole("heading", { name: "Início" });
    expect(screen.queryByRole("link", { name: "Aprovações" })).not.toBeInTheDocument();
  });
});
