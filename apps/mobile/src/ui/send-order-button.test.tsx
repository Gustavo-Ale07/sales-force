import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import type { OrderMailPort } from "../data/order-mail";
import { AppModalProvider } from "./app-modal";
import { ErrorActionsContext } from "./use-error-popup";
import { OrderMailContext, SendOrderButton } from "./send-order-button";

const port = (overrides: Partial<OrderMailPort> = {}): OrderMailPort => ({
  enabled: jest.fn(async () => true),
  emailOf: jest.fn(async () => "compras@example.test"),
  send: jest.fn(async () => ({ status: "sent" as const })),
  ...overrides,
});

const share = jest.fn(async () => ({ ok: true as const }));

async function show(mail: OrderMailPort | undefined, serverId: string | null = "o-1") {
  await render(
    <AppModalProvider>
      <ErrorActionsContext.Provider value={{}}>
        <OrderMailContext.Provider value={mail}>
          <SendOrderButton send={share} serverId={serverId} />
        </OrderMailContext.Provider>
      </ErrorActionsContext.Provider>
    </AppModalProvider>,
  );
  await fireEvent.press(screen.getByRole("button", { name: "Enviar para o cliente" }));
}

beforeEach(() => share.mockClear());

it("sends the PDF by the Force to the address of the registry, which can be changed", async () => {
  const mail = port();
  await show(mail);
  await fireEvent.changeText(await waitFor(() => screen.getByDisplayValue("compras@example.test")), "outro@example.test");
  await fireEvent.press(screen.getByRole("button", { name: "E-mail" }));
  await waitFor(() => expect(screen.getByText("E-mail enviado")).toBeTruthy());
  expect(mail.send).toHaveBeenCalledWith("o-1", "outro@example.test");
  expect(share).not.toHaveBeenCalled();
});

it("keeps the dialog open on an invalid address", async () => {
  const mail = port();
  await show(mail);
  await fireEvent.changeText(await waitFor(() => screen.getByDisplayValue("compras@example.test")), "sem-arroba");
  await fireEvent.press(screen.getByRole("button", { name: "E-mail" }));
  expect(screen.getByText("Informe um e-mail válido")).toBeTruthy();
  expect(mail.send).not.toHaveBeenCalled();
});

it("shows the solution when the delivery fails", async () => {
  await show(port({ send: jest.fn(async () => ({ status: "failed" as const, problem: "recipient_rejected" as const })) }));
  await waitFor(() => screen.getByDisplayValue("compras@example.test"));
  await fireEvent.press(screen.getByRole("button", { name: "E-mail" }));
  await waitFor(() => expect(screen.getByText("E-mail não enviado")).toBeTruthy());
  expect(screen.getByText(/Endereço recusado/)).toBeTruthy();
});

it("uses the share list when the e-mail is off, offline or the order is only on the device", async () => {
  await show(port({ enabled: jest.fn(async () => false) }));
  await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
  await screen.unmount();
  await show(undefined);
  await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
  await screen.unmount();
  const mail = port();
  await show(mail, null);
  await waitFor(() => expect(share).toHaveBeenCalledTimes(3));
  expect(mail.enabled).not.toHaveBeenCalled();
});
