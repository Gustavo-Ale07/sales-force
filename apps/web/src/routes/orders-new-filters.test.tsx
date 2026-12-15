import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { orderListItem, ordersPage } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

const handlers = {
  "GET /orders": {
    body: ordersPage([orderListItem({ invoiceNumber: 777, sellerName: "MARIA SOUZA", negotiationTypeName: "30/60 DIAS", topName: "Venda Normal" })]),
  },
};

describe("Vendas: filtros Tipo, Nº do pedido e Nº da nota; colunas novas", () => {
  it("sends kind, orderNumber and invoiceNumber from the URL to the API and counts them in Filtro", async () => {
    const { calls } = renderApp("/pedidos?kind=quote&orderNumber=123&invoiceNumber=777", { handlers });
    await screen.findByRole("button", { name: /^Filtro · \d+$/ });
    const search = callsTo(calls, "GET", "/orders").at(-1)?.search;
    expect(search?.get("kind")).toBe("quote");
    expect(search?.get("orderNumber")).toBe("123");
    expect(search?.get("invoiceNumber")).toBe("777");
  });

  it("shows the invoice, seller, negotiation type and operation names", async () => {
    renderApp("/pedidos?period=all", { handlers });
    expect(await screen.findByText("30/60 DIAS")).toBeInTheDocument();
    expect(screen.getAllByText("Venda Normal").length).toBeGreaterThan(0);
    expect(screen.getByText("777")).toBeInTheDocument();
    expect(screen.getByText("Maria Souza")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Tipo de negociação" })).toBeInTheDocument();
  });
});
