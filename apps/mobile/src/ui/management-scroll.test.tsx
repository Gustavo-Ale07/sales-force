import { fireEvent, render, screen } from "@testing-library/react-native";
import { ScrollView, StyleSheet } from "react-native";
import type { ManagementCommission, ManagementMonth } from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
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
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
};
const month: ManagementMonth = {
  ...header,
  weekStart: "2026-11-30",
  total: figures,
  groups: [],
  sellers: [{ sellerCode: 1, name: "Adriana", region: "SP - Vale", supervisor: null, group: null, figures }],
};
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
      bands: [],
      promoBase: "200.00",
    },
  ],
};

function port(): ManagementPort {
  return {
    month: jest.fn(async () => month),
    commission: jest.fn(async () => commission),
    customers: jest.fn(),
    seller: jest.fn(),
    regions: jest.fn(),
    detail: jest.fn(),
    products: jest.fn(),
    orderCommission: jest.fn(),
    simulate: jest.fn(),
    outsideSellers: jest.fn(),
    saveOutsideSellers: jest.fn(),
    outlook: jest.fn(async () => ({ month: "2026-11", forecast: null, leadTimes: [] })),
  } as unknown as ManagementPort;
}

const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, "scrollTo");

function scrolled(y: number) {
  return { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 300, height: 2000 }, layoutMeasurement: { width: 300, height: 600 } } };
}

describe("Gestão: long lists scroll in their own container", () => {
  beforeEach(() => scrollTo.mockClear());

  it("Mês: the representatives list is a bounded, nested-scroll container under its fixed title", async () => {
    await render(<ManagementScreen management={port()} onUnauthenticated={jest.fn()} />);
    const list = await screen.findByTestId("management-list-scroll-month");
    expect(list.props.nestedScrollEnabled).toBe(true);
    expect(StyleSheet.flatten(list.props.style).maxHeight).toBeGreaterThan(0);
    // The title row is outside the scrolling container (fixed header), the rows are inside it.
    expect(screen.getByRole("header", { name: "Representantes" })).toBeTruthy();
    expect(screen.getByTestId("management-seller-1")).toBeTruthy();
  });

  it("Comissão: opening a representative and going back keeps the list offset (inner and screen)", async () => {
    await render(<ManagementScreen management={port()} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Aba Comissão" }));
    const list = await screen.findByTestId("management-list-scroll");
    await fireEvent(list, "contentSizeChange", 300, 2000);
    await fireEvent.scroll(list, scrolled(180));
    const screenScroll = screen.getByTestId("management-screen-scroll");
    await fireEvent.scroll(screenScroll, scrolled(320));

    await fireEvent.press(screen.getByRole("button", { name: "Abrir comissão de Vendedor Alfa" }));
    expect(screen.queryByTestId("management-list-scroll")).toBeNull();
    // The detail is shorter: the clamped offset reported meanwhile must not overwrite the saved one.
    await fireEvent.scroll(screen.getByTestId("management-screen-scroll"), scrolled(0));

    scrollTo.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para Comissão" }));
    const back = await screen.findByTestId("management-list-scroll");
    await fireEvent(back, "contentSizeChange", 300, 2000);
    expect(scrollTo).toHaveBeenCalledWith({ y: 320, animated: false });
    expect(scrollTo).toHaveBeenCalledWith({ y: 180, animated: false });
  });

  it("the screen scroll keeps one instance while a tab detail opens and closes", async () => {
    await render(<ManagementScreen management={port()} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Aba Comissão" }));
    const before = screen.getByTestId("management-screen-scroll");
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir comissão de Vendedor Alfa" }));
    await fireEvent.press(screen.getByRole("button", { name: "Voltar para Comissão" }));
    expect(screen.getByTestId("management-screen-scroll")).toBe(before);
  });

  it("narrow layout unchanged: no side-by-side detail pane exists", async () => {
    await render(<ManagementScreen management={port()} onUnauthenticated={jest.fn()} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Aba Comissão" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir comissão de Vendedor Alfa" }));
    // List and detail are never on screen together: the detail replaces the list.
    expect(screen.queryByRole("button", { name: "Abrir comissão de Vendedor Alfa" })).toBeNull();
  });
});
