import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { exceedsLimit, formatLimit } from "../lib/discount-limit";
import { ORDER_ID, customer, customerDetail, customersPage, orderDetail, orderItem, pricedList, product, productsPage } from "../test/fixtures";
import { callsTo, fillOrderHeader, renderApp, type Handlers } from "../test/harness";

vi.setConfig({ testTimeout: 20_000 });

const MESSAGE = "Desconto acima do permitido. Fale com o time comercial.";

const catalog = productsPage([
  product({ code: 4158, description: "Item A", listPrice: pricedList("10"), maxDiscountPercent: "12" }),
  product({ code: 4159, description: "Item B", listPrice: pricedList("20"), maxDiscountPercent: "12" }),
  product({ code: 1439, description: "Item C", listPrice: pricedList("5"), maxDiscountPercent: "12" }),
  product({ code: 5000, description: "Item sem limite", listPrice: pricedList("5"), maxDiscountPercent: null }),
]);

const handlers = (extra: Handlers = {}): Handlers => ({
  "GET /customers/:code": { body: customerDetail() },
  "GET /customers": { body: customersPage([customer()]) },
  "GET /products": { body: catalog },
  ...extra,
});

type User = ReturnType<typeof renderApp>["user"];

async function addProduct(user: User, description: string) {
  await fillOrderHeader(user);
  const produtos = await screen.findByRole("button", { name: "Produtos" });
  if (produtos.getAttribute("aria-pressed") !== "true") await user.click(produtos);
  const add = await screen.findByRole("button", { name: new RegExp(`^Adicionar .*${description}`) });
  await waitFor(() => expect(add).toBeEnabled());
  await user.click(add);
}

const showCart = (user: User) => user.click(screen.getByRole("button", { name: /^Carrinho/ }));
const field = (name: string) => screen.getByLabelText(`Desconto de ${name} (%)`);
const noDialog = () => expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

async function cartWith(user: User, names: string[]) {
  for (const name of names) await addProduct(user, name);
  await showCart(user);
}

/** Types a discount and leaves the field, which is when the limit is checked. */
async function typeDiscount(user: User, name: string, text: string) {
  await user.clear(field(name));
  await user.type(field(name), text);
  await user.tab();
}

describe("limit helpers", () => {
  it("compares exactly and treats a missing limit as no limit", () => {
    expect(exceedsLimit("15", "12")).toBe(true);
    expect(exceedsLimit("12", "12")).toBe(false);
    expect(exceedsLimit("12,01", "12")).toBe(true);
    expect(exceedsLimit("99", null)).toBe(false);
    expect(exceedsLimit("99", undefined)).toBe(false);
    expect(formatLimit("12.5000")).toBe("12,5");
    expect(formatLimit("12")).toBe("12");
  });
});

const saveHandlers = () => handlers({ "POST /orders": { status: 201, body: orderDetail() }, "GET /orders/:id": { body: orderDetail() } });

describe("Desconto acima do permitido: por item (vendedor)", () => {
  it("refuses a value above the limit: the previous one comes back, the message shows and there is no question", async () => {
    const { user } = renderApp("/pedidos/novo?customer=1001", { handlers: handlers(), role: "seller" });
    await cartWith(user, ["Item A"]);
    await typeDiscount(user, "Item A", "10");
    await typeDiscount(user, "Item A", "15");
    noDialog();
    expect(field("Item A")).toHaveValue("10");
    expect(screen.getByText(MESSAGE)).toBeInTheDocument();
  });

  it("accepts a value within the limit and sends it, without the old acknowledgement", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", { handlers: saveHandlers(), role: "seller" });
    await cartWith(user, ["Item A"]);
    await typeDiscount(user, "Item A", "12");
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirmar pedido" }));
    await user.click(await screen.findByRole("button", { name: "Sim, enviar" }));
    await waitFor(() => expect(callsTo(calls, "POST", "/orders")).toHaveLength(1));
    const body = callsTo(calls, "POST", "/orders")[0]?.body;
    expect(body).toMatchObject({ items: [{ productCode: 4158, discountPercent: "12" }] });
    expect(body).not.toHaveProperty("discountAboveLimitAccepted");
  });

  it("does not limit a product without a registered limit", async () => {
    const { user } = renderApp("/pedidos/novo?customer=1001", { handlers: handlers(), role: "seller" });
    await cartWith(user, ["Item sem limite"]);
    await typeDiscount(user, "Item sem limite", "50");
    expect(field("Item sem limite")).toHaveValue("50");
    expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
  });

  it("does not block a manager", async () => {
    const { user, calls } = renderApp("/pedidos/novo?customer=1001", { handlers: saveHandlers(), role: "manager" });
    await cartWith(user, ["Item A"]);
    await typeDiscount(user, "Item A", "40");
    expect(field("Item A")).toHaveValue("40");
    noDialog();
    await user.click(screen.getByRole("button", { name: "Confirmar pedido" }));
    await user.click(await screen.findByRole("button", { name: "Sim, enviar" }));
    await waitFor(() => expect(callsTo(calls, "POST", "/orders")).toHaveLength(1));
  });

  it("an old draft above the limit opens, but cannot be saved or sent until corrected", async () => {
    const saved = orderDetail({ items: [orderItem({ productCode: 4158, productDescription: "Item A", unitListPrice: "10", discountPercent: "30" })] });
    const { user } = renderApp(`/pedidos/${ORDER_ID}`, {
      role: "seller",
      handlers: handlers({
        "GET /orders/:id": { body: saved },
        "GET /products/:code": { body: { ...product({ code: 4158, maxDiscountPercent: "12" }), usageCode: null, priceContext: catalog.priceContext } },
      }),
    });
    expect(await screen.findByLabelText("Desconto de Item A (%)")).toHaveValue("30");
    expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: /^(Confirmar|Enviar)(?! para o cliente)/ });
    expect(confirm).toBeDisabled();
    await typeDiscount(user, "Item A", "12");
    await waitFor(() => expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument());
  });
});

describe("Desconto acima do permitido: em lote (vendedor)", () => {
  it("keeps the previous discount on the lines above their limit and applies it to the others", async () => {
    const { user } = renderApp("/pedidos/novo?customer=1001", { handlers: handlers(), role: "seller" });
    await cartWith(user, ["Item A", "Item sem limite"]);
    await user.click(screen.getByRole("button", { name: "Desconto em lote" }));
    const dialog = await screen.findByRole("dialog", { name: "Desconto em lote" });
    await user.type(within(dialog).getByLabelText("Desconto (%)"), "15");
    await user.click(within(dialog).getByRole("button", { name: "Aplicar desconto" }));
    await waitFor(() => expect(field("Item sem limite")).toHaveValue("15"));
    expect(field("Item A")).toHaveValue("");
  });
});
