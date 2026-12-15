import type { ApiSchema } from "@salesforce/contracts/client";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadFile } from "../../lib/api-imports";
import type * as ApiImports from "../../lib/api-imports";
import { account } from "../../test/fixtures";
import { apiError, renderApp, type Handlers } from "../../test/harness";
import { shortMoney } from "./regions-tab";

vi.mock("../../lib/api-imports", async (importOriginal) => ({
  ...(await importOriginal<typeof ApiImports>()),
  downloadFile: vi.fn(() => Promise.resolve()),
}));

type Regions = ApiSchema<"ManagementRegions">;

const outline = (ids: string[]) => ({ source: "IBGE", w: 100, h: 100, areas: ids.map((id, index) => ({ id, d: "M0,0 1,1 1,0Z", x: 20 + index * 40, y: 50 })) });
let maps: string[] = [];

beforeEach(() => {
  maps = [];
  vi.stubGlobal("fetch", (url: string) => {
    maps.push(url);
    const body = url.endsWith("br.json") ? outline(["35", "29"]) : outline(["3550308", "3509502"]);
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const base: Regions = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
  level: "country",
  uf: null,
  city: null,
  neighborhood: null,
  value: "2384000.00",
  share: null,
  macroRegions: [{ name: "Sudeste", value: "1117000.00", share: "46.9" }],
  areas: [
    { key: "SP", name: "São Paulo", ibge: null, value: "635000.00", share: "26.6" },
    { key: "BA", name: "Bahia", ibge: null, value: "0.00", share: "0.0" },
  ],
  customers: [],
  sellers: [],
  products: [{ productCode: 1, name: "FORMINHA N 6", value: "5300.00", share: "0.2" }],
};

const levels: Record<string, Partial<Regions>> = {
  "": {},
  SP: {
    level: "state",
    uf: "SP",
    value: "635000.00",
    share: "26.6",
    macroRegions: [],
    areas: [
      { key: "São Paulo", name: "São Paulo", ibge: "3550308", value: "400000.00", share: "63.0" },
      { key: "Campinas", name: "Campinas", ibge: "3509502", value: "0.00", share: "0.0" },
    ],
    sellers: [{ sellerCode: 7, name: "Adriana", region: "SP - Vale" }],
  },
  "SP/São Paulo": {
    level: "city",
    uf: "SP",
    city: "São Paulo",
    value: "400000.00",
    share: "63.0",
    macroRegions: [],
    areas: [
      { key: "Centro", name: "Centro", ibge: null, value: "400000.00", share: "100.0" },
      { key: "Mooca", name: "Mooca", ibge: null, value: "0.00", share: "0.0" },
    ],
  },
  "SP/São Paulo/Centro": {
    level: "neighborhood",
    uf: "SP",
    city: "São Paulo",
    neighborhood: "Centro",
    value: "4500.00",
    share: "1.1",
    macroRegions: [],
    areas: [],
    customers: [{ customerCode: 5, name: "Doce Festa", orders: 2, value: "4500.00" }],
  },
  AC: { level: "state", uf: "AC", value: "0.00", share: "0.0", macroRegions: [], areas: [], products: [] },
};

const render = (path: string, handlers: Handlers = {}) =>
  renderApp(path, {
    handlers: {
      "GET /auth/session": {
        body: { authenticated: true, authMode: "dev", account: { ...account, role: "manager", managementPanel: true }, expiresAt: "2026-12-30T20:00:00.000Z" },
      },
      "GET /management/month": {
        body: { month: "2026-11", availableMonths: ["2026-11"], syncedAt: "2026-11-30T12:00:00.000Z", groupOptions: [], supervisorOptions: [], sellers: [], groups: [] },
      },
      "GET /management/regions": (request) => {
        const path = ["uf", "city", "neighborhood"].map((key) => request.search.get(key)).filter(Boolean).join("/");
        return { body: { ...base, ...levels[path] } };
      },
      ...handlers,
    },
  });

const wait = { timeout: 8000 };
const heading = (name: string) => screen.findByRole("heading", { level: 2, name }, wait);

describe("Gestão: Regiões", () => {
  it("formats values", () => {
    expect(["0.00", "870.40", "4500.00", "45300.00", "2384000.00"].map(shortMoney)).toEqual(["—", "R$ 870", "R$ 4,5 mil", "R$ 45 mil", "R$ 2,38 mi"]);
  });

  it("goes from the country to the customers of a neighbourhood and back", async () => {
    const { user, router } = render("/gestao?aba=regioes");
    await heading("Brasil");
    expect(await screen.findByRole("group", { name: "Mapa do Brasil por estado" }, wait)).toBeInTheDocument();
    expect(screen.getByText("Malhas territoriais: IBGE")).toBeInTheDocument();
    expect(screen.getByText("São Paulo · R$ 635 mil")).toBeInTheDocument();
    expect(screen.getByText("Bahia · sem venda")).toBeInTheDocument();
    expect(maps).toEqual(["/mapas/br.json"]);
    const states = within(screen.getByRole("heading", { name: "Estados" }).closest("[aria-label]") as HTMLElement);
    // Areas without sale are not ranked.
    expect(states.getAllByRole("button", { name: /São Paulo/ })).toHaveLength(1);
    expect(states.getAllByRole("button")).toHaveLength(2); // + the search magnifier

    await user.hover(states.getByRole("button", { name: /São Paulo/ }));
    const tips = screen.getAllByRole("tooltip").map((tip) => tip.textContent ?? "");
    expect(tips.length).toBeGreaterThan(0);
    expect(tips.every((text) => /São Paulo/.test(text) && /R\$.635\.000,00/.test(text) && /#1 de 1/.test(text))).toBe(true);
    await user.click(states.getByRole("button", { name: /São Paulo/ }));

    await heading("São Paulo");
    expect(router.state.location.search).toMatchObject({ aba: "regioes", uf: "SP" });
    expect(screen.getByText("1 de 2 cidades com venda")).toBeInTheDocument();
    expect(screen.getByText("SP - Vale")).toBeInTheDocument();
    await waitFor(() => expect(maps).toContain("/mapas/uf-35.json"));
    await screen.findByRole("group", { name: "Mapa de São Paulo por cidade" }, wait);
    await user.click(document.querySelector('[data-area="3550308"]') as Element);

    await screen.findByText("1 bairro com venda", undefined, wait);
    expect(screen.getByRole("button", { name: /Mooca\s*sem venda/ })).toBeDisabled();
    await user.click(screen.getAllByRole("button", { name: /Centro/ })[0] as HTMLElement);

    await screen.findByText("2 pedidos em novembro", undefined, wait);
    expect(screen.getByText("1,1% de São Paulo")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Clientes" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Produtos" })).toBeInTheDocument();

    await user.click(within(screen.getByRole("navigation", { name: "Caminho" })).getByRole("button", { name: "Brasil" }));
    await heading("Brasil");
    expect(router.state.location.search).toEqual({ aba: "regioes" });
  });

  it("exports the open area", async () => {
    const { user } = render("/gestao?aba=regioes&uf=SP");
    await heading("São Paulo");
    await user.click(screen.getByRole("button", { name: "Exportar" }));
    expect(downloadFile).toHaveBeenCalledWith("/management/regions.xlsx", { uf: "SP", month: "2026-11" }, "gestao-regioes-2026-11.xlsx");
  });

  it("says there was no sale", async () => {
    render("/gestao?aba=regioes&uf=AC");
    await heading("Acre");
    expect(screen.getAllByText("Sem venda em novembro")).toHaveLength(2);
  });

  it("keeps the ranking usable when the map does not load, and shows the load error of the data", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<!doctype html>", { status: 200 })));
    render("/gestao?aba=regioes");
    expect(await screen.findByText("Mapa indisponível", undefined, wait)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /São Paulo/ })).toBeInTheDocument();
    cleanup();
    render("/gestao?aba=regioes", { "GET /management/regions": apiError(500, "internal_error", "Falhou") });
    expect(await screen.findByRole("button", { name: /Tentar/ }, wait)).toBeInTheDocument();
  });
});
