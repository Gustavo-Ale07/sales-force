import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { CustomerSharePort } from "../data/customer-share";
import type { ShareLinkView } from "../data/ports";
import { draftRecord, networkError } from "../test-doubles";
import { withModal } from "../test-render";
import { ShareIconButton, ShareLabeledButton, ShareLinksSection } from "./customer-share";
import { CustomerOrderSeal } from "./sale-parts";
import { isCustomerOrderDraft } from "../offline/sales-status";

const link = (state: ShareLinkView["state"], id: string = state): ShareLinkView => ({
  id,
  customerCode: 10,
  state,
  createdAt: "2026-11-30T10:00:00.000Z",
  expiresAt: "2026-12-07T10:00:00.000Z",
  openedAt: null,
  usedAt: null,
  revokedAt: null,
  orderId: null,
});

function fakePort(overrides: Partial<CustomerSharePort> = {}): CustomerSharePort & { shareLink: jest.Mock; revoke: jest.Mock } {
  return {
    shareLink: jest.fn(async () => undefined),
    list: jest.fn(async () => []),
    revoke: jest.fn(async (id: string) => link("revoked", id)),
    ...overrides,
  } as never;
}

const settle = () => act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });

describe("Enviar para o cliente (SHARE-1)", () => {
  it("the labeled button at the start of the sale generates and shares for the chosen customer", async () => {
    const port = fakePort();
    await render(withModal(<ShareLabeledButton customerCode={10} port={port} />));
    await fireEvent.press(screen.getByRole("button", { name: "Enviar para o cliente" }));
    await settle();
    expect(port.shareLink).toHaveBeenCalledWith(10);
    expect(screen.getByText("Enviar para o cliente")).toBeTruthy();
  });

  it("the paper plane on the customer row shares for that customer and is disabled while running (no second link)", async () => {
    let release: () => void = () => undefined;
    const port = fakePort({ shareLink: jest.fn(() => new Promise<void>((resolve) => { release = resolve; })) as never });
    await render(withModal(<ShareIconButton customerCode={20} port={port} />));
    const button = screen.getByRole("button", { name: "Enviar para o cliente" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(port.shareLink).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Enviar para o cliente" })).toBeDisabled();
    release();
    await settle();
    expect(screen.getByRole("button", { name: "Enviar para o cliente" })).toBeEnabled();
  });

  it("offline shows the standard error popup and generates nothing", async () => {
    const port = fakePort();
    await render(withModal(<ShareIconButton customerCode={10} port={port} connectivity="offline" />));
    await fireEvent.press(screen.getByRole("button", { name: "Enviar para o cliente" }));
    await settle();
    expect(port.shareLink).not.toHaveBeenCalled();
    expect(screen.getByText("Sem conexão")).toBeTruthy();
  });

  it("a failed generation shows the popup, never the link", async () => {
    const port = fakePort({ shareLink: jest.fn(async () => { throw networkError(); }) as never });
    await render(withModal(<ShareIconButton customerCode={10} port={port} />));
    await fireEvent.press(screen.getByRole("button", { name: "Enviar para o cliente" }));
    await settle();
    expect(screen.getByText("Sem conexão")).toBeTruthy();
  });

  it("lists the links with their state and revokes only after the Force confirmation", async () => {
    const port = fakePort({ list: jest.fn(async () => [link("generated"), link("opened"), link("answered"), link("expired"), link("revoked")]) as never });
    await render(withModal(<ShareLinksSection customerCode={10} port={port} />));
    await settle();
    for (const label of ["Gerado", "Aberto", "Respondido", "Expirado", "Revogado"]) expect(screen.getByText(label)).toBeTruthy();
    // Only the two links still usable can be revoked.
    expect(screen.getAllByRole("button", { name: "Revogar link" })).toHaveLength(2);
    await fireEvent.press(screen.getAllByRole("button", { name: "Revogar link" })[0]!);
    await settle();
    await fireEvent.press(within(screen.getByLabelText("Revogar link?")).getByRole("button", { name: "Cancelar" }));
    await settle();
    expect(port.revoke).not.toHaveBeenCalled();
    await fireEvent.press(screen.getAllByRole("button", { name: "Revogar link" })[0]!);
    await settle();
    await fireEvent.press(within(screen.getByLabelText("Revogar link?")).getByRole("button", { name: "Revogar" }));
    await settle();
    expect(port.revoke).toHaveBeenCalledWith("generated");
  });

  it("shows no list offline", async () => {
    const port = fakePort({ list: jest.fn(async () => [link("generated")]) as never });
    await render(withModal(<ShareLinksSection customerCode={10} port={port} connectivity="offline" />));
    await settle();
    expect(port.list).not.toHaveBeenCalled();
    expect(screen.queryByText("Gerado")).toBeNull();
  });
});

describe("Pedido do cliente seal", () => {
  it("appears only on a customer-link draft that was not sent", async () => {
    expect(isCustomerOrderDraft(draftRecord({ origin: "customer_link" }))).toBe(true);
    expect(isCustomerOrderDraft(draftRecord({ origin: "seller" }))).toBe(false);
    expect(isCustomerOrderDraft(draftRecord({ origin: "customer_link", sendState: "submitted", sendCode: "queued" }))).toBe(false);
    expect(isCustomerOrderDraft(draftRecord())).toBe(false);
    const view = await render(<CustomerOrderSeal draft={draftRecord({ origin: "customer_link" })} />);
    expect(screen.getByText("Pedido do cliente")).toBeTruthy();
    view.unmount();
    await render(<CustomerOrderSeal draft={draftRecord()} />);
    expect(screen.queryByText("Pedido do cliente")).toBeNull();
  });
});
