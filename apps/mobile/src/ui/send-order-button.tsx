import { createContext, useContext, useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { MAIL_SOLUTIONS, type MailOutcome, type OrderMailPort } from "../data/order-mail";
import type { SendOrderResult } from "../offline/order-send-pdf";
import { colors, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { Icon } from "./icons";
import { useErrorPopup } from "./use-error-popup";

/** E-mail by the Force; the shell provides it only while online. Absent = the share list alone. */
export const OrderMailContext = createContext<OrderMailPort | undefined>(undefined);

const emailError = (value: string): string | null => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? null : "Informe um e-mail válido");

/**
 * "Enviar para o cliente" on an order already made; can be pressed again at any time. With the Force's e-mail turned on and the
 * order on the server (`serverId`), offers it besides the share list; otherwise builds the PDF and opens the share list.
 */
export function SendOrderButton({ send, serverId = null, onChangeCustomer }: { send: () => Promise<SendOrderResult>; serverId?: string | null; onChangeCustomer?: () => void }) {
  const mail = useContext(OrderMailContext);
  const modal = useAppModal();
  const errors = useErrorPopup();
  const [busy, setBusy] = useState<string | null>(null);
  const sending = busy !== null;
  const running = useRef(false);

  async function exclusive<T>(label: string, task: () => Promise<T>): Promise<T | null> {
    if (running.current) return null;
    running.current = true;
    setBusy(label);
    try {
      return await task();
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  async function press() {
    if (mail === undefined || serverId === null) return share();
    const offer = await exclusive("Aguarde...", async () => {
      if (!(await mail.enabled().catch(() => false))) return { enabled: false, address: "" };
      return { enabled: true, address: await mail.emailOf(serverId).catch(() => "") };
    });
    if (offer === null) return;
    if (offer.enabled) ask(mail, serverId, offer.address);
    else await share();
  }

  function ask(port: OrderMailPort, orderId: string, address: string) {
    modal.show({
      variant: "confirm",
      title: "Enviar para o cliente",
      input: { label: "E-mail", initialValue: address, keyboard: "email-address", validate: emailError },
      buttons: [
        { label: "E-mail", role: "primary", needsInput: true, onPress: (to = "") => void deliver(port, orderId, to) },
        { label: "Compartilhar", role: "secondary", onPress: () => void share() },
        { label: "Voltar", role: "cancel" },
      ],
    });
  }

  async function deliver(port: OrderMailPort, orderId: string, to: string) {
    const outcome = await exclusive("Enviando e-mail...", () => port.send(orderId, to).catch((): MailOutcome => ({ status: "failed", problem: "unknown" })));
    if (outcome === null) return;
    if (outcome.status === "sent") modal.show({ variant: "info", title: "E-mail enviado", message: to });
    else if (outcome.status === "waiting") modal.show({ variant: "info", title: "Envio em andamento", message: "Confira em alguns minutos antes de reenviar." });
    else
      modal.show({
        variant: "error",
        title: "E-mail não enviado",
        message: MAIL_SOLUTIONS[outcome.problem],
        buttons: [
          { label: "Tentar de novo", role: "primary", onPress: () => ask(port, orderId, to) },
          { label: "Voltar", role: "cancel" },
        ],
      });
  }

  async function share() {
    const result = await exclusive("Gerando PDF...", () => send().catch((): SendOrderResult => ({ ok: false, reason: "failed" })));
    if (result === null || result.ok) return;
    if (result.reason === "empty") modal.show({ variant: "error", title: "PDF não gerado", message: "Este pedido não tem itens." });
    else if (result.reason === "offline") modal.show({ variant: "error", title: "Sem conexão", message: "Conecte-se à internet para enviar este pedido." });
    else if (result.reason === "customer_unavailable") errors.reportCode("customer_unavailable", onChangeCustomer === undefined ? {} : { change_customer: onChangeCustomer }, undefined, { title: "PDF não gerado" });
    else errors.reportCode("pdf_failed", { retry: () => void share() });
  }

  return (
    <Pressable
      style={[styles.button, sending && styles.off]}
      disabled={sending}
      onPress={() => void press()}
      accessibilityRole="button"
      accessibilityLabel="Enviar para o cliente"
      accessibilityState={{ disabled: sending, busy: sending }}
    >
      <Icon name="send" color={colors.navy} size={18} />
      <Text style={styles.text}>{busy ?? "Enviar para o cliente"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, borderRadius: 8, borderWidth: 1, borderColor: colors.navy, backgroundColor: colors.surface, paddingHorizontal: spacing.md },
  text: { color: colors.navy, fontWeight: "700", fontSize: 15, flexShrink: 1 },
  off: { opacity: 0.6 },
});
