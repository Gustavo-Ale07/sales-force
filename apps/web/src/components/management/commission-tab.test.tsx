import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadFile } from "../../lib/api-imports";
import type * as ApiImports from "../../lib/api-imports";
import { account } from "../../test/fixtures";
import { apiError, renderApp, type Handlers } from "../../test/harness";

vi.mock("../../lib/api-imports", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiImports>()),
  downloadFile: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

type Commission = ApiSchema<"ManagementCommission">;
type Seller = Commission["sellers"][number];

const seller = (code: number, name: string, over: Partial<Seller> = {}): Seller => ({
  sellerCode: code,
  name,
  region: `Região ${code}`,
  invoiced: "4500.30",
  outsideForce: false,
  conventional: "230.00",
  promo: "15.00",
  billing: "0.00",
  payable: "245.00",
  forecast: "300.00",
  averageDiscountPercent: "6.0",
  bands: [
    { ruleCode: 1, ruleName: "Escalonado", groups: [], floorPercent: null, ceilingPercent: "0.00", ratePercent: "10.00", base: "2000.00", value: "200.00" },
    { ruleCode: 1, ruleName: "Escalonado", groups: [], floorPercent: "10.10", ceilingPercent: "11.10", ratePercent: "4.00", base: "600.00", value: "24.00" },
    { ruleCode: 2, ruleName: "Linha especial", groups: ["FITAS", "COLAS"], floorPercent: "15.46", ceilingPercent: null, ratePercent: "0.00", base: "400.00", value: "6.00" },
  ],
  promoBase: "500.00",
  ...over,
});

const header = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
};

const commission = (over: Partial<Commission> = {}): Commission => ({
  ...header,
  total: { invoiced: "4500.30", conventional: "225.00", promo: "15.00", billing: "0.00", payable: "240.00", forecast: "410.00" },
  sellers: [
    seller(1, "Adriana"),
    seller(2, "Bruno", { invoiced: "0.00", conventional: "-5.00", promo: "0.00", payable: "-5.00", forecast: "0.00", averageDiscountPercent: null, bands: [], promoBase: "0.00" }),
  ],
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

const render = (handlers: Handlers = {}) =>
  renderApp("/gestao?aba=comissao", {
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
      "GET /management/commission": { body: commission() },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };
const rowOf = (table: ReturnType<typeof within>, name: RegExp) => within(table.getByRole("rowheader", { name }).closest("tr") as HTMLElement);
const texts = (row: ReturnType<typeof within>) => row.getAllByRole("cell").map((cell: HTMLElement) => cell.textContent);

describe("Gestão: Comissão", () => {
  it("shows the totals, the representatives and the panel of the selected one, and exports", async () => {
    const { user } = render();
    const table = within(await screen.findByRole("table", { name: "Representantes" }, wait));
    expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Representante",
      "Faturado",
      "Desconto médio",
      "Convencional",
      "Promo",
      "A pagar",
      "Previsto",
    ]);
    expect(texts(rowOf(table, /Adriana/))).toEqual(["4.500,30", "6,0%", "230,00", "15,00", "245,00", "300,00"]);
    expect(screen.getByText("R$ 240,00")).toBeInTheDocument();
    expect(screen.getByText("R$ 410,00")).toBeInTheDocument();
    // Billing is zero: no card, no column.
    expect(screen.queryByText("Faturamento")).not.toBeInTheDocument();
    expect(screen.queryByText(/IR retido/)).not.toBeInTheDocument();

    const panel = within(screen.getByRole("table", { name: "Comissão de Adriana" }));
    expect(panel.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(expect.arrayContaining(["Desconto", "Comissão", "Base", "Valor"]));
    expect(texts(rowOf(panel, /^até 0%$/))).toEqual(["10%", "2.000,00", "200,00"]);
    expect(texts(rowOf(panel, /^10,1% a 11,1%$/))).toEqual(["4%", "600,00", "24,00"]);
    expect(texts(rowOf(panel, /^acima de 15,46%$/))).toEqual(["0%", "400,00", "6,00"]);
    expect(panel.getByRole("columnheader", { name: /Linha especial/ })).toHaveTextContent("Fitas · Colas");
    expect(texts(rowOf(panel, /^Convencional$/))).toEqual(["", "3.000,00", "230,00"]);
    expect(texts(rowOf(panel, /^Promo$/))).toEqual(["", "500,00", "15,00"]);

    await user.click(table.getByRole("button", { name: /Bruno/ }));
    expect(table.getByRole("button", { name: /Bruno/ })).toHaveAttribute("aria-current", "true");
    const other = within(screen.getByRole("table", { name: "Comissão de Bruno" }));
    expect(texts(rowOf(other, /^Convencional$/))).toEqual(["", "—", "-5,00"]);

    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(downloadFile).toHaveBeenCalledWith("/management/commission.xlsx", { month: "2026-11" }, "gestao-comissao-2026-11.xlsx");
  });

  it("lists a seller with commission outside the Force with dashes, no detail and unchanged totals", async () => {
    const outside = seller(3, "Carlos", {
      outsideForce: true,
      conventional: null,
      promo: null,
      billing: null,
      payable: null,
      forecast: null,
      bands: [],
      promoBase: "0.00",
    });
    const base = commission();
    const { user } = render({ "GET /management/commission": { body: { ...base, sellers: [...base.sellers, outside] } } });
    const table = within(await screen.findByRole("table", { name: "Representantes" }, wait));
    expect(texts(rowOf(table, /Carlos/))).toEqual(["4.500,30", "6,0%", "—", "—", "—", "—"]);
    // Totals come from the server as sent.
    expect(screen.getByText("R$ 240,00")).toBeInTheDocument();
    expect(screen.getByText("R$ 410,00")).toBeInTheDocument();

    await user.click(table.getByRole("button", { name: /Carlos/ }));
    expect(screen.getByRole("heading", { name: "Carlos" })).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Comissão de Carlos" })).not.toBeInTheDocument();
    expect(screen.queryByText("A pagar", { selector: "span" })).not.toBeInTheDocument();
  });

  it("keeps the list mounted, scrolled and sticky when another representative is chosen", async () => {
    const { user } = render();
    const table = await screen.findByRole("table", { name: "Representantes" }, wait);
    const scroller = table.closest<HTMLElement>("[role=region]");
    expect(scroller).toHaveClass("overflow-auto", "lg:flex-1", "lg:min-h-0");
    expect(table.querySelector("thead")).toHaveClass("sticky", "top-0");
    expect(screen.getByRole("region", { name: "Detalhe de Adriana" })).toHaveClass("lg:overflow-y-auto");
    expect(table.closest("[data-split-pane]")).toHaveClass("lg:h-[var(--split-h,70vh)]");

    const row = within(table).getByRole("rowheader", { name: /Bruno/ }).closest("tr");
    scroller!.scrollTop = 120;
    await user.click(within(table).getByRole("button", { name: /Bruno/ }));
    await screen.findByRole("table", { name: "Comissão de Bruno" });
    expect(screen.getByRole("table", { name: "Representantes" })).toBe(table);
    expect(table.closest("[role=region]")).toBe(scroller);
    expect(within(table).getByRole("rowheader", { name: /Bruno/ }).closest("tr")).toBe(row);
    expect(scroller!.scrollTop).toBe(120);
  });

  it("shows the billing card, column and line only when there is billing", async () => {
    render({
      "GET /management/commission": {
        body: commission({
          total: { invoiced: "4500.30", conventional: "230.00", promo: "15.00", billing: "100.00", payable: "345.00", forecast: "400.00" },
          sellers: [seller(1, "Adriana", { billing: "100.00", payable: "345.00" })],
        }),
      },
    });
    const table = within(await screen.findByRole("table", { name: "Representantes" }, wait));
    expect(table.getByRole("columnheader", { name: "Faturamento" })).toBeInTheDocument();
    expect(texts(rowOf(within(screen.getByRole("table", { name: "Comissão de Adriana" })), /^Faturamento$/))).toEqual(["", "", "100,00"]);
    expect(screen.getByText("R$ 100,00")).toBeInTheDocument();
  });

  it("shows the empty state while never synced", async () => {
    render({ "GET /management/commission": { body: commission({ syncedAt: null, sellers: [] }) } });
    expect(await screen.findByText("Sem dados ainda", undefined, wait)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows the empty state of a month without commission", async () => {
    render({ "GET /management/commission": { body: commission({ sellers: [] }) } });
    expect(await screen.findByText("Sem comissão no mês", undefined, wait)).toBeInTheDocument();
  });

  it("shows the error of a refused read", async () => {
    render({ "GET /management/commission": apiError(403, "forbidden", "Sem permissão") });
    expect(await screen.findByText("Sem permissão", undefined, wait)).toBeInTheDocument();
  });
});
