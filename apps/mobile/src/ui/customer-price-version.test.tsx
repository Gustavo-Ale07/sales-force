import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { CustomerPriceVersion } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import type { PriceVersionPort } from "../data/customer-write";
import { CustomerPriceVersionBlock, priceVersionErrorText } from "./customer-price-version";

const view = (selection: CustomerPriceVersion["selection"]): CustomerPriceVersion => ({
  customerCode: 7,
  tableCode: 3,
  tableName: "Atacado",
  options: [{ versionId: 41, effectiveFrom: "2026-08-17T03:00:00Z", effectiveFromDate: "2026-08-17", label: "Vigência 17/08/2026", current: false }],
  selection,
  effectiveVersionId: 41,
  effectiveSource: "current",
});

const port = (overrides: Partial<PriceVersionPort> = {}): PriceVersionPort => ({ get: jest.fn(async () => view(null)), save: jest.fn(async () => view(null)), ...overrides });

describe("CustomerPriceVersionBlock", () => {
  it("sends the chosen version and date with expectedVersion null", async () => {
    const p = port();
    await render(<CustomerPriceVersionBlock code={7} port={p} />);
    await fireEvent.press(await screen.findByLabelText("Versão da tabela de preço"));
    await fireEvent.press(await screen.findByLabelText("Versão Vigência 17/08/2026"));
    await fireEvent.changeText(await screen.findByLabelText("Válido até"), "10/12/2026");
    await fireEvent.press(screen.getByLabelText("Salvar versão"));
    await waitFor(() => expect(p.save).toHaveBeenCalledWith(7, { versionId: 41, validUntil: "2026-12-10", expectedVersion: null }));
  });

  it("does not send an invalid date", async () => {
    const p = port();
    await render(<CustomerPriceVersionBlock code={7} port={p} />);
    await fireEvent.press(await screen.findByLabelText("Versão da tabela de preço"));
    await fireEvent.press(await screen.findByLabelText("Versão Vigência 17/08/2026"));
    await fireEvent.press(screen.getByLabelText("Salvar versão"));
    expect(p.save).not.toHaveBeenCalled();
  });

  it("renders nothing for a customer without a price table", async () => {
    await render(<CustomerPriceVersionBlock code={7} port={port({ get: jest.fn(async () => ({ ...view(null), tableCode: null, options: [] })) })} />);
    await waitFor(() => expect(screen.queryByLabelText("Versão da tabela de preço")).toBeNull());
  });

  it("shows the server's text on a version conflict", () => {
    const error = new ApiRequestError({ status: 409, code: "version_conflict", message: "Alterado por outra pessoa." } as never);
    expect(priceVersionErrorText(error)).toBe("Alterado por outra pessoa.");
  });
});
