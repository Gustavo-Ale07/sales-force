import { screen, waitFor, within } from "@testing-library/react";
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
 * "Aguardando liberação" (owner 2026-12-03): the screen (`routes/release-queue.tsx`) stays in the code but left the menu for every
 * profile (`lib/phase1.ts`), like Tarefas; its address only sends the visitor to the Início, without asking for the queue. The order
 * situation stays visible in Vendas, whose "Situação" filter has the "Aguardando liberação" option (see `orders-filters.test.tsx`).
 */
describe("Aguardando liberação (fora do menu, dono 2026-12-03)", () => {
  it.each(["seller", "manager", "admin"] as const)("sends %s who types /aguardando-liberacao to the Início without asking for the queue", async (role) => {
    const { router, calls } = renderApp("/aguardando-liberacao", { handlers: shellData, role });
    expect(await screen.findByRole("heading", { name: "Início" })).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(callsTo(calls, "GET", "/release-queue")).toHaveLength(0);
  });

  it.each(["seller", "manager", "admin"] as const)("has no Aguardando liberação link in the top bar for %s", async (role) => {
    renderApp("/", { handlers: shellData, role });
    const nav = await screen.findByRole("navigation", { name: "Principal" });
    expect(within(nav).queryByRole("link", { name: /Aguardando liberação/ })).toBeNull();
  });
});
