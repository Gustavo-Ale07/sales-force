import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { parameterTabsFor } from "../../routes/parameters";
import { workDaysBetween } from "../../routes/days-off";
import { account } from "../../test/fixtures";
import { apiError, callsTo, renderApp, type Handlers } from "../../test/harness";

afterEach(cleanup);

const header = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-20T12:00:00.000Z",
  referenceDate: "2026-11-20",
  groupOptions: [],
  supervisorOptions: [],
};
const figures = {
  goal: "100000.00",
  week: "0.00",
  invoiced: "60000.00",
  openOrders: "0.00",
  total: "60000.00",
  previousBalance: "0.00",
  monthSales: "60000.00",
  missing: "40000.00",
  invoicedPercent: "60.0",
  openPercent: "0.0",
  missingPercent: "40.0",
  totalPercent: "60.0",
  attainedPercent: "60.0",
};

const render = (path: string, handlers: Handlers) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role: "manager", managementPanel: true }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /management/month": { body: { ...header, weekStart: "2026-11-16", total: figures, groups: [], sellers: [] } },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };

describe("Gestão: previsão, prazo, atraso e evolução", () => {
  it("shows where the month should close and the days from order to invoice", async () => {
    render("/gestao", {
      "GET /management/outlook": {
        body: {
          month: "2026-11",
          forecast: {
            expected: "1270000.00",
            low: "533000.00",
            high: "1400000.00",
            goalPercent: "98.5",
            closedDays: 2,
            remainingDays: 1,
            curve: [
              { workDay: 1, current: "1000.00", previous: "900.00" },
              { workDay: 2, current: "2500.00", previous: "1800.00" },
              { workDay: 3, current: null, previous: "3000.00" },
            ],
          },
          leadTimes: [{ month: "2026-11", medianDays: 4.5, invoices: 10 }],
        },
      },
    });
    const card = await screen.findByRole("region", { name: "Deve fechar em" }, wait);
    expect(card).toHaveTextContent("R$ 1,27M");
    expect(card).toHaveTextContent("entre R$ 533K e R$ 1,40M");
    expect(card).toHaveTextContent("98,5%");
    expect(within(card).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("region", { name: "Do pedido à nota" })).toHaveTextContent("Nov/264,5 dias");
  });

  it("says there is no data instead of zero when the forecast does not load", async () => {
    render("/gestao", { "GET /management/outlook": apiError(500, "internal_error", "Falha") });
    const card = await screen.findByRole("region", { name: "Previsão e prazo" }, wait);
    expect(card).toHaveTextContent("Sem dados agora");
    expect(screen.queryByRole("region", { name: "Deve fechar em" })).not.toBeInTheDocument();
  }, 20_000);

  it("lists who should have bought, with a link to the customer", async () => {
    render("/gestao?aba=clientes", {
      "GET /management/customers": {
        body: {
          ...header,
          counts: { total: 0, active: 0, atRisk: 0, stopped: 0 },
          newCustomers: { value: 0, previous: null },
          reactivated: { value: 0, previous: null },
          atRisk: { value: 0, previous: null },
          stopped: { value: 0, previous: null },
          bySeller: [],
          movement: [],
          reactivations: { total: 0, value: "0.00", items: [] },
          atRiskList: { total: 0, value: "0.00", items: [] },
          stoppedList: { total: 0, value: "0.00", items: [] },
        },
      },
      "GET /management/overdue": {
        body: {
          total: 1,
          items: [
            { customerCode: 7, name: "CLIENTE TESTE", city: "CIDADE TESTE", sellerName: "Vendedor Alfa", lastPurchase: "2026-10-05", intervalDays: 30, lateDays: 16, averageOrder: "1234.50" },
          ],
        },
      },
    });
    const card = await screen.findByRole("region", { name: "Já devia ter comprado" }, wait);
    expect(await within(card).findByRole("link", { name: "Cliente Teste" }, wait)).toHaveAttribute("href", "/clientes/7");
    expect(card).toHaveTextContent("Vendedor Alfa");
    expect(card).toHaveTextContent("R$ 1.234,50");
    expect(card).toHaveTextContent("05/10/2026");
  }, 20_000);

  it("shows the evolution of the open state", async () => {
    const { calls } = render("/gestao?aba=regioes&uf=SP", {
      "GET /management/regions": {
        body: { ...header, level: "state", uf: "SP", city: null, neighborhood: null, value: "0.00", share: null, macroRegions: [], areas: [], customers: [], sellers: [], products: [] },
      },
      "GET /management/regions/evolution": {
        body: { uf: "SP", month: "2026-11", months: [{ month: "2026-11", value: "5000.00" }], days: [] },
      },
    });
    const months = await screen.findByRole("region", { name: "Mês a mês" }, wait);
    expect(months).toHaveTextContent("máx. R$ 5,0K");
    expect(screen.getByRole("region", { name: "Dia a dia" })).toHaveTextContent("Sem venda em novembro");
    expect(callsTo(calls, "GET", "/management/regions/evolution")[0]?.search.get("uf")).toBe("SP");
  });
});

describe("Parâmetros: dias sem trabalho", () => {
  it("keeps only Monday to Friday of a period and refuses a very long one", () => {
    expect(workDaysBetween("2026-12-18", "2026-12-21")).toEqual(["2026-12-18", "2026-12-21"]);
    expect(workDaysBetween("2026-01-01", "2026-12-31")).toBeNull();
  });

  it("is offered to the manager of the panel only", () => {
    const has = (role: string, panel: boolean) => parameterTabsFor(role, panel).some((tab) => tab.value === "dias");
    expect([has("manager", true), has("manager", false), has("admin", true)]).toEqual([true, false, false]);
  });

  it("clears a registered day", async () => {
    let days = [{ day: "2026-12-25", kind: "vacation", automatic: false, name: null }];
    const { user, calls } = render("/parametros?aba=dias", {
      "GET /management/days-off": () => ({ body: { days } }),
      "PUT /management/days-off/:day": () => {
        days = [];
        return { body: { days } };
      },
    });
    await user.click(await screen.findByRole("button", { name: /^Remover 25\/12\/2026/ }, wait));
    await waitFor(() => expect(screen.getByText("Nenhum dia registrado")).toBeInTheDocument(), wait);
    expect(callsTo(calls, "PUT", "/management/days-off/2026-12-25")[0]?.body).toEqual({ kind: null });
  });

  it("shows an automatic holiday with its name and mark, and lets the manager say the day is worked", async () => {
    let days = [{ day: "2026-12-25", kind: "holiday", automatic: true, name: "Natal" }];
    const { user, calls } = render("/parametros?aba=dias", {
      "GET /management/days-off": () => ({ body: { days } }),
      "PUT /management/days-off/:day": () => {
        days = [{ day: "2026-12-25", kind: "worked", automatic: false, name: "Natal" }];
        return { body: { days } };
      },
    });
    expect(await screen.findByText("Natal", undefined, wait)).toBeInTheDocument();
    expect(screen.getByText("automático")).toBeInTheDocument();
    // An automatic holiday is not removed: the manager only says it is worked.
    expect(screen.queryByRole("button", { name: /^Remover/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Trabalhamos neste dia" }));
    expect(await screen.findByRole("button", { name: "Voltar ao feriado" }, wait)).toBeInTheDocument();
    expect(screen.queryByText("automático")).not.toBeInTheDocument();
    expect(callsTo(calls, "PUT", "/management/days-off/2026-12-25")[0]?.body).toEqual({ kind: "worked" });
  });

  it("shows no list when it does not load", async () => {
    render("/parametros?aba=dias", { "GET /management/days-off": apiError(500, "internal_error", "Falha") });
    expect(await screen.findByText("Sem dados agora", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Registrar" })).not.toBeInTheDocument();
  }, 20_000);
});
