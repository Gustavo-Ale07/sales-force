import { lineFromProduct } from "../data/order-draft";
import { orderEntryConfiguration, product } from "../test-doubles";
import { passesCopyMinimum } from "./ask-minimum";

const lines = [{ ...lineFromProduct(product(4158, { listPrice: { state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 } }), "k1"), quantityText: "1" }];

/** "Duplicar" and "Repetir último pedido" on the app: the copy is made on the device, so it is checked there. */
async function copy(action: "warn" | "block", options: { isSeller?: boolean; press?: string } = {}) {
  const shown: { title: string; buttons: string[] }[] = [];
  const result = await passesCopyMinimum({
    isSeller: options.isSeller ?? true,
    lines,
    modal: {
      show: (modal) => {
        shown.push({ title: modal.title, buttons: modal.buttons?.map((button) => button.label) ?? [] });
        modal.buttons?.find((button) => button.label === options.press)?.onPress?.();
      },
    },
    configuration: async () => orderEntryConfiguration(),
    rules: async () => ({ negotiationAction: "warn", rule: { minimumValue: "100", action } }),
  });
  return { result, shown };
}

describe("passesCopyMinimum", () => {
  const MESSAGE = "Pedido mínimo de R$ 100,00 do representante.";

  it("warn: asks, and the copy is made only when confirmed", async () => {
    expect(await copy("warn", { press: "Seguir assim mesmo" })).toEqual({ result: true, shown: [{ title: MESSAGE, buttons: ["Seguir assim mesmo", "Voltar"] }] });
    expect((await copy("warn", { press: "Voltar" })).result).toBe(false);
  });

  it("block: informs and makes no copy", async () => {
    expect(await copy("block", { press: "Ok" })).toEqual({ result: false, shown: [{ title: MESSAGE, buttons: ["Ok"] }] });
  });

  it("a manager is neither asked nor limited", async () => {
    expect(await copy("block", { isSeller: false })).toEqual({ result: true, shown: [] });
  });
});
