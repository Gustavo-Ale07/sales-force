import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFile } from "../../lib/api-imports";
import type * as ApiImports from "../../lib/api-imports";
import { account, customer, customersPage } from "../../test/fixtures";
import { apiError, callsTo, renderApp, type Handlers } from "../../test/harness";

vi.mock("../../lib/api-imports", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiImports>()),
  downloadFile: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Products = ApiSchema<"ManagementProducts">;

const header = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
};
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

const row = (code: number): Products["items"][number] => ({
  productCode: code,
  name: `PRODUTO ${code}`,
  value: "800.00",
  share: "80.0000",
  cumulative: "80.0000",
  abc: "A",
});

const products = (over: Partial<Products> = {}): Products => ({
  month: "2026-11",
  availableMonths: ["2026-11", "2026-10"],
  syncedAt: header.syncedAt,
  period: "month",
  from: "2026-11",
  to: "2026-11",
  total: "1000.00",
  classes: [
    { abc: "A", count: 1, value: "800.00", share: "80.0" },
    { abc: "B", count: 2, value: "150.00", share: "15.0" },
    { abc: "C", count: 3, value: "50.00", share: "5.0" },
  ],
  items: [row(1)],
  productGroups: [{ code: 10, name: "FITAS" }],
  productSubgroups: [{ code: 11, name: "FITAS CREPE", groupCode: 10 }],
  sellers: [{ code: 7, name: "Vendedor Alfa" }],
  customerName: null,
  ...over,
});

const render = (path = "/gestao?aba=produtos", handlers: Handlers = {}) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role: "manager", managementPanel: true }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /management/month": { body: { ...header, weekStart: "2026-11-30", total: figures, groups: [], sellers: [] } },
      "GET /management/products": { body: products() },
      "GET /management/detail": {
        body: {
          card: "abcA",
          month: "2026-11",
          unit: "money",
          total: "800.00",
          bySeller: [],
          parts: [],
          items: [{ key: "p1", kind: "product", label: "FITA AZUL", number: null, customerCode: null, customerName: null, sellerName: null, date: null, value: "800.00", orderId: null }],
        },
      },
      "GET /customers": { body: customersPage([customer({ code: 55, name: "SEM VENDEDOR LTDA", sellerCode: null })]) },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };

describe("Gestão: Produtos", () => {
  it("shows the class cards and the table, and exports with the period", async () => {
    const { user, calls } = render();
    const table = within(await screen.findByRole("table", { name: "Curva ABC" }, wait));
    expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Produto", "Valor", "Participação", "Acumulada", "Classe"]);
    expect(within(table.getByRole("rowheader", { name: /Produto 1/ }).closest("tr") as HTMLElement).getAllByRole("cell").map((cell) => cell.textContent)).toEqual([
      "800,00",
      "80,00%",
      "80,00%",
      "A",
    ]);
    expect(screen.getByText("2 produtos · 15,0%")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Detalhar Classe/ })).toHaveLength(3);

    await user.click(screen.getByRole("radio", { name: "Trimestre" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/management/products").at(-1)?.search.get("period")).toBe("quarter"), wait);
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(downloadFile).toHaveBeenCalledWith("/management/products.xlsx", { month: "2026-11", period: "quarter" }, "gestao-produtos-2026-11.xlsx");
  }, 30_000);

  it("opens a class with the same filters and period", async () => {
    const { user, calls } = render("/gestao?aba=produtos&periodo=ano&produtoGrupo=10&produtoVendedor=7&cliente=55&grupo=3");
    await user.click(await screen.findByRole("button", { name: /^Detalhar Classe A/ }, wait));
    const dialog = await screen.findByRole("dialog", { name: "Classe A" }, wait);
    expect(await within(dialog).findByRole("list", { name: "Itens" }, wait)).toHaveTextContent("Fita Azul");
    const query = callsTo(calls, "GET", "/management/detail")[0]?.search;
    expect(Object.fromEntries(query ?? [])).toEqual({ card: "abcA", month: "2026-11", period: "year", productGroup: "10", seller: "7", customer: "55" });
  }, 30_000);

  it("filters by customer, including one without a seller, from the single Filtro", async () => {
    const { user, calls } = render();
    await user.click(await screen.findByRole("button", { name: "Filtro" }, wait));
    await user.click(screen.getByRole("button", { name: /Selecionar cliente|Cliente/ }));
    await user.click(await screen.findByRole("button", { name: /55 – / }, wait));
    await user.click(screen.getByRole("button", { name: "Aplicar" }));
    await waitFor(() => expect(callsTo(calls, "GET", "/management/products").at(-1)?.search.get("customer")).toBe("55"), wait);
    expect(screen.getByRole("button", { name: "Filtro · 1" })).toBeInTheDocument();
  }, 30_000);

  it("paginates a long list", async () => {
    const { user } = render(undefined, { "GET /management/products": { body: products({ items: Array.from({ length: 60 }, (_, index) => row(index + 1)) }) } });
    const table = await screen.findByRole("table", { name: "Curva ABC" }, wait);
    expect(within(table).getAllByRole("rowheader")).toHaveLength(50);
    await user.click(screen.getByRole("button", { name: "Próxima página" }));
    expect(within(table).getAllByRole("rowheader")).toHaveLength(10);
  }, 30_000);

  it("shows the empty period and a refused read", async () => {
    render(undefined, { "GET /management/products": { body: products({ items: [], classes: [] }) } });
    expect(await screen.findByText("Sem vendas no período", undefined, wait)).toBeInTheDocument();
    cleanup();
    render(undefined, { "GET /management/products": apiError(403, "forbidden", "Sem permissão") });
    expect(await screen.findByText("Sem permissão", undefined, wait)).toBeInTheDocument();
  }, 30_000);
});
