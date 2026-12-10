import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { CustomerRepository, OrderRepository, ProductRepository } from "../data/ports";
import { customer, draftRecord, fakeLocalOrders, fakeOrders, fakeProducts, orderEntryConfiguration, pageOf, product } from "../test-doubles";
import { NewOrderScreen, type NewOrderScreenProps } from "./new-order-screen";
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

const priced = { state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 } as const;
const items = [product(4158, { description: "Produto 4158", listPrice: priced })];
const products: ProductRepository = fakeProducts({ list: async () => pageOf(items), get: async () => items[0]! });
const customers: CustomerRepository = { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) };

const MESSAGE = "Pedido mínimo de R$ 100,00.";
const rules = (action: "block" | "warn") => async () => ({ negotiationAction: "warn" as const, rule: { minimumValue: "100", action } });

/** One unit of R$ 10,00 in the cart, at the summary step; the rules come from the device cache (the same path with or without internet). */
async function summary(props: Partial<NewOrderScreenProps>, orders: OrderRepository = fakeOrders()) {
  await render(withModal(<NewOrderScreen repositories={{ customers, products, orders }} onUnauthenticated={jest.fn()} {...props} />));
  await pressAndSettle(await screen.findByText("Padaria Central"));
  await fillMandatoryHeader();
  await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
  await pressAndSettle(await screen.findByRole("button", { name: "Adicionar Produto 4158 ao carrinho" }));
  await pressAndSettle(screen.getByRole("tab", { name: "Carrinho (1)" }));
  await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
}

const confirmDisabled = () => screen.getByRole("button", { name: "Confirmar" }).props.accessibilityState?.disabled === true;

describe("minimum order on the app (owner 2026-12-10)", () => {
  it.each(["online", "offline"] as const)("%s: a block says why and does not let a seller confirm", async (connectivity) => {
    await summary({ connectivity, localOrders: { ...fakeLocalOrders([]), minimumOrderRules: rules("block") } });
    expect(screen.getByText(MESSAGE)).toBeTruthy();
    expect(confirmDisabled()).toBe(true);
  });

  it("a warning is shown and asks before confirming", async () => {
    const save = jest.fn(async (_input: { readonly sendRequested?: boolean }) => draftRecord({ localId: "d1" }));
    await summary({ localOrders: { ...fakeLocalOrders([]), save, minimumOrderRules: rules("warn") } });
    expect(confirmDisabled()).toBe(false);
    await pressAndSettle(screen.getByRole("button", { name: "Confirmar" }));
    expect(screen.getByRole("button", { name: "Seguir assim mesmo" })).toBeTruthy();
    expect(save.mock.calls.filter(([input]) => input.sendRequested === true)).toHaveLength(0);
  });

  it("the negotiation minimum applies without a seller rule; a manager passes", async () => {
    const configured = orderEntryConfiguration();
    const withMinimum = {
      ...configured,
      sales: { ...configured.sales, negotiationTypes: configured.sales.negotiationTypes.map((type) => ({ ...type, minimumOrderValue: "100" })) },
    };
    const orders = fakeOrders({ getEntryConfiguration: async () => withMinimum });
    await summary({ localOrders: fakeLocalOrders([]) }, orders);
    expect(screen.getByText("Pedido mínimo de R$ 100,00 para esta negociação.")).toBeTruthy();
  });

  it("does not warn nor block a manager", async () => {
    await summary({ enforceDiscountLimit: false, localOrders: { ...fakeLocalOrders([]), minimumOrderRules: rules("block") } });
    expect(screen.queryByText(MESSAGE)).toBeNull();
    expect(confirmDisabled()).toBe(false);
  });
});
