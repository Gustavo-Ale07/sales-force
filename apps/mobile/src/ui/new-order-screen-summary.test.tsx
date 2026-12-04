import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { customer, fakeLocalOrders, fakeOrders, fakeProducts, pageOf, product } from "../test-doubles";
import type { OrderTemplatesPort } from "../data/order-templates";
import { NewOrderScreen } from "./new-order-screen";
import { withModal } from "../test-render";
import { fillMandatoryHeader } from "./fill-mandatory-header";

async function pressAndSettle(element: unknown, delayMs = 100) {
  await act(async () => {
    fireEvent.press(element as never);
    await new Promise<void>((resolve) => setTimeout(() => resolve(), delayMs));
  });
}

afterEach(async () => {
  await new Promise<void>((resolve) => setTimeout(() => resolve(), 400));
});

const copo = product(5, { description: "Copo 200 ml", listPrice: { state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 } });

describe("order summary: document, customer name and the recurring action", () => {
  it("shows the CNPJ masked and the customer name in the same case as everywhere, and keeps 'Salvar como recorrente' inside the scrolling content", async () => {
    const repositories = {
      customers: { list: async () => pageOf([customer(10, { name: "PADARIA CENTRAL LTDA", document: "12345678000190" })]) },
      products: fakeProducts({ list: async () => pageOf([copo]) }),
      orders: fakeOrders(),
    };
    const templates = { list: jest.fn(), create: jest.fn() } as unknown as OrderTemplatesPort;
    await render(withModal(<NewOrderScreen repositories={repositories} onUnauthenticated={() => undefined} localOrders={fakeLocalOrders()} templates={templates} />));
    await pressAndSettle(await screen.findByText("Padaria Central LTDA"));
    await fillMandatoryHeader();
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    await pressAndSettle(await screen.findByRole("button", { name: "Adicionar Copo 200 ml ao carrinho" }));
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    expect(screen.getByLabelText("Etapa 4 de 4: Resumo")).toBeTruthy();
    expect(screen.getByText("Código 10 · 12.345.678/0001-90")).toBeTruthy();
    expect(screen.queryByText(/12345678000190/)).toBeNull();
    // The button is a child of the summary's ScrollView (after the totals), never a floating sibling over them.
    let node = screen.getByRole("button", { name: "Salvar como recorrente" }).parent;
    let insideScroll = false;
    while (node) {
      if (typeof node.type === "string" && node.type === "RCTScrollView") insideScroll = true;
      node = node.parent;
    }
    expect(insideScroll).toBe(true);
  });
});
