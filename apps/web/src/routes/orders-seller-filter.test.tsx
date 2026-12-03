import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { orderListItem, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

/** Vendas: the manager (and admin) filter the orders by seller and see the seller under each order (owner 2026-12-03, PAR-1). */
const handlers = {
  "GET /orders": { body: ordersPage([orderListItem({ sellerCode: 7 })]) },
  "GET /sellers": {
    body: {
      items: [
        { code: 7, name: "Vendedor Sete", active: true },
        { code: 8, name: "Vendedor Oito", active: true },
      ],
    },
  },
};

const lastOrdersCall = (calls: ReturnType<typeof renderApp>["calls"]) => callsTo(calls, "GET", "/orders").at(-1)?.search;

describe("Vendas: filtro por vendedor", () => {
  it("the manager picks a seller in the Filtro and the API gets sellerCode; the seller shows under the order", async () => {
    const { user, calls, router } = renderApp("/pedidos", { handlers, role: "manager" });
    expect(await screen.findByText("Vendedor: Vendedor Sete")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Filtro( · \d+)?$/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    await user.click(within(sheet).getByRole("checkbox", { name: "Vendedor Oito" }));
    await user.click(within(sheet).getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(lastOrdersCall(calls)?.get("sellerCode")).toBe("8"));
    expect(router.state.location.search).toMatchObject({ sellerCode: 8 });
  });

  it("a link with sellerCodes sends the list to the API", async () => {
    const { calls } = renderApp("/pedidos?sellerCodes=7,8", { handlers, role: "manager" });
    await screen.findByText("Vendedor: Vendedor Sete");
    expect(lastOrdersCall(calls)?.get("sellerCodes")).toBe("7,8");
  });

  it("the seller has no seller filter and asks nothing about other sellers", async () => {
    const { user, calls } = renderApp("/pedidos", { handlers, role: "seller" });
    await screen.findAllByText(/Comercial Alfa Ltda/);
    await user.click(screen.getByRole("button", { name: /^Filtro( · \d+)?$/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filtro" });
    expect(within(sheet).queryByRole("checkbox", { name: "Vendedor Oito" })).toBeNull();
    expect(within(sheet).queryByText("Vendedor")).toBeNull();
    expect(screen.queryByText(/^Vendedor:/)).toBeNull();
    expect(callsTo(calls, "GET", "/sellers")).toHaveLength(0);
  });
});
