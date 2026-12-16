import { callApi, type ApiClient } from "./api";

/** E-mail sent by the Force, with the order's PDF attached; online only (PAR-1 with the site's `lib/order-mail.ts`). */

export type MailProblem = "auth" | "unavailable" | "recipient_rejected" | "unknown";

export type MailOutcome =
  | { readonly status: "sent" }
  | { readonly status: "failed"; readonly problem: MailProblem }
  /** Still queued when the wait ran out: it may yet be delivered. */
  | { readonly status: "waiting" };

export const MAIL_SOLUTIONS: Record<MailProblem, string> = {
  auth: "Peça ao administrador para conferir a senha do e-mail do Force.",
  unavailable: "O servidor de e-mail não respondeu. Tente de novo em alguns minutos ou use Compartilhar.",
  recipient_rejected: "Endereço recusado. Confira o e-mail do cliente e envie de novo.",
  unknown: "Tente de novo. Se continuar, use Compartilhar e avise o administrador.",
};

export interface OrderMailPort {
  enabled(): Promise<boolean>;
  /** E-mail of the order's customer in the registry; empty when it has none. */
  emailOf(orderId: string): Promise<string>;
  send(orderId: string, to: string): Promise<MailOutcome>;
}

const WAIT_MS = 1500;
const ATTEMPTS = 20;

export function createOrderMailPort(api: ApiClient, wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): OrderMailPort {
  return {
    async enabled() {
      return (await callApi(() => api.GET("/mail/status"))).enabled;
    },
    async emailOf(orderId) {
      const order = await callApi(() => api.GET("/orders/{id}", { params: { path: { id: orderId } } }));
      const customer = await callApi(() => api.GET("/customers/{code}", { params: { path: { code: order.customerCode } } }));
      return customer.registry?.email ?? "";
    },
    async send(orderId, to) {
      const { requestId } = await callApi(() => api.POST("/orders/{id}/email", { params: { path: { id: orderId } }, body: { to } }));
      for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
        if (attempt > 0) await wait(WAIT_MS);
        // A failed reading is not a failed delivery: keep asking.
        const state = await callApi(() => api.GET("/orders/email-requests/{requestId}", { params: { path: { requestId } } })).catch(() => null);
        if (state?.status === "sent") return { status: "sent" };
        if (state?.status === "failed") return { status: "failed", problem: state.problem ?? "unknown" };
      }
      return { status: "waiting" };
    },
  };
}
