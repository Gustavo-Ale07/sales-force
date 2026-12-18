import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { DaysOff, ManagementCustomers, ManagementMonth, ManagementRegions } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import type { ManagementArea, ManagementPort } from "../data/management";
import { account, fakeAuth, fakeDependencies } from "../test-doubles";
import { withModal } from "../test-render";
import { ManagementParametersScreen, workDaysBetween } from "./management-parameters-screen";
import { shortMoney } from "./management-parts";
import { ManagementScreen } from "./management-screen";
import { Shell } from "./shell";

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
const month: ManagementMonth = { ...header, weekStart: "2026-11-16", total: figures, groups: [], sellers: [] };
const customers: ManagementCustomers = {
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
};
const regions = (area: ManagementArea): ManagementRegions => ({
  ...header,
  level: area.uf === undefined ? "country" : "state",
  uf: area.uf ?? null,
  city: null,
  neighborhood: null,
  value: "0.00",
  share: null,
  macroRegions: [],
  areas: area.uf === undefined ? [{ key: "SP", name: "SP", ibge: null, value: "800.00", share: "80.0" }] : [],
  customers: [],
  sellers: [],
  products: [],
});

const fail = () => Promise.reject(new ApiRequestError({ status: 0, message: "offline" }));

function port(overrides: Partial<ManagementPort> = {}): ManagementPort {
  return {
    month: jest.fn(async () => month),
    customers: jest.fn(async () => customers),
    regions: jest.fn(async (_filter: unknown, area: ManagementArea) => regions(area)),
    outlook: jest.fn(async () => ({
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
    })),
    overdue: jest.fn(async () => ({
      total: 1,
      items: [
        { customerCode: 7, name: "CLIENTE TESTE", city: "CIDADE TESTE", sellerName: "Vendedor Alfa", lastPurchase: "2026-10-05", intervalDays: 30, lateDays: 16, averageOrder: "1234.50" },
      ],
    })),
    regionEvolution: jest.fn(async () => ({ uf: "SP", month: "2026-11", months: [{ month: "2026-11", value: "5000.00" }], days: [] })),
    ...overrides,
  } as unknown as ManagementPort;
}

async function open(management: ManagementPort, tab?: string) {
  await render(<ManagementScreen management={management} onUnauthenticated={jest.fn()} />);
  if (tab !== undefined) await fireEvent.press(await screen.findByRole("tab", { name: `Aba ${tab}` }));
}

describe("Gestão: summarized values", () => {
  it("uses the site's M and K", () => {
    expect(["1270000.00", "533000.00", "4500.00", "870.00", "0.00", "1005000.00"].map(shortMoney)).toEqual(["R$ 1,27M", "R$ 533K", "R$ 4,5K", "R$ 870", "—", "R$ 1,01M"]);
  });
});

describe("Gestão: forecast, lead time, overdue and state evolution", () => {
  it("Mês: where the month should close and the days from order to invoice", async () => {
    const management = port();
    await open(management);

    expect(await screen.findByText("R$ 1,27M")).toBeTruthy();
    expect(screen.getByText("entre R$ 533K e R$ 1,40M")).toBeTruthy();
    expect(screen.getByText("98,5%")).toBeTruthy();
    expect(screen.getByLabelText("3º dia trabalhado: outubro R$ 3.000,00")).toBeTruthy();
    expect(screen.getByText("Nov/26")).toBeTruthy();
    expect(screen.getByText("4,5 dias")).toBeTruthy();
    expect(management.outlook).toHaveBeenCalledWith({});
  });

  it("Mês: says there is no data instead of zero when the forecast does not load", async () => {
    await open(port({ outlook: jest.fn(fail) }));

    expect(await screen.findByText("Sem dados agora")).toBeTruthy();
    expect(screen.queryByText("Deve fechar em")).toBeNull();
    expect(screen.queryByText("Do pedido à nota")).toBeNull();
  });

  it("Clientes: who should have bought", async () => {
    await open(port(), "Clientes");

    expect(await screen.findByText("Cliente Teste")).toBeTruthy();
    expect(screen.getByText("Cidade Teste · Vendedor Alfa · Última compra 05/10/2026")).toBeTruthy();
    expect(screen.getByText("16 dias de atraso")).toBeTruthy();
    expect(screen.getByText("Pedido médio R$ 1.234,50")).toBeTruthy();
  });

  it("Regiões: an open state shows month by month and day by day", async () => {
    const management = port();
    await open(management, "Regiões");
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir SP" }));

    expect(await screen.findByText("máx. R$ 5,0K")).toBeTruthy();
    expect(screen.getByLabelText("Novembro de 2026: R$ 5.000,00")).toBeTruthy();
    expect(screen.getByText("Dia a dia")).toBeTruthy();
    expect(screen.getAllByText("Sem venda em novembro").length).toBeGreaterThan(0);
    expect(management.regionEvolution).toHaveBeenCalledWith({}, "SP");
  });
});

describe("Parâmetros: dias sem trabalho", () => {
  const christmas: DaysOff = { days: [{ day: "2026-12-25", kind: "vacation", automatic: false, name: null }] };
  const natal: DaysOff = { days: [{ day: "2026-12-25", kind: "holiday", automatic: true, name: "Natal" }] };
  const show = async (management: Partial<ManagementPort>) =>
    render(withModal(<ManagementParametersScreen management={management as ManagementPort} onBack={jest.fn()} onUnauthenticated={jest.fn()} />));

  it("keeps only Monday to Friday of a period and refuses a very long one", () => {
    expect(workDaysBetween("2026-12-18", "2026-12-21")).toEqual(["2026-12-18", "2026-12-21"]);
    expect(workDaysBetween("2026-01-01", "2026-12-31")).toBeNull();
  });

  it("clears a registered day", async () => {
    const setDayOff = jest.fn(async () => ({ days: [] }));
    await show({ daysOff: async () => christmas, setDayOff });
    await fireEvent.press(await screen.findByRole("button", { name: "Remover 25/12/2026 · sex" }));

    expect(await screen.findByText("Nenhum dia registrado")).toBeTruthy();
    expect(setDayOff).toHaveBeenCalledWith("2026-12-25", null);
  });

  it("shows an automatic holiday with its name and mark, and lets the manager say the day is worked", async () => {
    const setDayOff = jest.fn(async () => ({ days: [{ day: "2026-12-25", kind: "worked" as const, automatic: false, name: "Natal" }] }));
    await show({ daysOff: async () => natal, setDayOff });

    expect(await screen.findByText("Natal")).toBeTruthy();
    expect(screen.getByText("automático")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Remover/ })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Trabalhamos neste dia" }));

    expect(await screen.findByRole("button", { name: "Voltar ao feriado" })).toBeTruthy();
    expect(setDayOff).toHaveBeenCalledWith("2026-12-25", "worked");
  });

  it("shows a popup with a way to try again when saving fails", async () => {
    const setDayOff = jest.fn(fail);
    await show({ daysOff: async () => christmas, setDayOff });
    await fireEvent.press(await screen.findByRole("button", { name: "Remover 25/12/2026 · sex" }));

    expect(await screen.findByText("Não foi possível salvar")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("25/12/2026 · sex")).toBeTruthy());
  });

  it("shows no form when it does not load", async () => {
    await show({ daysOff: fail });

    expect(await screen.findByText("Sem dados agora")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Registrar" })).toBeNull();
  });

  it.each([
    ["a manager with the panel", { role: "manager" as const, managementPanel: true }, true],
    ["an admin with the panel", { role: "admin" as const, managementPanel: true }, false],
    ["a manager without it", { role: "manager" as const, managementPanel: false }, false],
  ])("is offered in Perfil only to %s", async (_label, signedIn, offered) => {
    const who = { ...account, sellerCodes: [], ...signedIn };
    await render(<Shell dependencies={fakeDependencies({ auth: fakeAuth({ getSession: async () => who }), management: port() })} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Perfil" }));

    expect(screen.queryByRole("button", { name: "Parâmetros" }) !== null).toBe(offered);
  });
});
