import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ManagementCommission, ManagementCustomers, ManagementMonth, ManagementRegions, ManagementSellerDetail } from "@salesforce/contracts";
import type { ManagementArea, ManagementPort } from "../data/management";
import { ApiRequestError } from "../data/api";
import { heatColors } from "../theme";
import { ManagementScreen } from "./management-screen";

const figures = {
  goal: "100.00",
  week: "0.00",
  invoiced: "50.00",
  openOrders: "10.00",
  total: "60.00",
  previousBalance: "0.00",
  monthSales: "60.00",
  missing: "40.00",
  invoicedPercent: "50.0",
  openPercent: "10.0",
  missingPercent: "40.0",
  totalPercent: "60.0",
  attainedPercent: "60.0",
};
const header = {
  month: "2026-11",
  availableMonths: ["2026-11", "2026-10"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [{ code: 3, name: "Externos" }],
  supervisorOptions: [{ code: 9, name: "Supervisor Beta" }],
};
const month: ManagementMonth = {
  ...header,
  weekStart: "2026-11-30",
  total: figures,
  groups: [],
  sellers: [{ sellerCode: 1, name: "Adriana", region: "SP - Vale", supervisor: null, group: null, figures }],
};
const customers: ManagementCustomers = {
  ...header,
  counts: { active: 8, atRisk: 2, stopped: 3, total: 13 },
  newCustomers: { value: 26, previous: 22 },
  reactivated: { value: 37, previous: null },
  atRisk: { value: 2, previous: 5 },
  stopped: { value: 3, previous: 3 },
  bySeller: [{ sellerCode: 1, name: "Edneia", active: 1, atRisk: 1, stopped: 1, activePercent: "33.3" }],
  movement: [],
  reactivations: { total: 0, value: "0.00", items: [] },
  atRiskList: { total: 1, value: "6400.00", items: [{ customerCode: 5, name: "CENTRAL DAS FESTAS", city: "FORTALEZA", sellerName: "Claudio", months: 5, value: "6400.00" }] },
  stoppedList: { total: 1, value: "7800.00", items: [{ customerCode: 6, name: "REI DAS FESTAS", city: null, sellerName: null, months: 8, value: "7800.00" }] },
};
const detail: ManagementSellerDetail = {
  month: "2026-11",
  seller: { sellerCode: 1, name: "Adriana", region: "SP - Vale", supervisor: { code: 9, name: "Supervisor Beta" }, group: null },
  figures,
  performance: { level: "high", percent: "10.1" },
  productCount: 86,
  productCountDelta: -7,
  evolution: { year: 2026, previousYear: 2025, months: Array.from({ length: 12 }, (_, index) => ({ month: index + 1, current: null, previous: null, goal: null })) },
  comparisons: {
    quarter: { value: "345.00", percent: "3.3", againstFrom: "2026-06", againstTo: "2026-08" },
    semester: { value: "679.00", percent: "-10.6", againstFrom: "2025-12", againstTo: "2026-05" },
    year: { value: "1162.00", percent: null, againstFrom: "2025-01", againstTo: "2025-11" },
  },
  portfolio: { counts: { active: 81, atRisk: 12, stopped: 19, total: 112 }, newCustomers: 3, reactivated: 4, served: 48, servedDelta: 5 },
  topProducts: [{ productCode: 1, name: "Forminha 6", value: "28400.00" }],
};

function regions(area: ManagementArea): ManagementRegions {
  const level = area.neighborhood !== undefined ? "neighborhood" : area.city !== undefined ? "city" : area.uf !== undefined ? "state" : "country";
  const key = { country: "SP", state: "CAMPINAS", city: "CENTRO", neighborhood: "" }[level];
  return {
    ...header,
    level,
    uf: area.uf ?? null,
    city: area.city ?? null,
    neighborhood: area.neighborhood ?? null,
    value: "1000.00",
    share: level === "country" ? null : "40.0",
    macroRegions: level === "country" ? [{ name: "Sudeste", value: "900.00", share: "90.0" }] : [],
    areas: level === "neighborhood" ? [] : [{ key, name: key, ibge: null, value: "800.00", share: "80.0" }],
    customers: level === "neighborhood" ? [{ customerCode: 1, name: "BAZAR CENTRAL", orders: 2, value: "1000.00" }] : [],
    sellers: [],
    products: [],
  };
}

const commission: ManagementCommission = {
  ...header,
  total: { invoiced: "1000.00", conventional: "100.00", promo: "10.00", billing: "0.00", payable: "110.00", forecast: "150.00" },
  sellers: [
    {
      sellerCode: 1,
      name: "Vendedor Alfa",
      region: "PE - Recife",
      invoiced: "1000.00",
      outsideForce: false,
      conventional: "-5.00",
      promo: "10.00",
      billing: "0.00",
      payable: "5.00",
      forecast: "42.00",
      averageDiscountPercent: "7.4",
      bands: [
        { ruleCode: 1, ruleName: "Escalonado", groups: [], floorPercent: null, ceilingPercent: "0", ratePercent: "10", base: "100.00", value: "10.00" },
        { ruleCode: 1, ruleName: "Escalonado", groups: [], floorPercent: "5.1", ceilingPercent: "7.1", ratePercent: "6", base: "500.00", value: "30.00" },
        { ruleCode: 2, ruleName: "Descartáveis", groups: ["Copos", "Pratos"], floorPercent: "15.46", ceilingPercent: null, ratePercent: "0", base: "20.00", value: "0.00" },
      ],
      promoBase: "200.00",
    },
  ],
};

function port(overrides: Partial<ManagementPort> = {}) {
  return {
    month: jest.fn(async () => month),
    customers: jest.fn(async () => customers),
    seller: jest.fn(async () => detail),
    regions: jest.fn(async (_filter: unknown, area: ManagementArea) => regions(area)),
    commission: jest.fn(async () => commission),
    detail: jest.fn(),
    products: jest.fn(),
    orderCommission: jest.fn(),
    simulate: jest.fn(),
    outsideSellers: jest.fn(),
    saveOutsideSellers: jest.fn(),
    outlook: jest.fn(async () => ({ month: "2026-11", forecast: null, leadTimes: [] })),
    overdue: jest.fn(async () => ({ total: 0, items: [] })),
    regionEvolution: jest.fn(async () => ({ uf: "SP", month: "2026-11", months: [], days: [] })),
    daysOff: jest.fn(),
    setDayOff: jest.fn(),
    ...overrides,
  };
}

async function open(management: ManagementPort, tab: string) {
  await render(<ManagementScreen management={management} onUnauthenticated={jest.fn()} />);
  await fireEvent.press(await screen.findByRole("tab", { name: `Aba ${tab}` }));
}

describe("Gestão: the other tabs", () => {
  it("reads only the month until another tab is opened", async () => {
    const management = port();
    await render(<ManagementScreen management={management} onUnauthenticated={jest.fn()} />);
    await screen.findByText("Faturado em novembro (sem IPI)");

    expect(management.month).toHaveBeenCalledTimes(1);
    for (const read of [management.customers, management.seller, management.regions, management.commission]) expect(read).not.toHaveBeenCalled();
  });

  it("Clientes: figures, situation bar and the short lists", async () => {
    const management = port();
    await open(management, "Clientes");

    expect(await screen.findByText("+4 contra outubro")).toBeTruthy();
    expect(screen.getByText("-3 contra outubro")).toBeTruthy();
    expect(screen.getByLabelText("Carteira: 8 ativos, 2 em risco, 3 parados")).toBeTruthy();
    expect(screen.getByText("Central das Festas")).toBeTruthy();
    expect(screen.getByText("Fortaleza · há 5 meses · Claudio")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Parados 1" }));
    expect(screen.getByText("Rei das Festas")).toBeTruthy();
    expect(screen.queryByText("Central das Festas")).toBeNull();
    expect(management.customers).toHaveBeenCalledWith({});
  });

  it("Representantes: opens one representative with its portfolio", async () => {
    const management = port();
    await open(management, "Representantes");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir Adriana" }));

    expect(await screen.findByText("48 / 112")).toBeTruthy();
    expect(screen.getByText("SP - Vale · Supervisor Beta")).toBeTruthy();
    expect(screen.getByText("+10,1% média de 6 meses")).toBeTruthy();
    expect(screen.getByLabelText("Carteira: 81 ativos, 12 em risco, 19 parados")).toBeTruthy();
    expect(management.seller).toHaveBeenCalledWith(1, "2026-11");
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para Representantes" }));
    expect(screen.getByRole("button", { name: "Abrir Adriana" })).toBeTruthy();
  });

  it("Regiões: drills from the country to the customers of a neighbourhood and back", async () => {
    const management = port();
    await open(management, "Regiões");

    await fireEvent.press(await screen.findByRole("button", { name: "Abrir SP" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir Campinas" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir Centro" }));

    expect(await screen.findByText("Bazar Central")).toBeTruthy();
    expect(management.regions).toHaveBeenLastCalledWith({}, { uf: "SP", city: "CAMPINAS", neighborhood: "CENTRO" });
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para Campinas" }));
    const bar = await screen.findByTestId("management-heat-CENTRO");
    expect(Object.assign({}, ...[bar.props.style].flat())).toMatchObject({ width: "100%", backgroundColor: heatColors[4] });
    expect(screen.queryByText(/IBGE/)).toBeNull();
  });

  it("Comissão: totals, one representative's bands, and no IR column", async () => {
    await open(port(), "Comissão");

    expect(await screen.findByText("R$ 110,00")).toBeTruthy();
    expect(screen.queryByText("Faturamento")).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Abrir comissão de Vendedor Alfa" }));
    expect(screen.getByText("-R$ 5,00")).toBeTruthy();
    expect(screen.getByText("R$ 42,00")).toBeTruthy();
    expect(screen.getByText("Previsto")).toBeTruthy();
    expect(screen.getByText("Até 0%")).toBeTruthy();
    expect(screen.getByText("5,1 a 7,1%")).toBeTruthy();
    expect(screen.getByText("Copos, Pratos")).toBeTruthy();
    expect(screen.getByText("Acima de 15,46%")).toBeTruthy();
    expect(screen.queryByText(/\bIR\b/)).toBeNull();
  });

  it("Comissão: a seller outside the Force shows dashes in the list and no calculation in the detail", async () => {
    const outside = {
      ...commission.sellers[0]!,
      sellerCode: 2,
      name: "Vendedor Fora",
      outsideForce: true,
      conventional: null,
      promo: null,
      billing: null,
      payable: null,
      forecast: null,
      bands: [],
    };
    await open(port({ commission: jest.fn(async () => ({ ...commission, sellers: [outside] })) }), "Comissão");

    expect(await screen.findByText("Previsto —")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Abrir comissão de Vendedor Fora" }));
    expect(screen.getByText("Vendedor Fora")).toBeTruthy();
    expect(screen.getByText("Faturado")).toBeTruthy();
    expect(screen.queryByText("Convencional")).toBeNull();
    expect(screen.queryByText("A pagar")).toBeNull();
    expect(screen.queryByText("Escalonado")).toBeNull();
  });

  it("the Filtro button applies group and supervisor to the month and to the open tab", async () => {
    const management = port();
    await open(management, "Clientes");
    await screen.findByText("Central das Festas");

    await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Grupo: Externos" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Supervisor: Supervisor Beta" }));
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));

    expect(await screen.findByRole("button", { name: "Filtro · 2" })).toBeTruthy();
    expect(await screen.findByText("Central das Festas")).toBeTruthy();
    expect(management.month).toHaveBeenLastCalledWith({ group: 3, supervisor: 9 });
    expect(management.customers).toHaveBeenLastCalledWith({ group: 3, supervisor: 9 });
  });

  it("shows loading, then the error with retry, then no data", async () => {
    let fail: (reason: unknown) => void = () => undefined;
    const load = jest
      .fn<Promise<ManagementCommission>, []>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
      .mockResolvedValue({ ...commission, syncedAt: null });
    await open(port({ commission: load }), "Comissão");

    expect(screen.getByLabelText("Carregando")).toBeTruthy();
    fail(new ApiRequestError({ status: 0, message: "offline" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Sem dados ainda")).toBeTruthy();
  });
});
