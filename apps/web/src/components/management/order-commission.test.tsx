import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { account, customer, customerDetail, customersPage, ORDER_ID, orderDetail, orderEntryConfiguration, pricedList, product, productsPage } from "../../test/fixtures";
import { apiError, callsTo, renderApp, type Handler } from "../../test/harness";

afterEach(cleanup);

const commission: ApiSchema<"ManagementOrderCommission"> = {
  available: true,
  outsideForce: false,
  sellerCode: 7,
  sellerName: "Vendedor Alfa",
  base: "950.00",
  commission: "66.50",
  lines: [{ productCode: 2001, productName: "FITA AZUL", gross: "1000.00", discountPercent: "5.00", base: "950.00", ratePercent: "7.00", commission: "66.50", ruleName: "Escalonado" }],
};

const render = (role: "manager" | "seller", managementPanel: boolean, answer: Handler = { body: commission }) =>
  renderApp(`/pedidos/${ORDER_ID}`, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role, managementPanel }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /order-entry/configuration": { body: orderEntryConfiguration },
      "GET /customers/:code": { body: customerDetail() },
      "GET /customers": { body: customersPage([customer()]) },
      "GET /products": { body: productsPage([product({ code: 2001, listPrice: pricedList("12.5") })]) },
      "GET /orders/:id": { body: orderDetail() },
      "GET /management/orders/:id/commission": answer,
    },
  });

const wait = { timeout: 8000 };
const asked = (calls: Parameters<typeof callsTo>[0]) => callsTo(calls, "GET", `/management/orders/${ORDER_ID}/commission`);
const title = () => screen.queryByRole("heading", { name: "Comissão" });

describe("Commission on the order screen", () => {
  it("shows the block to the manager with the panel, with the way to the simulator", async () => {
    render("manager", true);
    const table = await screen.findByRole("table", { name: "Comissão por item" }, wait);
    expect(within(table).getByRole("rowheader", { name: /Fita Azul/ })).toHaveTextContent("Escalonado");
    expect(title()).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Simular" })).toHaveAttribute("href", `/gestao?aba=simulador&pedido=${ORDER_ID}`);
  }, 30_000);

  it.each([
    ["a seller", "seller", false],
    ["a seller even with the flag", "seller", true],
    ["a manager without the panel", "manager", false],
  ] as const)("requests nothing for %s", async (_who, role, panel) => {
    const { calls } = render(role, panel);
    await screen.findByText("Salvar como recorrente", undefined, wait);
    expect(asked(calls)).toHaveLength(0);
    expect(title()).not.toBeInTheDocument();
  }, 30_000);

  it.each([
    ["rules unavailable", { body: { ...commission, available: false, lines: [] } }],
    ["refused", apiError(403, "forbidden", "Sem permissão")],
  ])("hides the block when %s", async (_why, answer) => {
    const { calls } = render("manager", true, answer);
    await waitFor(() => expect(asked(calls).length).toBeGreaterThan(0), wait);
    await waitFor(() => expect(screen.queryByText("Carregando comissão…")).not.toBeInTheDocument(), wait);
    await waitFor(() => expect(title()).not.toBeInTheDocument(), wait);
  }, 30_000);
});
