import { StyleSheet } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { CustomerSharePort } from "../data/customer-share";
import { customer, fakeOrders, fakeProducts, pageOf } from "../test-doubles";
import { withModal } from "../test-render";
import { colors } from "../theme";
import { CustomersScreen } from "./customers-screen";
import { NewOrderScreen } from "./new-order-screen";

const port = (): CustomerSharePort & { shareLink: jest.Mock } => ({ shareLink: jest.fn(async () => undefined), list: jest.fn(async () => []), revoke: jest.fn() }) as never;
const settle = (ms = 100) => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, ms)); });

afterEach(async () => {
  await new Promise<void>((resolve) => setTimeout(resolve, 300));
});

describe("Enviar para o cliente in the screens", () => {
  it("Clientes shows a paper plane on each customer and shares for that one", async () => {
    const share = port();
    const customers = { list: async () => pageOf([customer(10, { name: "Padaria Central" }), customer(20, { name: "Mercado Sul" })]) };
    await render(withModal(<CustomersScreen customers={customers} onUnauthenticated={() => undefined} customerShare={share} />));
    await screen.findByText("Padaria Central");
    const planes = screen.getAllByRole("button", { name: "Link para o cliente montar" });
    expect(planes).toHaveLength(2);
    await fireEvent.press(planes[1]!);
    await settle();
    expect(share.shareLink).toHaveBeenCalledWith(20);
  });

  it("Clientes without the share port shows no plane", async () => {
    const customers = { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) };
    await render(withModal(<CustomersScreen customers={customers} onUnauthenticated={() => undefined} />));
    await screen.findByText("Padaria Central");
    expect(screen.queryByRole("button", { name: "Link para o cliente montar" })).toBeNull();
  });

  it("the sale shows the button only after the customer is chosen", async () => {
    const share = port();
    const repositories = {
      customers: { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) },
      products: fakeProducts(),
      orders: fakeOrders(),
    };
    await render(withModal(<NewOrderScreen repositories={repositories} onUnauthenticated={() => undefined} customerShare={share} />));
    await settle();
    expect(screen.queryByRole("button", { name: "Link para o cliente montar" })).toBeNull();
    await act(async () => {
      fireEvent.press(await screen.findByText("Padaria Central"));
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    });
    // Choosing the customer moves to the negotiation step (start of the sale), where the button is.
    expect(screen.queryByLabelText("Etapa 2 de 4: Negociação")).toBeTruthy();
    const image = screen.getByTestId("share-plane", { hidden: true });
    expect(image.props.children.props).toMatchObject({ name: "send", color: colors.navy, size: 24 });
    expect(StyleSheet.flatten(image.props.style)).toMatchObject({ width: 24, height: 24 });
    await fireEvent.press(screen.getByRole("button", { name: "Link para o cliente montar" }));
    await settle();
    expect(share.shareLink).toHaveBeenCalledWith(10);
  });
});
