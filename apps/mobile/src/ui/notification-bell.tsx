import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatCount } from "../data/display-format";
import { phase1Notifications } from "../phase1";
import { colors } from "../theme";
import { Icon } from "./icons";

/** "99+" above 99, otherwise the number with the thousands separator. */
export function unreadBadgeText(count: number): string {
  return count > 99 ? "99+" : formatCount(count);
}

/** Unread notifications of the types the current phase shows (the same filter as the notification centre). */
export function countUnread(items: readonly { readonly readAt: string | null; readonly refType: string }[]): number {
  return phase1Notifications(items).filter((item) => item.readAt === null).length;
}

/** Header bell (same icon as the site) with the number of unread notifications; no badge at zero. */
export function NotificationBell({ unread, onPress }: { readonly unread: number; readonly onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={unread > 0 ? `Abrir notificações, ${formatCount(unread)} não ${unread === 1 ? "lida" : "lidas"}` : "Abrir notificações"}
      hitSlop={8}
      testID="header-notifications"
    >
      <Icon name="bell" color={colors.onNavy} size={22} />
      {unread > 0 && (
        <View style={styles.badge} testID="header-notifications-badge">
          <Text style={styles.badgeText} numberOfLines={1}>{unreadBadgeText(unread)}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: { position: "absolute", top: -6, right: -8, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: colors.red, alignItems: "center", justifyContent: "center" },
  badgeText: { color: colors.onNavy, fontSize: 10, fontWeight: "800" },
});
