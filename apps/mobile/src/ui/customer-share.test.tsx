import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import type { CustomerSharePort } from "../data/customer-share";
import type { ShareLinkView } from "../data/ports";
import { draftRecord, networkError } from "../test-doubles";
import { withModal } from "../test-render";
import { ApiRequestError } from "../data/api";
import { ShareActions, ShareIconButton, ShareLabeledButton, ShareLinksSection, ShareUsualButton } from "./customer-share";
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
    await fireEvent.press(screen.getByRole("button", { name: "Link para o cliente montar" }));
    await settle();
    expect(port.shareLink).toHaveBeenCalledWith(10);
    expect(screen.getByText("Link para o cliente montar")).toBeTruthy();
  });

  it("the paper plane on the customer row shares for that customer and is disabled while running (no second link)", async () => {
    let release: () => void = () => undefined;
    const port = fakePort({ shareLink: jest.fn(() => new Promise<void>((resolve) => { release = resolve; })) as never });
    await render(withModal(<ShareIconButton customerCode={20} port={port} />));
    const button = screen.getByRole("button", { name: "Link para o cliente montar" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(port.shareLink).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Link para o cliente montar" })).toBeDisabled();
    release();
    await settle();
    expect(screen.getByRole("button", { name: "Link para o cliente montar" })).toBeEnabled();
  });

  it("offline shows the standard error popup and generates nothing", async () => {
    const port = fakePort();
    await render(withModal(<ShareIconButton customerCode={10} port={port} connectivity="offline" />));
    await fireEvent.press(screen.getByRole("button", { name: "Link para o cliente montar" }));
    await settle();
    expect(port.shareLink).not.toHaveBeenCalled();
    expect(screen.getByText("Sem conexão")).toBeTruthy();
  });

  it("a failed generation shows the popup, never the link", async () => {
    const port = fakePort({ shareLink: jest.fn(async () => { throw networkError(); }) as never });
    await render(withModal(<ShareIconButton customerCode={10} port={port} />));
    await fireEvent.press(screen.getByRole("button", { name: "Link para o cliente montar" }));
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

describe("Mandar itens de sempre (SHARE-1)", () => {
  const usualPort = (available: boolean | Error, overrides: Partial<CustomerSharePort> = {}) =>
    fakePort({ usualAvailable: jest.fn(async () => { if (available instanceof Error) throw available; return available; }) as never, ...overrides }) as never as CustomerSharePort & { shareLink: jest.Mock; usualAvailable: jest.Mock };

  it("shows the button next to the ordinary one only when the server says available", async () => {
    const port = usualPort(true);
    await render(withModal(<ShareActions customerCode={10} port={port} />));
    await settle();
    expect(port.usualAvailable).toHaveBeenCalledWith(10);
    const row = within(screen.getByTestId("share-actions"));
    expect(row.getByRole("button", { name: "Link para o cliente montar" })).toBeTruthy();
    expect(row.getByRole("button", { name: "Mandar itens de sempre" })).toBeTruthy();
  });

  it.each([["unavailable", false], ["error", new Error("boom")]] as const)("hides the button when the check says %s", async (_name, result) => {
    await render(withModal(<ShareActions customerCode={10} port={usualPort(result)} />));
    await settle();
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).toBeNull();
    expect(screen.getByRole("button", { name: "Link para o cliente montar" })).toBeTruthy();
  });

  it("does not show while loading", async () => {
    const port = usualPort(true, { usualAvailable: jest.fn(() => new Promise<boolean>(() => undefined)) as never });
    await render(withModal(<ShareUsualButton customerCode={10} port={port} />));
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).toBeNull();
  });

  it("never asks offline", async () => {
    const offline = usualPort(true);
    await render(withModal(<ShareUsualButton customerCode={10} port={offline} connectivity="offline" />));
    await settle();
    expect(offline.usualAvailable).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Mandar itens de sempre" })).toBeNull();
  });

  it("press generates the usual link for the customer, disabled while running", async () => {
    let release: () => void = () => undefined;
    const port = usualPort(true, { shareLink: jest.fn(() => new Promise<void>((resolve) => { release = resolve; })) as never });
    await render(withModal(<ShareUsualButton customerCode={10} port={port} />));
    await settle();
    const button = screen.getByRole("button", { name: "Mandar itens de sempre" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(port.shareLink).toHaveBeenCalledTimes(1);
    expect(port.shareLink).toHaveBeenCalledWith(10, "usual");
    expect(screen.getByRole("button", { name: "Mandar itens de sempre" })).toBeDisabled();
    release();
    await settle();
    expect(screen.getByRole("button", { name: "Mandar itens de sempre" })).toBeEnabled();
  });

  it("a 409 no_usual_items becomes the standard alert", async () => {
    const refused = new ApiRequestError({ status: 409, code: "conflict", message: "Cliente sem itens de sempre", reason: "no_usual_items", details: { reason: "no_usual_items" } });
    const port = usualPort(true, { shareLink: jest.fn(async () => { throw refused; }) as never });
    await render(withModal(<ShareUsualButton customerCode={10} port={port} />));
    await settle();
    await fireEvent.press(screen.getByRole("button", { name: "Mandar itens de sempre" }));
    await settle();
    expect(screen.getByText("Sem itens de sempre")).toBeTruthy();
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
