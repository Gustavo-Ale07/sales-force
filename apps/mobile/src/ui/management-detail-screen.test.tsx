import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { BackHandler, Text } from "react-native";
import type { ManagementDetail, ManagementDetailQuery, ManagementMonth } from "@salesforce/contracts";
import type { ManagementPort } from "../data/management";
import { ManagementScreen } from "./management-screen";

const figures = {
  goal: "100.00",
  week: "5.00",
  invoiced: "50.00",
  openOrders: "10.00",
  total: "60.00",
  previousBalance: "2.00",
  monthSales: "58.00",
  missing: "40.00",
  invoicedPercent: "50.0",
  openPercent: "10.0",
  missingPercent: "40.0",
  totalPercent: "60.0",
  attainedPercent: "58.0",
};
const month: ManagementMonth = {
  month: "2026-11",
  availableMonths: ["2026-11"],
  syncedAt: "2026-11-30T12:00:00.000Z",
  referenceDate: "2026-11-30",
  weekStart: "2026-11-30",
  groupOptions: [],
  supervisorOptions: [],
  total: figures,
  groups: [],
  sellers: [],
};
const ORDER_ID = "0190a0c0-0000-7000-8000-000000000001";
const document = (key: string, number: number, customerName: string, orderId: string | null) =>
  ({ key, kind: "document", number, customerCode: number, customerName, sellerName: "Adriana", date: "2026-11-05", value: "25.00", orderId }) as const;

function answer(query: ManagementDetailQuery): ManagementDetail {
  const base = { card: query.card, month: "2026-11", unit: "money" as const, bySeller: [{ sellerCode: 1, name: "Adriana", value: "50.00" }], parts: [], items: [] };
  if (query.card === "monthSales") {
    return {
      ...base,
      total: "58.00",
      parts: [
        { card: "invoiced", value: "50.00", sign: 1 },
        { card: "openOrders", value: "10.00", sign: 1 },
        { card: "previousBalance", value: "2.00", sign: -1 },
      ],
    };
  }
  if (query.card === "previousBalance") return { ...base, total: "2.00", bySeller: [] };
  return { ...base, total: "50.00", items: [document("a", 101, "CASA DAS FESTAS", ORDER_ID), document("b", 202, "ATACADO JOÃO", null)] };
}

function port() {
  const detail = jest.fn(async (query: ManagementDetailQuery) => answer(query));
  return { detail, management: { month: async () => month, detail, outlook: async () => ({ month: "2026-11", forecast: null, leadTimes: [] }) } as unknown as ManagementPort };
}

function backButton() {
  const handlers: (() => unknown)[] = [];
  const spy = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    const entry = () => handler({} as never);
    handlers.push(entry);
    return { remove: () => void handlers.splice(handlers.indexOf(entry), 1) };
  });
  return { spy, press: () => act(async () => void handlers.at(-1)?.()) };
}

afterEach(() => jest.restoreAllMocks());

describe("Gestão: the detail behind a number card", () => {
  it("opens with the card's own total, asks for the shown month, searches, and Back closes it", async () => {
    const back = backButton();
    const { management, detail } = port();
    await render(<ManagementScreen management={management} onUnauthenticated={() => undefined} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Detalhar Faturado em novembro (sem IPI)" }));

    expect((await screen.findByTestId("management-detail-total")).props.children).toMatch(/^R\$\s50,00$/);
    expect(detail).toHaveBeenCalledWith({ card: "invoiced", month: "2026-11" });
    expect(screen.getByText("Casa das Festas")).toBeTruthy();
    // Without a way to read or hold orders no row opens anything.
    expect(screen.queryByRole("button", { name: /Abrir pedido/ })).toBeNull();

    await fireEvent.changeText(screen.getByLabelText("Pesquisar"), "joao");
    expect(screen.queryByText("Casa das Festas")).toBeNull();
    await fireEvent.changeText(screen.getByLabelText("Pesquisar"), "101");
    expect(screen.getByText("Casa das Festas")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Pesquisar"), "zzz");
    expect(screen.getByText("Nenhum")).toBeTruthy();
    expect(detail).toHaveBeenCalledTimes(1);

    await back.press();
    expect(screen.queryByTestId("management-detail-total")).toBeNull();
  });

  it("shows the three lines of Vendas do mês, each opening its own detail", async () => {
    const back = backButton();
    const { management, detail } = port();
    await render(<ManagementScreen management={management} onUnauthenticated={() => undefined} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Detalhar Vendas de novembro (sem IPI)" }));

    expect(await screen.findByText("+ Pedidos na empresa")).toBeTruthy();
    expect(screen.getByText("− Saldo anterior (pedidos até outubro)")).toBeTruthy();
    expect(screen.queryByLabelText("Pesquisar")).toBeNull();

    await fireEvent.press(screen.getAllByRole("button", { name: "Detalhar Saldo anterior (pedidos até outubro)" }).at(-1)!);
    expect(await screen.findByText("Nada no período")).toBeTruthy();
    expect(detail).toHaveBeenLastCalledWith({ card: "previousBalance", month: "2026-11" });

    await back.press();
    expect(screen.queryByText("Nada no período")).toBeNull();
    expect(screen.getByText("+ Pedidos na empresa")).toBeTruthy();
  });

  it("opens an order the device does not hold from the server, read only, with loading and retry", async () => {
    const back = backButton();
    const { management } = port();
    const order = {
      customerName: "CASA DAS FESTAS",
      customerCode: 101,
      sellerCode: 1,
      status: "sent",
      topCode: null,
      erpNumber: 777,
      erpStage: null,
      notes: null,
      createdAt: "2026-11-05T12:00:00.000Z",
      items: [{ lineNo: 1, productDescription: "Forminha 6", unit: "CX", quantity: "2.0000", unitListPrice: "12.50", discountPercent: "0", estimatedLineTotal: "25.00" }],
      totals: { estimatedTotal: "25.00", isPartial: false },
    };
    // Only `get` exists: the view can neither change the order nor store it.
    const get = jest.fn(async () => order as never);
    get.mockImplementationOnce(async () => Promise.reject(new Error("offline")));
    await render(<ManagementScreen management={management} onUnauthenticated={() => undefined} orders={{ get }} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Detalhar Pedidos na empresa" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir pedido de Casa das Festas" }));
    expect(get).toHaveBeenCalledWith(ORDER_ID);

    await fireEvent.press(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("Pedido nº 777")).toBeTruthy();
    expect(screen.getByText("Representante: Adriana")).toBeTruthy();
    expect(screen.getByText("Forminha 6")).toBeTruthy();
    expect(screen.getByText("Enviado")).toBeTruthy();
    for (const name of [/Editar/, /Duplicar/, /Excluir/, /Confirmar/]) expect(screen.queryByRole("button", { name })).toBeNull();

    await back.press();
    expect(screen.queryByText("Pedido nº 777")).toBeNull();
    expect(screen.getByTestId("management-detail-total")).toBeTruthy();
  });

  it("opens an order the device holds, reading only the local list, and Back returns to the detail", async () => {
    const back = backButton();
    const { management } = port();
    // Only `list` exists: any write to the device would fail the test.
    const list = jest.fn(async () => [{ localId: "local-1", remoteId: ORDER_ID }] as never);
    await render(<ManagementScreen management={management} onUnauthenticated={() => undefined} localOrders={{ list }} renderOrder={(localId) => <Text>{`pedido ${localId}`}</Text>} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Detalhar Pedidos na empresa" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Abrir pedido de Casa das Festas" }));

    expect(screen.getByText("pedido local-1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Abrir pedido de Atacado João" })).toBeNull();

    await back.press();
    expect(screen.queryByText("pedido local-1")).toBeNull();
    expect(screen.getByTestId("management-detail-total")).toBeTruthy();
  });
});
