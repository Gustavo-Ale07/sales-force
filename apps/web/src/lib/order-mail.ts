import { queryOptions } from "@tanstack/react-query";
import { callApi, type ApiClient } from "./api";

/** E-mail sent by the Force, with the order's PDF attached (PAR-1 with the app's `data/order-mail.ts`). */

export type MailProblem = "auth" | "unavailable" | "recipient_rejected" | "unknown";

export type MailOutcome =
  | { readonly status: "sent" }
  | { readonly status: "failed"; readonly problem: MailProblem }
  /** Still queued when the wait ran out: it may yet be delivered. */
  | { readonly status: "waiting" };

export const MAIL_SOLUTIONS: Record<MailProblem, string> = {
  auth: "Peça ao administrador para conferir a senha do e-mail do Force.",
  unavailable: "O servidor de e-mail não respondeu. Tente de novo em alguns minutos ou envie pelo WhatsApp.",
  recipient_rejected: "Endereço recusado. Confira o e-mail do cliente e envie de novo.",
  unknown: "Tente de novo. Se continuar, envie pelo WhatsApp e avise o administrador.",
};

const WAIT_MS = 1500;
const ATTEMPTS = 20;

export function mailStatusQueryOptions(api: ApiClient) {
  return queryOptions({
    queryKey: ["mail", "status"],
    queryFn: () => callApi(() => api.GET("/mail/status")),
    retry: false,
  });
}

/** Asks the server to send and follows the request for a short time. Nothing of the order is changed. */
export async function sendOrderByMail(api: ApiClient, orderId: string, to: string): Promise<MailOutcome> {
  const { requestId } = await callApi(() => api.POST("/orders/{id}/email", { params: { path: { id: orderId } }, body: { to } }));
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    // A failed reading is not a failed delivery: keep asking.
    const state = await callApi(() => api.GET("/orders/email-requests/{requestId}", { params: { path: { requestId } } })).catch(() => null);
    if (state?.status === "sent") return { status: "sent" };
    if (state?.status === "failed") return { status: "failed", problem: state.problem ?? "unknown" };
  }
  return { status: "waiting" };
}
