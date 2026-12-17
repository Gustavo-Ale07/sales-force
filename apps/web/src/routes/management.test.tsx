import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFile } from "../lib/api-imports";
import type * as ApiImports from "../lib/api-imports";
import {
  againstMonths,
  amountCell,
  attainmentTone,
  axisStep,
  parseManagementSearch,
  previousMonthName,
  thousands,
} from "../lib/management";
import { account } from "../test/fixtures";
import { apiError, renderApp, type Handlers } from "../test/harness";

vi.mock("../lib/api-imports", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiImports>()),
  downloadFile: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Figures = ApiSchema<"ManagementFigures">;
type Month = ApiSchema<"ManagementMonth">;

const figures = (over: Partial<Figures> = {}): Figures => ({
  goal: "100000.00",
  week: "1500.00",
  invoiced: "60000.00",
  openOrders: "10000.00",
  total: "70000.00",
  previousBalance: "0.00",
  monthSales: "70000.00",
  missing: "30000.00",
  invoicedPercent: "60.0",
  openPercent: "10.0",
  missingPercent: "30.0",
  totalPercent: "70.0",
  attainedPercent: "70.0",
  ...over,
});

const seller = (code: number, name: string, over: Partial<Figures> = {}, place = true): ApiSchema<"ManagementSellerRow"> => ({
  sellerCode: code,
  name,
  region: place ? `Região ${code}` : null,
  supervisor: place ? { code: 900, name: "Supervisor Beta" } : null,
  group: null,
  figures: figures(over),
});

const sellers = [
  seller(1, "Adriana", { monthSales: "20000.00", attainedPercent: "109.0" }),
  seller(2, "Bruno", { monthSales: "90000.00", attainedPercent: "80.0", week: "0.00" }, false),
  ...Array.from({ length: 13 }, (_, index) => seller(10 + index, `Vendedor ${index + 10}`, { monthSales: "100.00", goal: null, attainedPercent: null })),
];

const month = (over: Partial<Month> = {}): Month => ({
  month: "2026-11",
  availableMonths: ["2026-11", "2026-10"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  weekStart: "2026-11-30",
  referenceDate: "2026-11-30",
  total: figures(),
  groups: [{ code: 3, name: "Televendas", figures: figures({ invoicedPercent: "105.4" }) }],
  groupOptions: [{ code: 3, name: "Televendas" }],
  supervisorOptions: [{ code: 900, name: "Supervisor Beta" }],
  sellers,
  ...over,
});

const comparison = { value: "345123.45", percent: "-3.3", againstFrom: "2026-06", againstTo: "2026-08" };

const detail = (code: number): ApiSchema<"ManagementSellerDetail"> => ({
  month: "2026-11",
  seller: { sellerCode: code, name: code === 2 ? "Bruno" : "Adriana", region: "Região 1", supervisor: { code: 900, name: "Supervisor Beta" }, group: null },
  figures: figures({ attainedPercent: "101.7" }),
  performance: { level: "high", percent: "10.1" },
  productCount: 86,
  productCountDelta: 7,
  evolution: {
    year: 2026,
    previousYear: 2025,
    months: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      current: index < 11 ? "84000.00" : null,
      previous: "70000.00",
      goal: "120000.00",
    })),
  },
  comparisons: {
    quarter: comparison,
    semester: { ...comparison, againstFrom: "2025-12", againstTo: "2026-05", percent: "10.6" },
    year: { ...comparison, againstFrom: "2025-01", againstTo: "2025-11", percent: null },
  },
  topProducts: [{ productCode: 1, name: "Forminha nº 6", value: "28400.00" }],
});

const panelSession = (managementPanel: boolean) => ({
  body: {
    authenticated: true,
    authMode: "dev",
    account: { ...account, role: "manager", managementPanel },
    expiresAt: "2026-12-30T20:00:00.000Z",
  },
});

const render = (path: string, granted = true, handlers: Handlers = {}) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": panelSession(granted),
      "GET /management/month": { body: month() },
      "GET /management/sellers/:code": (_request, params) => ({ body: detail(Number(params.code)) }),
      ...handlers,
    },
  });

const panelCalls = (calls: { path: string }[]) => calls.filter((call) => call.path.startsWith("/management"));
const wait = { timeout: 8000 };

describe("Gestão: access", () => {
  it("shows no menu item, refuses the address and requests nothing without the grant", async () => {
    const { calls } = render("/gestao", false);
    expect(await screen.findByText("Acesso negado", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Gestão" })).not.toBeInTheDocument();
    expect(panelCalls(calls)).toHaveLength(0);
  });

  it("shows the menu item and the page with the grant", async () => {
    render("/gestao");
    expect(await screen.findByRole("heading", { level: 1, name: "Gestão" }, wait)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Gestão" })).toHaveAttribute("href", "/gestao");
  });

  it("shows the forbidden state when the server denies the call", async () => {
    render("/gestao", true, { "GET /management/month": apiError(403, "forbidden", "Sem permissão") });
    expect(await screen.findByText("Sem permissão", undefined, wait)).toBeInTheDocument();
  });
});

describe("Gestão: Mês", () => {
  it("renders the cards, the columns, the totals first and 14 representatives until Ver todos", async () => {
    const { user } = render("/gestao");
    const table = within(await screen.findByRole("table", { name: "Representantes" }, wait));
    expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Representante",
      "Objetivo",
      "Semana",
      "Faturado (sem IPI)",
      "Na empresa",
      "Total",
      "Saldo anteriorpedidos até outubro",
      "Vendas de novembro (sem IPI)",
      "Atingido",
    ]);
    const names = table.getAllByRole("rowheader").map((cell) => cell.textContent);
    expect(names.slice(0, 4)).toEqual(["Geral", "Televendas", "AdrianaRegião 1 · Supervisor Beta", "Bruno"]);
    expect(names).toHaveLength(2 + 14);
    const bruno = within(table.getByRole("rowheader", { name: "Bruno" }).closest("tr") as HTMLElement);
    // Week and previous balance are zero.
    expect(bruno.getAllByText("—")).toHaveLength(2);
    expect(bruno.getByText("90.000,00")).toBeInTheDocument();

    expect(screen.getByRole("heading", { name: "Faturado em novembro (sem IPI)" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /Do objetivo: 60,0% faturado/ })).toBeInTheDocument();
    expect(screen.getByText("semana de 30/11")).toBeInTheDocument();
    expect(screen.getByText("em 30/11")).toBeInTheDocument();
    // Under the card and under the column.
    expect(screen.getAllByText("pedidos até outubro")).toHaveLength(2);
    expect(screen.getByText("70,0% do objetivo")).toBeInTheDocument();
    const groups = within(screen.getByRole("heading", { name: "Grupos" }).closest("section") as HTMLElement);
    expect(groups.getByRole("img", { name: "Objetivo batido" })).toBeInTheDocument();
    for (const name of ["Clientes", "Regiões", "Comissão"]) expect(screen.getByRole("tab", { name })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Ver todos" }));
    expect(table.getAllByRole("rowheader")).toHaveLength(2 + 15);
  });

  it("omits the Grupos card and the Filtro button when the ERP has no group or supervisor", async () => {
    render("/gestao", true, { "GET /management/month": { body: month({ groups: [], groupOptions: [], supervisorOptions: [] }) } });
    await screen.findByRole("table", { name: "Representantes" }, wait);
    expect(screen.queryByRole("heading", { name: "Grupos" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Filtro" })).not.toBeInTheDocument();
  });

  it("keeps month and filters in the address and exports with them", async () => {
    const { user, calls, router } = render("/gestao?grupo=3");
    await screen.findByRole("table", { name: "Representantes" }, wait);
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Mês" }), "Outubro de 2026");
    await waitFor(() => expect(router.state.location.search).toMatchObject({ mes: "2026-10", grupo: 3 }));
    await waitFor(() => expect(panelCalls(calls).length).toBeGreaterThan(1));
    const last = calls.filter((call) => call.path === "/management/month").at(-1);
    expect(last?.search.get("month")).toBe("2026-10");
    expect(last?.search.get("group")).toBe("3");
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(downloadFile).toHaveBeenCalledWith("/management/month.xlsx", { month: "2026-11", group: 3 }, "gestao-2026-11.xlsx");
  });

  it("shows only the short empty state while there is nothing synced", async () => {
    render("/gestao", true, { "GET /management/month": { body: month({ syncedAt: null, sellers: [], groups: [] }) } });
    expect(await screen.findByText("Sem dados ainda", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Exportar" })).not.toBeInTheDocument();
  });
});

describe("Gestão: Representantes", () => {
  it("lists by sales, opens the first one and switches on selection", async () => {
    const { user, calls, router } = render("/gestao?aba=representantes");
    const list = within((await screen.findByRole("heading", { name: "Vendas de novembro (sem IPI)" }, wait)).closest("section") as HTMLElement);
    const items = list.getAllByRole("listitem");
    expect(items).toHaveLength(10);
    expect(items[0]).toHaveTextContent("Bruno");
    expect(items[1]).toHaveTextContent("Adriana");

    expect(await screen.findByRole("heading", { level: 2, name: "Bruno" }, wait)).toBeInTheDocument();
    expect(screen.getByText("Alta")).toBeInTheDocument();
    expect(screen.getByText("média de 6 meses")).toBeInTheDocument();
    expect(screen.getByText("Produtos vendidos")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /Vendas por mês de Bruno em 2026/ })).toBeInTheDocument();
    expect(screen.getByText("contra jun a ago")).toBeInTheDocument();
    expect(screen.getByText("contra dez a mai")).toBeInTheDocument();
    // The year has nothing to compare with: it is not shown.
    expect(screen.queryByText("contra 2025")).not.toBeInTheDocument();
    expect(screen.getAllByText("R$ 345 mil")).toHaveLength(2);
    expect(screen.getByText("28.400")).toBeInTheDocument();
    expect(screen.queryByText("Carteira")).not.toBeInTheDocument();
    expect(screen.queryByText("Clientes atendidos")).not.toBeInTheDocument();

    await user.click(list.getByRole("button", { name: /Adriana/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "Adriana" }, wait)).toBeInTheDocument();
    expect(router.state.location.search).toMatchObject({ aba: "representantes", representante: 1 });
    expect(calls.some((call) => call.path === "/management/sellers/1" && call.search.get("month") === "2026-11")).toBe(true);
  });

  it("opens the month's composition from the evolution chart, like the card, only for the page's month", async () => {
    const { user, router } = render("/gestao?aba=representantes");
    const buttons = await screen.findAllByRole("button", { name: /^Detalhar Novembro/ }, wait);
    expect(buttons).toHaveLength(1);
    await user.click(buttons[0]!);
    expect(router.state.location.search).toMatchObject({ aba: "representantes", detalhe: "monthSales", detalheVendedor: 2 });
  });

  it("shows the portfolio and the customers served when the server has them", async () => {
    const portfolio = { counts: { active: 81, atRisk: 12, stopped: 19, total: 112 }, newCustomers: 3, reactivated: 4, served: 48, servedDelta: 5 };
    render("/gestao?aba=representantes", true, {
      "GET /management/sellers/:code": (_request, params) => ({ body: { ...detail(Number(params.code)), portfolio } }),
    });
    const served = await screen.findByRole("group", { name: "Clientes atendidos" }, wait);
    expect(served).toHaveTextContent("48 / 112");
    expect(served).toHaveTextContent("alta de5contra outubro");
    expect(screen.getByRole("img", { name: "Carteira de Bruno: 81 ativos, 12 em risco, 19 parados" })).toBeInTheDocument();
    expect(screen.getByText("Reativados").parentElement).toHaveTextContent("4");
    for (const name of [/^Detalhar Performance: Alta$/, /^Detalhar Clientes atendidos: 48$/, /^Detalhar Produtos vendidos: 86$/]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-haspopup", "dialog");
    }
  });
});

describe("Gestão: formatting", () => {
  it("formats cells, thousands, months and tones", () => {
    expect(amountCell("1234.5")).toBe("1.234,50");
    expect(amountCell("0.00")).toBe("—");
    expect(amountCell(null)).toBe("—");
    expect(thousands("1162000.00")).toBe("1.162");
    expect(previousMonthName("2026-01")).toBe("dezembro");
    expect(againstMonths("2025-12", "2026-05")).toBe("contra dez a mai");
    expect([attainmentTone("79.9"), attainmentTone("80.0"), attainmentTone("99.9"), attainmentTone("100.0")]).toEqual(["bad", "warn", "warn", "good"]);
    expect(axisStep(150_000)).toBe(40_000);
    expect(axisStep(0)).toBe(1000);
  });

  it("drops invalid search params", () => {
    expect(parseManagementSearch({ aba: "outra", mes: "2026-13", grupo: "x", supervisor: -1 })).toEqual({});
  });
});
