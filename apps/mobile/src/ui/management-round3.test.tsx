import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type {
  CommissionSimulationRequest,
  ManagementDetail,
  ManagementDetailQuery,
  ManagementMonth,
  ManagementOrderCommission,
  ManagementProducts,
  ManagementProductsQuery,
  ManagementSellerDetail,
} from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
import { ManagementScreen } from "./management-screen";
import { typedDecimal } from "./management-simulator-tab";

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
const month: ManagementMonth = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  weekStart: "2026-11-30",
  groupOptions: [{ code: 3, name: "Externos" }],
  supervisorOptions: [],
  total: figures,
  groups: [],
  sellers: [{ sellerCode: 1, name: "Adriana", region: null, supervisor: null, group: null, figures }],
};
const sellerDetail: ManagementSellerDetail = {
  month: "2026-11",
  seller: { sellerCode: 1, name: "Adriana", region: null, supervisor: null, group: null },
  figures,
  performance: { level: "high", percent: "10.1" },
  productCount: 86,
  productCountDelta: null,
  evolution: { year: 2026, previousYear: 2025, months: [] },
  comparisons: {
    quarter: { value: "1.00", percent: null, againstFrom: "2026-06", againstTo: "2026-08" },
    semester: { value: "1.00", percent: null, againstFrom: "2025-12", againstTo: "2026-05" },
    year: { value: "1.00", percent: null, againstFrom: "2025-01", againstTo: "2025-11" },
  },
  portfolio: { counts: { active: 1, atRisk: 0, stopped: 0, total: 1 }, newCustomers: 0, reactivated: 0, served: 48, servedDelta: null },
  topProducts: [],
};
const products: ManagementProducts = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  period: "month",
  from: "2026-11",
  to: "2026-11",
  total: "1000.00",
  classes: [
    { abc: "A", count: 1, value: "800.00", share: "80.0" },
    { abc: "B", count: 2, value: "150.00", share: "15.0" },
    { abc: "C", count: 3, value: "50.00", share: "5.0" },
  ],
  items: [{ productCode: 7, name: "Copo 200", value: "800.00", share: "80.0", cumulative: "80.0", abc: "A" }],
  productGroups: [{ code: 100, name: "Descartáveis" }],
  productSubgroups: [{ code: 110, name: "Copos", groupCode: 100 }],
  sellers: [{ code: 1, name: "Adriana" }],
  customerName: null,
};
const orderCommission: ManagementOrderCommission = {
  available: true,
  outsideForce: false,
  sellerCode: 32,
  sellerName: "Claudio",
  base: "900.00",
  commission: "63.00",
  lines: [{ productCode: 7, productName: "Copo 200", gross: "1000.00", discountPercent: "10.0000", base: "900.00", ratePercent: "7.00", commission: "63.00", ruleName: "Escalonado" }],
};

function detailAnswer(query: ManagementDetailQuery): ManagementDetail {
  const base = { card: query.card, month: "2026-11", parts: [], bySeller: [] };
  const item = { number: null, customerCode: null, customerName: null, sellerName: null, orderId: null };
  if (query.card === "performance") {
    return { ...base, unit: "percent", total: "10.1", average: "200.00", items: [{ ...item, key: "m", kind: "month", date: "2026-10", value: "180.00" }] };
  }
  return { ...base, unit: "money", total: "800.00", items: [{ ...item, key: "p", kind: "product", label: "Copo 200", date: null, value: "800.00" }] };
}

function port() {
  return {
    month: jest.fn(async () => month),
    customers: jest.fn(),
    seller: jest.fn(async () => sellerDetail),
    regions: jest.fn(),
    commission: jest.fn(),
    detail: jest.fn(async (query: ManagementDetailQuery) => detailAnswer(query)),
    products: jest.fn(async (_query: ManagementProductsQuery) => products),
    orderCommission: jest.fn(async () => orderCommission),
    outsideSellers: jest.fn(),
    saveOutsideSellers: jest.fn(),
    outlook: jest.fn(async () => ({ month: "2026-11", forecast: null, leadTimes: [] })),
    overdue: jest.fn(),
    regionEvolution: jest.fn(),
    daysOff: jest.fn(),
    setDayOff: jest.fn(),
    simulate: jest.fn(async (request: CommissionSimulationRequest) => ({
      available: true,
      outsideForce: false,
      scenarios: request.scenarios.map((scenario, index) => ({ discountPercent: scenario.discountPercent, base: "900.00", commission: `${60 - index * 10}.00`, ratePercent: "7.00" })),
    })),
  } satisfies ManagementPort;
}

const lookup = {
  customers: jest.fn(async () => [{ code: 5, label: "Central das Festas" }]),
  products: jest.fn(async () => [{ code: 7, label: "Copo 200" }]),
};

async function open(management: ManagementPort, tab: string) {
  await render(<ManagementScreen management={management} lookup={lookup} onUnauthenticated={jest.fn()} />);
  await fireEvent.press(await screen.findByRole("tab", { name: `Aba ${tab}` }));
}

describe("Gestão: representative cards", () => {
  it.each([
    ["Clientes atendidos", "servedCustomers"],
    ["Produtos vendidos", "productsSold"],
    ["Performance", "performance"],
  ])("%s opens its detail for the representative", async (label, card) => {
    const management = port();
    await open(management, "Representantes");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir Adriana" }));
    await fireEvent.press(await screen.findByRole("button", { name: `Detalhar ${label}` }));

    await screen.findByTestId("management-detail-total");
    expect(management.detail).toHaveBeenCalledWith({ card, seller: 1, month: "2026-11" });
  });

  it("Performance shows the percent, the average and the months", async () => {
    await open(port(), "Representantes");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir Adriana" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Detalhar Performance" }));

    expect((await screen.findByTestId("management-detail-total")).props.children).toBe("+10,1%");
    expect(screen.getByText("Média de 6 meses")).toBeTruthy();
    expect(screen.getByText("R$ 200,00")).toBeTruthy();
    expect(screen.getByText("Outubro de 2026")).toBeTruthy();
  });
});

describe("Gestão: Performance without a percent", () => {
  it("does not show the card: there is nothing to compare with", async () => {
    const management = port();
    management.seller.mockResolvedValue({ ...sellerDetail, performance: { level: null, percent: null } });
    await open(management, "Representantes");
    await fireEvent.press(screen.getByRole("button", { name: "Abrir Adriana" }));
    await screen.findByText("Produtos vendidos");
    expect(screen.queryByText("Performance")).toBeNull();
    expect(screen.queryByRole("button", { name: "Detalhar Performance" })).toBeNull();
  });
});

describe("Gestão: Produtos", () => {
  it("shows the three classes and the products, and a class opens its detail with the tab's filters only", async () => {
    const management = port();
    await open(management, "Produtos");

    expect(await screen.findByText("80% · A")).toBeTruthy();
    expect(screen.getByText("2 produtos · 15%")).toBeTruthy();
    expect(management.products).toHaveBeenCalledWith({ month: "2026-11", period: "month" });
    expect(screen.queryByText(/Exportar/)).toBeNull();

    await fireEvent.press(screen.getByRole("button", { name: "Detalhar Classe A" }));
    expect(await screen.findByTestId("management-detail-total")).toBeTruthy();
    expect(management.detail).toHaveBeenCalledWith({ card: "abcA", period: "month", month: "2026-11" });
  });

  it("one Filtro button with group, subgroup, representative and customer; the period is asked again", async () => {
    const management = port();
    await open(management, "Produtos");
    await screen.findByText("80% · A");

    await fireEvent.press(screen.getByRole("button", { name: "Filtro" }));
    await fireEvent.press(screen.getByRole("button", { name: "Grupo" }));
    await fireEvent.press(screen.getByRole("button", { name: "Grupo: Descartáveis" }));
    await fireEvent.press(screen.getByRole("button", { name: "Subgrupo" }));
    await fireEvent.press(screen.getByRole("button", { name: "Subgrupo: Copos" }));
    await fireEvent.press(screen.getByRole("button", { name: "Representante" }));
    await fireEvent.press(screen.getByRole("button", { name: "Representante: Adriana" }));
    await fireEvent.press(screen.getByRole("button", { name: "Cliente" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Cliente Central das Festas" }));
    await fireEvent.press(screen.getByRole("button", { name: "Aplicar" }));

    await waitFor(() =>
      expect(management.products).toHaveBeenLastCalledWith({ month: "2026-11", period: "month", productGroup: 100, productSubgroup: 110, seller: 1, customer: 5 }),
    );
    expect(screen.getByRole("button", { name: "Filtro · 4" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Período" }));
    await fireEvent.press(screen.getByRole("button", { name: "Período Semestre" }));
    await waitFor(() => expect(management.products).toHaveBeenLastCalledWith(expect.objectContaining({ period: "semester", customer: 5 })));
  });
});

describe("Gestão: Simulador", () => {
  it("shows no commission for a seller calculated outside the Force", async () => {
    const management = port();
    (management.simulate as jest.Mock).mockImplementationOnce(async (request: CommissionSimulationRequest) => ({
      available: true,
      outsideForce: true,
      scenarios: request.scenarios.map((scenario) => ({ discountPercent: scenario.discountPercent, base: "900.00", commission: "0.00", ratePercent: null })),
    }));
    await open(management, "Simulador");
    await fireEvent.press(screen.getByRole("button", { name: "Representante" }));
    await fireEvent.press(screen.getByRole("button", { name: "Representante Adriana" }));
    await fireEvent.changeText(screen.getByLabelText("Valor 1"), "1000");
    await fireEvent.changeText(screen.getByLabelText("Desconto % 1"), "5");
    await fireEvent.press(screen.getByRole("button", { name: "Simular" }));

    expect(await screen.findByTestId("simulation-0")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.queryByText("R$ 0,00")).toBeNull();
  });

  it("sends the typed lines and scenarios and shows them side by side", async () => {
    const management = port();
    await open(management, "Simulador");

    expect(screen.getByRole("button", { name: "Simular" }).props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByRole("button", { name: "Representante" }));
    await fireEvent.press(screen.getByRole("button", { name: "Representante Adriana" }));
    await fireEvent.changeText(screen.getByLabelText("Valor 1"), "1.250,50");
    await fireEvent.changeText(screen.getByLabelText("Desconto % 1"), "5");
    await fireEvent.changeText(screen.getByLabelText("Cenário 1 %"), "10,5");
    await fireEvent.press(screen.getByRole("button", { name: "Simular" }));

    expect(await screen.findByTestId("simulation-1")).toBeTruthy();
    expect(management.simulate).toHaveBeenCalledWith({
      sellerCode: 1,
      lines: [{ productCode: null, gross: "1250.50", discountPercent: "5" }],
      scenarios: [{ discountPercent: null }, { discountPercent: "10.5" }],
    });
    expect(screen.getByText("Atual")).toBeTruthy();
    expect(screen.getByText("R$ 60,00")).toBeTruthy();
    expect(screen.getByText("10,5%")).toBeTruthy();
    expect(screen.getByText("R$ 50,00")).toBeTruthy();

    // Anything typed afterwards drops the answer.
    await fireEvent.changeText(screen.getByLabelText("Valor 1"), "2");
    expect(screen.queryByTestId("simulation-0")).toBeNull();
  });

  it("starts from an order when asked, once", async () => {
    const management = port();
    const consumed = jest.fn();
    await render(<ManagementScreen management={management} simulateOrderId="order-1" onSimulateConsumed={consumed} onUnauthenticated={jest.fn()} />);

    expect((await screen.findByLabelText("Valor 1")).props.value).toBe("1000");
    expect(screen.getByLabelText("Desconto % 1").props.value).toBe("10");
    expect(management.orderCommission).toHaveBeenCalledWith("order-1");
    expect(consumed).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Simular" }));
    expect(management.simulate).toHaveBeenCalledWith({
      sellerCode: 32,
      lines: [{ productCode: 7, gross: "1000", discountPercent: "10" }],
      scenarios: [{ discountPercent: null }],
    });
  });

  it("reads pt-BR numbers", () => {
    expect([typedDecimal("1.234,56"), typedDecimal("1.234"), typedDecimal("10.5"), typedDecimal("abc"), typedDecimal("-1")]).toEqual(["1234.56", "1234", "10.5", null, null]);
  });
});
