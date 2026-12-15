import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { customer, customersPage, orderListItem, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

describe("Cabeçalhos de coluna: menu de ordenação no servidor", () => {
  it("Vendas: Cliente > Ordenar Z → A sorts by the API and the URL, and the period stays", async () => {
    const { user, calls, router } = renderApp("/pedidos?period=all", { handlers: { "GET /orders": { body: ordersPage([orderListItem()]) } } });
    await user.click(await screen.findByRole("button", { name: "Cliente" }));
    await user.click(await screen.findByRole("button", { name: "Ordenar Z → A" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/orders").at(-1)?.search.get("sort")).toBe("-customer"));
    expect(router.state.location.search).toMatchObject({ sort: "-customer", period: "all" });
  });

  it("Clientes: Código > Ordenar menor → maior sorts by code", async () => {
    const { user, calls } = renderApp("/clientes", { handlers: { "GET /customers": { body: customersPage([customer()]) } } });
    await user.click(await screen.findByRole("button", { name: "Código" }));
    await user.click(await screen.findByRole("button", { name: "Ordenar menor → maior" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/customers").at(-1)?.search.get("sort")).toBe("code"));
  });
});
