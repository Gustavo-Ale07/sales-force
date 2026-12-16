import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createApiAuthClient } from "../lib/api-auth-client";
import { createWebApiClient } from "../lib/api";
import { AppServicesProvider } from "../lib/app-context";
import { defaultRuntimeConfig } from "../lib/runtime-config";
import { callsTo, createMockApi, type Handlers } from "../test/harness";
import { SendToCustomerDialog } from "./send-to-customer-dialog";

function open(extra: Handlers) {
  const mock = createMockApi({
    "GET /mail/status": { body: { enabled: true } },
    "POST /orders/:id/email": { status: 202, body: { requestId: "r-1" } },
    ...extra,
  });
  const api = createWebApiClient({ fetch: mock.fetch, origin: "http://localhost" });
  render(
    <AppServicesProvider value={{ config: defaultRuntimeConfig, authClient: createApiAuthClient(api), api }}>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
        <SendToCustomerDialog orderId="o-1" customerName="Cliente Teste" initialMobile="" initialEmail="compras@example.test" onClose={() => undefined} />
      </QueryClientProvider>
    </AppServicesProvider>,
  );
  return { calls: mock.calls, user: userEvent.setup() };
}

describe("Enviar para o cliente: e-mail by the Force", () => {
  it("sends to the chosen address and confirms", async () => {
    const { user, calls } = open({ "GET /orders/email-requests/:requestId": { body: { status: "sent", problem: null } } });
    const field = screen.getByLabelText("E-mail");
    await user.clear(field);
    await user.type(field, "outro@example.test");
    const button = screen.getByRole("button", { name: "E-mail" });
    await screen.findByRole("button", { name: "E-mail", busy: false });
    await user.click(button);
    expect(await screen.findByRole("dialog", { name: "E-mail enviado" })).toHaveTextContent("outro@example.test");
    expect(callsTo(calls, "POST", "/orders/o-1/email")[0]?.body).toEqual({ to: "outro@example.test" });
  });

  it("shows the solution for the problem and stays open", async () => {
    const { user, calls } = open({ "GET /orders/email-requests/:requestId": { body: { status: "failed", problem: "auth" } } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    await user.click(screen.getByRole("button", { name: "E-mail" }));
    expect(await screen.findByText(/conferir a senha do e-mail/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "WhatsApp" })).toBeInTheDocument();
    expect(callsTo(calls, "POST", "/orders/o-1/email")).toHaveLength(1);
  });
});
