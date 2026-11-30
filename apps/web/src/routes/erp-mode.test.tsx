import type { ApiSchema } from "@salesforce/contracts/client";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customerDetail, orderDetail, orderEntryConfiguration, ORDER_ID } from "../test/fixtures";
import { callsTo, openUserMenu, renderApp, type Handlers } from "../test/harness";

/** D-M: with `sales.discountAuthorityMode = 'erp'` Sankhya releases discounts; every Sales Force approval surface is hidden. */
const erpConfig = (): ApiSchema<"OrderEntryConfiguration"> => ({
  ...orderEntryConfiguration,
  sales: { ...orderEntryConfiguration.sales, discountAuthorityMode: "erp" },
});
const erpHandlers: Handlers = { "GET /order-entry/configuration": { body: erpConfig() } };
const forceHandlers: Handlers = { "GET /order-entry/configuration": { body: orderEntryConfiguration } };

describe("modo erp (D-M)", () => {
  it("hides Aprovações and Limites de desconto from the navigation for the admin", async () => {
    renderApp("/", { handlers: erpHandlers, role: "admin" });
    await screen.findAllByRole("link", { name: "Vendas" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Aprovações" })).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Limites de desconto" })).not.toBeInTheDocument();
  });

  it("Aprovações and Limites de desconto are out of the Phase 1 view in force mode too", async () => {
    const { user } = renderApp("/", { handlers: forceHandlers, role: "admin" });
    await screen.findAllByRole("link", { name: "Vendas" });
    expect(screen.queryByRole("link", { name: "Aprovações" })).not.toBeInTheDocument();
    await openUserMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Parâmetros" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Limites de desconto" })).not.toBeInTheDocument();
  });

  it("sends the limits route to the Início, without loading its data", async () => {
    const { calls, router } = renderApp("/limites-desconto", { handlers: erpHandlers, role: "admin" });
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(callsTo(calls, "GET", "/approvals")).toHaveLength(0);
    expect(callsTo(calls, "GET", "/discount-limits")).toHaveLength(0);
  });

  it("no longer shows the Sankhya release note in the order footer (J3)", async () => {
    const handlers = { "GET /customers/:code": { body: customerDetail() } };
    const erp = renderApp("/pedidos/novo?customer=1001", { handlers: { ...handlers, ...erpHandlers } });
    await screen.findByRole("heading", { name: /^Novo pedido/ });
    expect(screen.queryByText(/Descontos acima do permitido/)).not.toBeInTheDocument();
    erp.unmount();
    renderApp("/pedidos/novo?customer=1001", { handlers: { ...handlers, ...forceHandlers } });
    await screen.findByRole("heading", { name: /^Novo pedido/ });
    expect(screen.queryByText(/Descontos acima do permitido/)).not.toBeInTheDocument();
  });

  it("does not show the approval alert of an order in erp mode", async () => {
    const approval = { requestedLevel: "manager", requestedAt: "2026-09-20T12:00:00.000Z", decision: "pending", decidedAt: null, decidedByName: null, comment: null } as const;
    const order = orderDetail({ status: "awaiting_approval", approval });
    const handlers = (extra: Handlers): Handlers => ({ [`GET /orders/${ORDER_ID}`]: { body: order }, ...extra });
    const erp = renderApp(`/pedidos/${ORDER_ID}`, { handlers: handlers(erpHandlers) });
    await screen.findByRole("heading", { name: /Pedido/ });
    expect(screen.queryByText("Aguardando aprovação de desconto")).not.toBeInTheDocument();
    erp.unmount();
    renderApp(`/pedidos/${ORDER_ID}`, { handlers: handlers(forceHandlers) });
    expect(await screen.findByText("Aguardando aprovação de desconto")).toBeInTheDocument();
  });
});
