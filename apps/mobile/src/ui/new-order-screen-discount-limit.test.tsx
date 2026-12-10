import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { activePriceException, customerPriceTableOf, isCacheReady, listProductGroupTree, readSellerDiscountLimits, searchProducts, type OfflineEnv, type SqlDatabase } from "@salesforce/mobile-db";
import type { CustomerRepository, ProductRepository, Repositories } from "../data/ports";
import { DISCOUNT_ABOVE_LIMIT_MESSAGE, lineFromProduct } from "../data/order-draft";
import { createOfflineFirstRepositories } from "../offline/offline-repositories";
import { customer, draftRecord, fakeLocalOrders, fakeOrders, fakeProducts, orderDetail, orderItem, pageOf, product } from "../test-doubles";
import { NewOrderScreen, type NewOrderScreenProps } from "./new-order-screen";
import { withModal } from "../test-render";
import { fillMandatoryHeader } from "./fill-mandatory-header";

jest.mock("@salesforce/mobile-db", () => ({
  ...jest.requireActual("@salesforce/mobile-db"),
  isCacheReady: jest.fn(),
  searchProducts: jest.fn(),
  customerPriceTableOf: jest.fn(),
  activePriceException: jest.fn(),
  cachedPriceTableCodes: jest.fn(async () => []),
  readSellerDiscountLimits: jest.fn(),
  listProductGroupTree: jest.fn(),
}));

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
const CODES = [4158, 1439];

const items = (limit: string | null) =>
  CODES.map((code) =>
    product(code, { description: `Produto ${code}`, groupCode: code < 2000 ? 40 : 30, groupName: code < 2000 ? "Pratos" : "Copos", listPrice: priced, maxDiscountPercent: limit }),
  );

/** The server already resolved the limit into the product it lists (online). */
const catalog = (limit: string | null = "12"): ProductRepository =>
  fakeProducts({ list: async () => pageOf(items(limit)), get: async (code) => items(limit).find((item) => item.code === code)! });

const customers: CustomerRepository = { list: async () => pageOf([customer(10, { name: "Padaria Central" })]) };

async function cartWith(codes: number[], options: { products?: ProductRepository; props?: Partial<NewOrderScreenProps> } = {}) {
  await render(
    withModal(<NewOrderScreen repositories={{ customers, products: options.products ?? catalog(), orders: fakeOrders() }} onUnauthenticated={jest.fn()} {...options.props} />),
  );
  await pressAndSettle(await screen.findByText("Padaria Central"));
  await fillMandatoryHeader();
  await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
  for (const code of codes) await pressAndSettle(await screen.findByRole("button", { name: `Adicionar Produto ${code} ao carrinho` }));
  await pressAndSettle(screen.getByRole("tab", { name: `Carrinho (${codes.length})` }));
}

const field = (code: number) => screen.getByLabelText(`Desconto de Produto ${code}`);
const valueOf = (code: number) => (field(code).props as { value: string }).value;
const message = () => screen.queryByText(DISCOUNT_ABOVE_LIMIT_MESSAGE);
const disabled = (name: string) => screen.getByRole("button", { name }).props.accessibilityState?.disabled === true;

async function typeDiscount(code: number, text: string) {
  await act(async () => {
    fireEvent.changeText(field(code), text);
  });
}

async function bulk(text: string) {
  await pressAndSettle(screen.getByRole("button", { name: "Desconto em lote" }));
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText("Desconto (%)"), text);
  });
  await pressAndSettle(screen.getByRole("button", { name: "Aplicar desconto" }));
}

describe("seller discount block (owner 2026-12-09)", () => {
  it("accepts a discount within the limit and lets the order be confirmed", async () => {
    await cartWith([4158]);
    await typeDiscount(4158, "12");
    expect(valueOf(4158)).toBe("12");
    expect(message()).toBeNull();
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    expect(disabled("Confirmar")).toBe(false);
  });

  it("refuses a typed value above the limit, keeps the previous one and says why, with no question", async () => {
    await cartWith([4158]);
    await typeDiscount(4158, "10");
    await typeDiscount(4158, "15");
    expect(valueOf(4158)).toBe("10");
    expect(message()).toBeTruthy();
    expect(screen.queryByText(/Tem certeza/)).toBeNull();
    await typeDiscount(4158, "11");
    expect(message()).toBeNull();
  });

  it("does not block a product without a registered limit", async () => {
    await cartWith([4158], { products: catalog(null) });
    await typeDiscount(4158, "50");
    expect(valueOf(4158)).toBe("50");
  });

  it("refuses the bulk percentage above the limit and applies nothing; within the limit it applies to all", async () => {
    await cartWith(CODES);
    await bulk("15");
    expect(message()).toBeTruthy();
    expect(screen.queryByText(/Tem certeza/)).toBeNull();
    for (const code of CODES) expect(valueOf(code)).toBe("");
    await act(async () => {
      fireEvent.changeText(screen.getByLabelText("Desconto (%)"), "10");
    });
    expect(message()).toBeNull();
    await pressAndSettle(screen.getByRole("button", { name: "Aplicar desconto" }));
    for (const code of CODES) expect(valueOf(code)).toBe("10");
  });

  it("does not block a manager/admin: neither per item nor in bulk", async () => {
    await cartWith(CODES, { props: { enforceDiscountLimit: false } });
    await typeDiscount(4158, "30");
    expect(valueOf(4158)).toBe("30");
    await bulk("40");
    for (const code of CODES) expect(valueOf(code)).toBe("40");
    expect(message()).toBeNull();
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    expect(disabled("Confirmar")).toBe(false);
  });

  it("offline: the limit comes from the rules cached on the device and blocks the same way", async () => {
    jest.mocked(isCacheReady).mockResolvedValue(true);
    jest.mocked(customerPriceTableOf).mockResolvedValue(null);
    jest.mocked(activePriceException).mockResolvedValue(null);
    jest.mocked(listProductGroupTree).mockResolvedValue(null);
    // The cached product allows 50%; the seller's cached general rule allows 8%.
    jest.mocked(searchProducts).mockResolvedValue(pageOf(items("50")) as never);
    jest.mocked(readSellerDiscountLimits).mockResolvedValue({ sellerCode: 103, rules: [{ kind: "general", code: null, percent: "8" }] });
    const remoteList = jest.fn();
    const remote = { customers: {}, products: { list: remoteList, get: jest.fn() }, orders: fakeOrders() } as unknown as Repositories;
    const env = { now: () => new Date("2026-12-10T12:00:00Z"), newId: () => "x" } as unknown as OfflineEnv;
    const offline = createOfflineFirstRepositories({ db: {} as SqlDatabase, env, ownerAccountId: "acct-1", remote }).products;
    await cartWith([4158], { products: offline, props: { connectivity: "offline", localOrders: fakeLocalOrders([]) } });
    expect(screen.getByText("Máx. 8%")).toBeTruthy();
    await typeDiscount(4158, "9");
    expect(valueOf(4158)).toBe("");
    expect(message()).toBeTruthy();
    await typeDiscount(4158, "8");
    expect(valueOf(4158)).toBe("8");
    expect(remoteList).not.toHaveBeenCalled();
  });

  async function openOldDraft() {
    const line = { ...lineFromProduct(product(4158, { description: "Produto 4158", listPrice: priced, maxDiscountPercent: "12" }), "k1"), discountText: "30" };
    const saved = draftRecord({ localId: "d1", customerCode: 10, customerName: "Padaria Central", discountOverLimitAccepted: true, itemCount: 1 });
    const save = jest.fn(async () => saved);
    const localOrders = fakeLocalOrders([saved], { open: async () => ({ draft: saved, lines: [line] }), save });
    await render(
      withModal(<NewOrderScreen repositories={{ customers, products: catalog(), orders: fakeOrders() }} localOrders={localOrders} resumeLocalId="d1" onUnauthenticated={jest.fn()} />),
    );
    await waitFor(() => expect(screen.getByLabelText("Etapa 4 de 4: Resumo")).toBeTruthy());
    return { save };
  }

  it("opens an old draft above the limit but does not send it until corrected", async () => {
    const { save } = await openOldDraft();
    expect(message()).toBeTruthy();
    expect(disabled("Confirmar")).toBe(true);
    await pressAndSettle(screen.getByRole("button", { name: "Editar produtos" }));
    await pressAndSettle(screen.getByRole("tab", { name: "Carrinho (1)" }));
    expect(valueOf(4158)).toBe("30");
    expect(message()).toBeTruthy();
    // Backspace on an invalid old value is not stuck: still above the limit, so the field is cleared.
    await typeDiscount(4158, "3");
    expect(valueOf(4158)).toBe("3");
    await typeDiscount(4158, "10");
    expect(message()).toBeNull();
    await pressAndSettle(screen.getByRole("button", { name: "Próximo" }));
    expect(disabled("Confirmar")).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it("clears an invalid old value when the new typing is still above the limit", async () => {
    await openOldDraft();
    await pressAndSettle(screen.getByRole("button", { name: "Editar produtos" }));
    await pressAndSettle(screen.getByRole("tab", { name: "Carrinho (1)" }));
    await typeDiscount(4158, "20");
    expect(valueOf(4158)).toBe("");
    expect(message()).toBeTruthy();
  });

  it("applies the same block when editing a server order (limit read from the product)", async () => {
    const saved = orderDetail({ id: "0190a0c0-0000-7000-8000-000000000099", customerCode: 10, customerName: "Padaria Central", items: [orderItem({ productCode: 4158, productDescription: "Produto 4158", discountPercent: "30" })] });
    await render(
      withModal(
        <NewOrderScreen repositories={{ customers, products: catalog(), orders: fakeOrders({ get: async () => saved }) }} editRequest={{ nonce: 1, orderId: saved.id }} onUnauthenticated={jest.fn()} />,
      ),
    );
    await waitFor(() => expect(message()).toBeTruthy());
    expect(disabled("Confirmar")).toBe(true);
  });
});
