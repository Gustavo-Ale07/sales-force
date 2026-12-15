import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { parseAmountText, parsePercentText } from "../../lib/management";
import { account, ORDER_ID, ordersPage, productsPage } from "../../test/fixtures";
import { callsTo, renderApp, type Handlers } from "../../test/harness";

afterEach(cleanup);

const figures = {
  goal: null,
  week: "0.00",
  invoiced: "0.00",
  openOrders: "0.00",
  total: "0.00",
  previousBalance: "0.00",
  monthSales: "0.00",
  missing: null,
  invoicedPercent: null,
  openPercent: null,
  missingPercent: null,
  totalPercent: null,
  attainedPercent: null,
};

const loaded: ApiSchema<"ManagementOrderCommission"> = {
  available: true,
  outsideForce: false,
  sellerCode: 7,
  sellerName: "Vendedor Alfa",
  base: "950.00",
  commission: "66.50",
  lines: [{ productCode: 2001, productName: "FITA AZUL", gross: "1000.00", discountPercent: "5.00", base: "950.00", ratePercent: "7.00", commission: "66.50", ruleName: "Escalonado" }],
};

const render = (path = "/gestao?aba=simulador", handlers: Handlers = {}) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role: "manager", managementPanel: true }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /management/month": {
        body: {
          month: "2026-11",
          availableMonths: ["2026-11"],
          syncedAt: "2026-11-30T12:00:00.000Z",
          referenceDate: "2026-11-30",
          groupOptions: [],
          supervisorOptions: [],
          weekStart: "2026-11-30",
          total: figures,
          groups: [],
          sellers: [],
        },
      },
      "GET /sellers": { body: { items: [{ code: 7, name: "Vendedor Alfa", active: true }, { code: 8, name: "Antigo", active: false }] } },
      "GET /products": { body: productsPage([]) },
      "GET /orders": { body: ordersPage([]) },
      "GET /management/orders/:id/commission": { body: loaded },
      "POST /management/commission/simulate": (request) => {
        const body = request.body as ApiSchema<"CommissionSimulationRequest">;
        return {
          body: {
            available: true,
            scenarios: body.scenarios.map((scenario, index) => ({
              discountPercent: scenario.discountPercent,
              base: "950.00",
              commission: `${66 - index}.00`,
              ratePercent: "7.00",
            })),
          },
        };
      },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };
const column = (name: string) => screen.getByRole("group", { name });

describe("Gestão: Simulador", () => {
  it("reads typed amounts and percents as text", () => {
    expect(parseAmountText("1.234,50")).toBe("1234.50");
    expect(parseAmountText("R$ 99")).toBe("99");
    expect(parseAmountText("12.5")).toBeNull();
    expect(parsePercentText("")).toBe("0");
    expect(parsePercentText("15,46%")).toBe("15.46");
    expect(parsePercentText("101")).toBeNull();
  });

  it("starts from an order and compares the current discount with another side by side", async () => {
    const { user, calls } = render(`/gestao?aba=simulador&pedido=${ORDER_ID}`);
    expect(await screen.findByRole("textbox", { name: "Valor do item 1 (R$)" }, wait)).toHaveValue("1000");
    expect(screen.getByRole("textbox", { name: "Desconto do item 1 (%)" })).toHaveValue("5");
    await waitFor(() => expect(column("Atual")).toHaveTextContent("R$ 66,00"), wait);
    expect(column("Cenário 1")).toHaveTextContent("—");

    await user.type(screen.getByRole("textbox", { name: "Desconto do cenário 2 (%)" }), "10,5");
    await waitFor(() => expect(column("Cenário 2")).toHaveTextContent("R$ 65,00"), wait);
    expect(column("Cenário 1")).toHaveTextContent("—");
    expect(callsTo(calls, "POST", "/management/commission/simulate").at(-1)?.body).toEqual({
      sellerCode: 7,
      lines: [{ productCode: 2001, gross: "1000", discountPercent: "5" }],
      scenarios: [{ discountPercent: null }, { discountPercent: "10.5" }],
    });
    // Screen without month, filter or export.
    expect(screen.queryByRole("button", { name: "Exportar" })).not.toBeInTheDocument();
  }, 30_000);

  it("asks nothing until there is a representative and a value", async () => {
    const { user, calls } = render();
    await user.type(await screen.findByRole("textbox", { name: "Valor do item 1 (R$)" }, wait), "100");
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(callsTo(calls, "POST", "/management/commission/simulate")).toHaveLength(0);
    await user.click(screen.getByRole("combobox", { name: "Representante" }));
    expect(screen.queryByRole("option", { name: /Antigo/ })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("option", { name: /Vendedor Alfa/ }, wait));
    await waitFor(() => expect(callsTo(calls, "POST", "/management/commission/simulate").at(-1)?.body).toMatchObject({ lines: [{ productCode: null, gross: "100", discountPercent: "0" }] }), wait);
  }, 30_000);

  it("shows no commission for a seller whose commission is calculated outside the Force", async () => {
    render(`/gestao?aba=simulador&pedido=${ORDER_ID}`, {
      "POST /management/commission/simulate": {
        body: { available: true, outsideForce: true, scenarios: [{ discountPercent: null, base: "950.00", commission: "0.00", ratePercent: null }] },
      },
    });
    await screen.findByRole("textbox", { name: "Valor do item 1 (R$)" }, wait);
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(column("Atual")).toHaveTextContent("—");
    expect(column("Atual")).not.toHaveTextContent("0,00");
    expect(column("Atual")).not.toHaveTextContent("950,00");
  }, 30_000);

  it("says when the rules are not available", async () => {
    render(`/gestao?aba=simulador&pedido=${ORDER_ID}`, { "POST /management/commission/simulate": { body: { available: false, scenarios: [] } } });
    expect(await screen.findByText("Comissão indisponível", undefined, wait)).toBeInTheDocument();
  }, 30_000);
});
