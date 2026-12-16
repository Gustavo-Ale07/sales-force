import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import type { SendOrderResult } from "../offline/order-send-pdf";
import { colors, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { Icon } from "./icons";
import { useErrorPopup } from "./use-error-popup";

/** "Enviar para o cliente" on an order already made: builds the PDF and opens the share list; can be pressed again at any time. */
export function SendOrderButton({ send }: { send: () => Promise<SendOrderResult> }) {
  const modal = useAppModal();
  const errors = useErrorPopup();
  const [sending, setSending] = useState(false);
  const running = useRef(false);

  async function press() {
    if (running.current) return;
    running.current = true;
    setSending(true);
    const result = await send().catch((): SendOrderResult => ({ ok: false, reason: "failed" }));
    running.current = false;
    setSending(false);
    if (result.ok) return;
    if (result.reason === "empty") modal.show({ variant: "error", title: "PDF não gerado", message: "Este pedido não tem itens." });
    else if (result.reason === "offline") modal.show({ variant: "error", title: "Sem conexão", message: "Conecte-se à internet para enviar este pedido." });
    else if (result.reason === "customer_unavailable") errors.reportCode("customer_unavailable", {}, undefined, { title: "PDF não gerado" });
    else errors.reportCode("pdf_failed", { retry: () => void press() });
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
      <Text style={styles.text}>{sending ? "Gerando PDF..." : "Enviar para o cliente"}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, borderRadius: 8, borderWidth: 1, borderColor: colors.navy, backgroundColor: colors.surface, paddingHorizontal: spacing.md },
  text: { color: colors.navy, fontWeight: "700", fontSize: 15, flexShrink: 1 },
  off: { opacity: 0.6 },
});
