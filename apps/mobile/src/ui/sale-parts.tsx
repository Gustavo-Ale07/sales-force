import { StyleSheet, Text, View } from "react-native";
import { formatBrl } from "../lib/money";
import type { SalesRow } from "../offline/sales";
import { isCustomerOrderDraft, saleBadge, type BadgeTone } from "../offline/sales-status";
import { colors, spacing } from "../theme";

const TONE_COLOR: Record<BadgeTone, string> = { neutral: colors.textMuted, info: colors.navy, ok: colors.ok, warning: colors.warning, danger: colors.red };

export function SaleBadgeView({ status, remoteId, lastError, sendState, sendCode, erpStage }: { status: SalesRow["draft"]["status"]; remoteId: string | null; lastError?: string | null; sendState?: SalesRow["draft"]["sendState"]; sendCode?: string | null; erpStage?: SalesRow["draft"]["erpStage"] }) {
  const badge = saleBadge({ status, remoteId, lastError: lastError ?? null, sendState: sendState ?? null, sendCode: sendCode ?? null, erpStage: erpStage ?? null });
  return (
    <View style={[styles.badge, { borderColor: TONE_COLOR[badge.tone] }]}>
      <Text style={[styles.badgeText, { color: TONE_COLOR[badge.tone] }]}>{badge.label}</Text>
    </View>
  );
}

/** SHARE-1 seal, same wording as the site; renders nothing for any other order. */
export function CustomerOrderSeal({ draft }: { draft: Partial<Pick<SalesRow["draft"], "origin" | "sendState">> }) {
  if (!isCustomerOrderDraft(draft)) return null;
  return (
    <View style={[styles.badge, { borderColor: colors.navy }]} accessibilityLabel="Pedido do cliente">
      <Text style={[styles.badgeText, { color: colors.navy }]}>Pedido do cliente</Text>
    </View>
  );
}

export function describeSaleValue(value: SalesRow["value"]): string {
  if (value.amount === null) return "Sem valor";
  return formatBrl(value.amount) ?? value.amount;
}

const styles = StyleSheet.create({
  badge: { borderWidth: 1, borderRadius: 12, paddingHorizontal: spacing.sm, paddingVertical: 2 },
  badgeText: { fontSize: 12, fontWeight: "700" },
});
