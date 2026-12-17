import { fireEvent, render, screen } from "@testing-library/react-native";
import type { ManagementFigures, ManagementMonth, ManagementSellerRow } from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
import { moneyText } from "./goals-screen";
import { ManagementScreen } from "./management-screen";

const figures = (overrides: Partial<ManagementFigures> = {}): ManagementFigures => ({
  goal: "1000.00",
  week: "0.00",
  invoiced: "500.00",
  openOrders: "100.00",
  total: "600.00",
  previousBalance: "0.00",
  monthSales: "600.00",
  missing: "400.00",
  invoicedPercent: "50.0",
  openPercent: "10.0",
  missingPercent: "40.0",
  totalPercent: "60.0",
  attainedPercent: "60.0",
  ...overrides,
});
const seller = (sellerCode: number, name: string, monthSales: string): ManagementSellerRow => ({ sellerCode, name, region: null, supervisor: null, group: null, figures: figures({ monthSales }) });
const month: ManagementMonth = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  weekStart: "2026-11-30",
  referenceDate: "2026-11-30",
  total: figures(),
  groups: [],
  groupOptions: [],
  supervisorOptions: [],
  sellers: [seller(1, "Adriana", "900.00"), seller(2, "Bruno", "300.00"), seller(3, "Carla", "600.00")],
};
const port = (detail = jest.fn()) => ({ month: async () => month, detail, outlook: async () => ({ month: "2026-11", forecast: null, leadTimes: [] }) }) as unknown as ManagementPort;
const touch = { nativeEvent: { pageX: 150, pageY: 400 } };

describe("Gestão: interactive bars", () => {
  it("each part of the top progress bar shows its value and its % of the goal, and is highlighted", async () => {
    await render(<ManagementScreen management={port()} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByTestId("management-split-open"), touch);
    expect(screen.getByTestId("chart-tooltip-Valor").props.children).toBe(moneyText("100.00"));
    expect(screen.getByTestId("chart-tooltip-% do objetivo").props.children).toBe("10,0%");
    expect(screen.getByTestId("management-split-open").props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByTestId("chart-tooltip-backdrop"));
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    await fireEvent.press(screen.getByTestId("management-split-missing"), touch);
    expect(screen.getByTestId("chart-tooltip-% do objetivo").props.children).toBe("40,0%");
    // "Falta" makes up no card: the box is not touchable
    expect(screen.getByTestId("chart-tooltip").props.accessibilityRole).toBe("text");
  });

  it("the Faturado part opens the same detail as the card", async () => {
    const detail = jest.fn(() => new Promise<never>(() => undefined));
    await render(<ManagementScreen management={port(detail)} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByTestId("management-split-invoiced"), touch);
    expect(screen.getByTestId("chart-tooltip-% do objetivo").props.children).toBe("50,0%");
    await fireEvent.press(screen.getByTestId("chart-tooltip"));
    expect(detail).toHaveBeenCalledWith(expect.objectContaining({ card: "invoiced", month: "2026-11" }));
  });

  it("a representative bar shows value, % of the goal and the position, and opens its sales", async () => {
    const detail = jest.fn(() => new Promise<never>(() => undefined));
    await render(<ManagementScreen management={port(detail)} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByLabelText("Barra de Carla"), touch);
    expect(screen.getByTestId("chart-tooltip-Vendas").props.children).toBe(moneyText("600.00"));
    expect(screen.getByTestId("chart-tooltip-% do objetivo").props.children).toBe("60,0%");
    expect(screen.getByTestId("chart-tooltip-Posição").props.children).toBe("#2 de 3");
    await fireEvent.press(screen.getByTestId("chart-tooltip"));
    expect(detail).toHaveBeenCalledWith(expect.objectContaining({ card: "monthSales", seller: 3 }));
  });
});
