import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import type { LocalNotification } from "@salesforce/mobile-db";
import type { NotificationsPort } from "../offline/tasks-service";
import { phase1Notifications } from "../phase1";
import { colors, radius, spacing } from "../theme";
import { BackLink } from "./back-link";
import { FilterButton, MultiFilterSheet } from "./filter-sheet";
import { formatTaskDateTime } from "./task-dates";

export interface NotificationsScreenProps {
  readonly notifications: NotificationsPort;
  readonly onBack: () => void;
  /** Opens the record a notification is about (order, customer registration, task). */
  readonly onOpenTarget: (target: { readonly refType: LocalNotification["refType"]; readonly refId: string }) => void;
}

/** M-16: central de notificações. Read from the device cache; the refresh runs when the screen opens. */
export function NotificationsScreen({ notifications, onBack, onOpenTarget }: NotificationsScreenProps) {
  const [items, setItems] = useState<LocalNotification[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  // Phase 1: notifications of a type outside the phase are neither listed nor counted (apps/mobile/src/phase1.ts).
  const load = useCallback(async () => setItems(phase1Notifications(await notifications.list())), [notifications]);
  useEffect(() => {
    void notifications.list().then((found) => setItems(phase1Notifications(found)));
    void notifications.refresh().then(load);
  }, [notifications, load]);

  const visible = unreadOnly ? items.filter((item) => item.readAt === null) : items;
  return (
    <View style={styles.screen}>
      <BackLink label="Voltar" onPress={onBack} accessibilityLabel="Voltar" />
      <View style={styles.titleRow}>
        <Text style={styles.title}>Notificações</Text>
        <FilterButton count={unreadOnly ? 1 : 0} onPress={() => setFilterOpen(true)} />
        <Pressable
          style={styles.secondary}
          onPress={() => void notifications.markRead().then(load)}
          accessibilityRole="button"
          accessibilityLabel="Marcar todas como lidas"
        >
          <Text style={styles.secondaryText}>Marcar todas como lidas</Text>
        </Pressable>
      </View>
      <MultiFilterSheet
        visible={filterOpen}
        onClose={() => setFilterOpen(false)}
        selection={{ view: unreadOnly ? [1] : [] }}
        sections={() => [{ key: "view", title: "Exibir", mode: "single", defaultValue: 0, options: [{ value: 0, label: "Todas" }, { value: 1, label: "Não lidas" }] }]}
        onApply={(next) => {
          setUnreadOnly((next.view ?? [])[0] === 1);
          setFilterOpen(false);
        }}
      />
      <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        ListEmptyComponent={<Text style={styles.empty}>Nenhuma notificação.</Text>}
        renderItem={({ item }) => (
          <Pressable
            style={styles.card}
            accessibilityRole="button"
            accessibilityLabel={`${item.title}. ${item.body}`}
            onPress={() => {
              if (item.readAt === null) void notifications.markRead([item.id]).then(load);
              onOpenTarget({ refType: item.refType, refId: item.refId });
            }}
          >
            <Text style={[styles.cardTitle, item.readAt === null && styles.unread]}>{item.title}</Text>
            <Text style={styles.body}>{item.body}</Text>
            <Text style={styles.meta}>{formatTaskDateTime(item.createdAt)}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background, padding: spacing.md, gap: spacing.sm },
  titleRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { fontSize: 20, fontWeight: "700", color: colors.navy },
  filters: { flexDirection: "row", gap: spacing.sm },
  chip: { minHeight: 44, paddingHorizontal: spacing.md, justifyContent: "center", borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  chipText: { fontSize: 14, color: colors.text },
  chipTextOn: { color: colors.onNavy, fontWeight: "700" },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.sm, gap: spacing.xs },
  cardTitle: { fontSize: 16, color: colors.text },
  unread: { fontWeight: "700" },
  body: { fontSize: 14, color: colors.text },
  meta: { fontSize: 12, color: colors.textMuted },
  empty: { fontSize: 14, color: colors.textMuted, padding: spacing.lg },
  secondary: { minHeight: 44, paddingHorizontal: spacing.lg, justifyContent: "center", alignItems: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  secondaryText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
});
