import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { colors } from "../theme";

/**
 * What lies under a panel. While `covered` it is not drawn, not touchable and not read by the screen reader, but stays mounted
 * and laid out, so the typed search and the scroll position are there when the panel closes.
 *
 * `collapsable={false}` is always set: on the New Architecture a flattened view lets a descendant's stacking order escape and
 * paint over a later sibling (the search lens over the Notificações title).
 */
export function Underlay({ covered, children, testID }: { covered: boolean; children: ReactNode; testID?: string }) {
  return (
    <View
      style={[styles.fill, covered && styles.covered]}
      collapsable={false}
      pointerEvents={covered ? "none" : "auto"}
      importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
      accessibilityElementsHidden={covered}
      testID={testID}
    >
      {children}
    </View>
  );
}

/** A panel over the whole of its parent. `covered` = another panel is on top of this one. */
export function OverlayPanel({ covered = false, children, testID }: { covered?: boolean; children: ReactNode; testID?: string }) {
  return (
    <View style={styles.panel} collapsable={false} pointerEvents="box-none">
      <Underlay covered={covered} {...(testID === undefined ? {} : { testID })}>
        <View style={styles.surface}>{children}</View>
      </Underlay>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  covered: { opacity: 0 },
  panel: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  surface: { flex: 1, backgroundColor: colors.background },
});
