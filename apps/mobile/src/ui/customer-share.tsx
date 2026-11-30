import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import PAPER_PLANE from "../../assets/icons/paper-plane-send.png";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { CustomerSharePort } from "../data/customer-share";
import type { ShareLinkState, ShareLinkView } from "../data/ports";
import { colors, control, radius, spacing } from "../theme";
import { useAppModal } from "./app-modal";
import { useErrorPopup } from "./use-error-popup";

export const SHARE_LABEL = "Enviar para o cliente";

/** Paper plane (monochrome PNG, transparent background, 24/48/72 px) tinted navy; decorative, the button carries the label. */
export const SHARE_ICON_SIZE = 24;
function SharePlane() {
  return <Image source={PAPER_PLANE} style={styles.plane} tintColor={colors.navy} resizeMode="contain" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" testID="share-plane" />;
}

/** Labels of the link states (SHARE-1); only states, no explanation. */
export const SHARE_STATE_LABEL: Record<ShareLinkState, string> = {
  generated: "Gerado",
  opened: "Aberto",
  answered: "Respondido",
  expired: "Expirado",
  revoked: "Revogado",
};

const STATE_COLOR: Record<ShareLinkState, string> = { generated: colors.navy, opened: colors.navy, answered: colors.ok, expired: colors.textMuted, revoked: colors.red };

/** A link that can still be used is the only one worth revoking. */
export function isRevocable(state: ShareLinkState): boolean {
  return state === "generated" || state === "opened";
}

/**
 * Generates the link and opens the share list. Loading and disabled at once (a second press does nothing while it runs); offline or any
 * failure shows the standard Force popup and shares nothing.
 */
export function useShareLink(port: CustomerSharePort, connectivity?: ConnectivityState) {
  const errors = useErrorPopup();
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const start = useCallback(
    async (customerCode: number) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      try {
        if (connectivity === "offline") {
          errors.reportCode("offline");
          return;
        }
        await port.shareLink(customerCode);
      } catch (error) {
        errors.report(error);
      } finally {
        running.current = false;
        if (mounted.current) setBusy(false);
      }
    },
    [port, connectivity, errors],
  );
  return { busy, start };
}

/** Paper plane on a customer row of Clientes: icon only. */
export function ShareIconButton({ customerCode, port, connectivity }: { customerCode: number; port: CustomerSharePort; connectivity?: ConnectivityState }) {
  const { busy, start } = useShareLink(port, connectivity);
  return (
    <Pressable
      style={[styles.iconButton, busy && styles.disabled]}
      onPress={() => void start(customerCode)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={SHARE_LABEL}
      accessibilityState={{ disabled: busy, busy }}
    >
      {busy ? <ActivityIndicator color={colors.navy} /> : <SharePlane />}
    </Pressable>
  );
}

/** "Enviar para o cliente" at the start of a sale, once the customer is chosen. */
export function ShareLabeledButton({ customerCode, port, connectivity }: { customerCode: number; port: CustomerSharePort; connectivity?: ConnectivityState }) {
  const { busy, start } = useShareLink(port, connectivity);
  return (
    <Pressable
      style={[styles.labeled, busy && styles.disabled]}
      onPress={() => void start(customerCode)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={SHARE_LABEL}
      accessibilityState={{ disabled: busy, busy }}
    >
      {busy ? <ActivityIndicator color={colors.navy} /> : <SharePlane />}
      <Text style={styles.labeledText}>{SHARE_LABEL}</Text>
    </Pressable>
  );
}

const dateOf = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** Links of a customer with their state and "Revogar" (confirmed in the Force modal). Online read; nothing is shown offline. */
export function ShareLinksSection({ customerCode, port, connectivity }: { customerCode: number; port: CustomerSharePort; connectivity?: ConnectivityState }) {
  const modal = useAppModal();
  const errors = useErrorPopup();
  const online = connectivity !== "offline";
  const [links, setLinks] = useState<readonly ShareLinkView[] | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!online) return;
    let current = true;
    port
      .list(customerCode)
      .then((found) => current && setLinks(found))
      .catch(() => undefined); // The ficha stays complete without the list.
    return () => {
      current = false;
    };
  }, [port, customerCode, online, reload]);

  async function revoke(link: ShareLinkView) {
    if (revoking !== null) return;
    const confirmed = await modal.confirm({ title: "Revogar link?", confirmLabel: "Revogar", cancelLabel: "Cancelar", destructive: true });
    if (!confirmed) return;
    setRevoking(link.id);
    try {
      await port.revoke(link.id);
      setReload((n) => n + 1);
    } catch (error) {
      errors.report(error);
    } finally {
      setRevoking(null);
    }
  }

  if (!online || links === null || links.length === 0) return null;
  return (
    <View style={styles.section} accessibilityLabel="Links enviados ao cliente">
      <Text style={styles.sectionTitle} accessibilityRole="header">Links enviados</Text>
      {links.map((link) => (
        <View key={link.id} style={styles.linkRow} accessibilityLabel={`Link ${SHARE_STATE_LABEL[link.state]}`}>
          <View style={styles.linkInfo}>
            <Text style={[styles.state, { color: STATE_COLOR[link.state] }]}>{SHARE_STATE_LABEL[link.state]}</Text>
            <Text style={styles.date}>{dateOf(link.createdAt)}</Text>
          </View>
          {isRevocable(link.state) && (
            <Pressable
              style={[styles.revoke, revoking === link.id && styles.disabled]}
              onPress={() => void revoke(link)}
              disabled={revoking !== null}
              accessibilityRole="button"
              accessibilityLabel="Revogar link"
            >
              <Text style={styles.revokeText}>Revogar</Text>
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  iconButton: { width: control.height, height: control.height, alignItems: "center", justifyContent: "center" },
  plane: { width: SHARE_ICON_SIZE, height: SHARE_ICON_SIZE },
  labeled: { minHeight: control.height, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, backgroundColor: colors.surface },
  labeledText: { color: colors.navy, fontWeight: "800", fontSize: 15 },
  disabled: { opacity: 0.5 },
  section: { gap: spacing.sm },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: colors.text },
  linkRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  linkInfo: { flex: 1, gap: 2 },
  state: { fontSize: 14, fontWeight: "800" },
  date: { fontSize: 12, color: colors.textMuted },
  revoke: { minHeight: control.height, justifyContent: "center", paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.red },
  revokeText: { color: colors.red, fontWeight: "700", fontSize: 14 },
});
