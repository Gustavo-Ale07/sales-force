import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { account, customer, customerDetail, customersPage, ORDER_ID, orderDetail, orderEntryConfiguration, orderItem } from "../test/fixtures";
import { callsTo, renderApp } from "../test/harness";

afterEach(cleanup);

const wait = { timeout: 8000 };

const external = (overrides: Parameters<typeof orderDetail>[0] = {}) =>
  orderDetail({
    status: "sent",
    erpNumber: 27081,
    external: true,
    negotiationTypeCode: 4,
    notes: null,
    freightType: null,
    erpDocument: { total: "1234.56", ipiAmount: null, freightAmount: null, carrierName: null },
    items: [
      orderItem({ lineNo: 1, productCode: 2001, quantity: "1", unit: "UN", unitListPrice: "100", discountPercent: "0", estimatedLineTotal: "100", erpIpiAmount: "10" }),
      orderItem({ lineNo: 2, productCode: 2002, productDescription: "Fita azul", quantity: "3", unit: "", unitListPrice: "50", discountPercent: "0", estimatedLineTotal: "150", erpIpiAmount: null }),
    ],
    ...overrides,
  });

const render = (detail = external(), role: "manager" | "seller" = "seller") =>
  renderApp(`/pedidos/${ORDER_ID}`, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role, managementPanel: false }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /order-entry/configuration": { body: orderEntryConfiguration },
      "GET /customers/:code": { body: customerDetail() },
      "GET /customers": { body: customersPage([customer()]) },
      "GET /orders/:id": { body: detail },
    },
  });

describe("Order born in the ERP", () => {
  it("shows the ERP document: total from the ERP, missing data as a dash, no form", async () => {
    const { calls } = render();
    const total = await screen.findByTestId("erp-total", undefined, wait);
    expect(total).toHaveTextContent("1.234,56");
    expect(screen.getByTestId("erp-ipi")).toHaveTextContent("—");

    const document = screen.getByLabelText("Documento");
    expect(within(document).getByText("Tipo de frete").nextElementSibling).toHaveTextContent("—");
    expect(within(document).getByText("Valor do frete").nextElementSibling).toHaveTextContent("—");
    expect(within(document).getByText("Transportadora").nextElementSibling).toHaveTextContent("—");
    expect(within(document).getByText("Observações").nextElementSibling).toHaveTextContent("—");
    expect(within(document).getByText("Pagamento").nextElementSibling).toHaveTextContent("30 dias");

    const table = screen.getByRole("table", { name: "Itens" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[2]).toHaveTextContent("Fita azul");
    expect(within(rows[2] as HTMLElement).getAllByRole("cell").some((cell) => cell.textContent === "—")).toBe(true);

    expect(screen.queryByText("Sem preço")).not.toBeInTheDocument();
    expect(screen.queryByText(/Selecione/)).not.toBeInTheDocument();
    expect(document.ownerDocument.querySelectorAll("input, textarea, select, [role=combobox]")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Salvar" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Voltar" })).toBeInTheDocument();

    expect(calls.filter((call) => call.path === "/products" || call.path.startsWith("/products/"))).toHaveLength(0);
    expect(callsTo(calls, "GET", "/management/orders/" + ORDER_ID + "/commission")).toHaveLength(0);
  }, 30_000);

  it("keeps the ERP total even when it differs from the sum of the lines, and shows the freight the ERP gave", async () => {
    render(
      external({
        freightType: "CIF",
        notes: "Entregar pela manhã",
        erpDocument: { total: "999.99", ipiAmount: "12.50", freightAmount: "80", carrierName: "Transportes Rápido" },
      }),
    );
    expect(await screen.findByTestId("erp-total", undefined, wait)).toHaveTextContent("999,99");
    expect(screen.getByTestId("erp-ipi")).toHaveTextContent("12,50");
    const document = screen.getByLabelText("Documento");
    expect(within(document).getByText("Tipo de frete").nextElementSibling).toHaveTextContent("CIF");
    expect(within(document).getByText("Valor do frete").nextElementSibling).toHaveTextContent("80,00");
    expect(within(document).getByText("Transportadora").nextElementSibling).toHaveTextContent("Transportes Rápido");
    expect(within(document).getByText("Observações").nextElementSibling).toHaveTextContent("Entregar pela manhã");
  }, 30_000);

  it("keeps the manager commission block on the ERP order", async () => {
    renderApp(`/pedidos/${ORDER_ID}`, {
      handlers: {
        "GET /auth/session": {
          body: { authenticated: true, authMode: "dev", account: { ...account, role: "manager", managementPanel: true }, expiresAt: "2026-12-30T20:00:00.000Z" },
        },
        "GET /order-entry/configuration": { body: orderEntryConfiguration },
        "GET /customers/:code": { body: customerDetail() },
        "GET /orders/:id": { body: external() },
        "GET /management/orders/:id/commission": {
          body: {
            available: true,
            sellerCode: 7,
            sellerName: "Vendedor Alfa",
            base: "250.00",
            commission: "17.50",
            lines: [{ productCode: 2001, productName: "FITA AZUL", gross: "250.00", discountPercent: "0.00", base: "250.00", ratePercent: "7.00", commission: "17.50", ruleName: "Escalonado" }],
          },
        },
      },
    });
    expect(await screen.findByRole("table", { name: "Comissão por item" }, wait)).toBeInTheDocument();
    expect(screen.getByTestId("erp-total")).toHaveTextContent("1.234,56");
  }, 30_000);

  it("shows a dash for the total when the ERP gave no document", async () => {
    render(external({ erpDocument: undefined }));
    await waitFor(() => expect(screen.getByTestId("erp-total")).toHaveTextContent("—"), wait);
  }, 30_000);
});
