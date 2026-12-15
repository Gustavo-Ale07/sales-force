import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { account } from "../../test/fixtures";
import { apiError, renderApp, type Handlers } from "../../test/harness";

afterEach(cleanup);

type Customers = ApiSchema<"ManagementCustomers">;
type Item = ApiSchema<"PortfolioCustomer">;

const item = (code: number, over: Partial<Item> = {}): Item => ({
  customerCode: code,
  name: `CLIENTE ${code}`,
  city: "RECIFE",
  sellerName: "Vendedor Alfa",
  months: 5,
  value: "6400.00",
  ...over,
});

const list = (items: Item[], total = items.length, value = "214000.00") => ({ total, value, items });

const header = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
};

const customers = (over: Partial<Customers> = {}): Customers => ({
  ...header,
  counts: { active: 1386, atRisk: 412, stopped: 682, total: 2480 },
  newCustomers: { value: 26, previous: 22 },
  reactivated: { value: 37, previous: null },
  atRisk: { value: 412, previous: 394 },
  stopped: { value: 682, previous: 678 },
  bySeller: [{ sellerCode: 1, name: "Claudio", active: 22, atRisk: 11, stopped: 34, activePercent: "32.8" }],
  movement: Array.from({ length: 12 }, (_, index) => ({
    month: index === 0 ? "2025-12" : `2026-${String(index).padStart(2, "0")}`,
    newCustomers: 26,
    reactivated: 37,
    stopped: 41,
  })),
  reactivations: list([item(1, { months: 9, value: "4380.00" })], 1, "4380.00"),
  atRiskList: list(Array.from({ length: 7 }, (_, index) => item(10 + index)), 412),
  stoppedList: list([], 0, "0.00"),
  ...over,
});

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

const render = (handlers: Handlers = {}, path = "/gestao?aba=clientes") =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: {
          authenticated: true,
          authMode: "dev",
          account: { ...account, role: "manager", managementPanel: true },
          expiresAt: "2026-12-30T20:00:00.000Z",
        },
      },
      "GET /management/month": { body: { ...header, weekStart: "2026-11-30", total: figures, groups: [], sellers: [] } },
      "GET /management/customers": { body: customers() },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };

describe("Gestão: Clientes", () => {
  it("shows the figures against the previous month, the portfolio and the movement", async () => {
    render();
    const atRisk = await screen.findByRole("group", { name: "Em risco · 3 a 6 meses sem comprar" }, wait);
    expect(atRisk).toHaveTextContent("412");
    expect(atRisk).toHaveTextContent("alta de18contra outubro");
    // Unknown previous month: no variation is invented.
    expect(screen.getByRole("group", { name: "Reativados" })).toHaveTextContent("—contra outubro");
    expect(screen.getByRole("img", { name: "Carteira: 1.386 ativos, 412 em risco, 682 parados" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /Claudio/ })).toHaveTextContent("33%");
    expect(screen.getByRole("table", { name: "Movimento da carteira por mês" })).toHaveTextContent("Novembro de 2026263741");
    expect(screen.getByText("Entraram em novembro").parentElement).toHaveTextContent("63");
    expect(screen.getByText("+22")).toBeInTheDocument();
  });

  it("opens the card of the current month from a movement segment and shows the box on hover", async () => {
    const { user, router } = render();
    const segment = await screen.findByRole("button", { name: "Detalhar Novos no gráfico, novembro: 26" }, wait);
    await user.hover(segment);
    expect(screen.getByRole("tooltip")).toHaveTextContent("Resultado");
    await user.click(segment);
    expect(router.state.location.search).toMatchObject({ aba: "clientes", detalhe: "newCustomers" });
  });

  it("lists five customers until Ver todos and says what each list is worth", async () => {
    const { user } = render();
    const card = await screen.findByRole("region", { name: "Em risco" }, wait);
    expect(card).toHaveTextContent("Compravam R$ 214 mil por mês");
    expect(card).toHaveTextContent("Recife · há 5 meses · Vendedor Alfa");
    expect(card).toHaveTextContent("R$ 6.400/mês");
    expect(within(card).getAllByRole("listitem")).toHaveLength(5);
    await user.click(within(card).getByRole("button", { name: "Ver todos: Em risco" }));
    expect(within(card).getAllByRole("listitem")).toHaveLength(7);
    expect(card).toHaveTextContent("7 de 412");
    expect(screen.getByText("Nenhum cliente")).toBeInTheDocument();
  });

  it("shows no zero while the purchases were never read", async () => {
    render({ "GET /management/customers": { body: customers({ syncedAt: null }) } });
    expect(await screen.findByText("Sem dados ainda", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByText("Movimento")).not.toBeInTheDocument();
  });

  it("shows the error with a retry", async () => {
    render({ "GET /management/customers": apiError(500, "internal_error", "Falha") });
    expect(await screen.findByRole("button", { name: /Tentar/ }, wait)).toBeInTheDocument();
  }, 20_000);

  it("shows the forbidden state on 403", async () => {
    render({ "GET /management/customers": apiError(403, "forbidden", "Sem permissão") });
    expect(await screen.findByText("Sem permissão", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByText("Movimento")).not.toBeInTheDocument();
  }, 20_000);
});
