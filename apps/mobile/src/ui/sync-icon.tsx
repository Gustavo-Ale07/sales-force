import { useEffect, useState } from "react";
import { AccessibilityInfo, Animated, Easing, View } from "react-native";
import { Icon } from "./icons";
import type { SyncTone } from "../offline/sync-status-text";

/** Follows the system "reduce motion" setting (Android: animation scale off). Defaults to false until known. */
export function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((value) => {
        if (active) setReduce(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener?.("reduceMotionChanged", setReduce);
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  return reduce;
}

/** Sync state icon (Lucide): RefreshCw spinning while it works, Check when up to date, TriangleAlert on failure. The spin is skipped when the system asks to reduce motion. */
export function SyncIcon({ tone, syncing, color, size = 16 }: { tone: SyncTone; syncing: boolean; color: string; size?: number }) {
  const reduceMotion = useReduceMotion();
  const [turn] = useState(() => new Animated.Value(0));
  const spin = syncing && !reduceMotion;

  useEffect(() => {
    if (!spin) {
      turn.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 900, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin, turn]);

  if (syncing) {
    const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
    return (
      <Animated.View
        testID="sync-icon-spinner"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ width: size, height: size, transform: [{ rotate }] }}
      >
        <Icon name="refresh" color={color} size={size} />
      </Animated.View>
    );
  }
  const glyph = tone === "error" ? "alert" : tone === "ok" ? "check" : "refresh";
  return (
    <View testID={`sync-icon-${tone}`} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <Icon name={glyph} color={color} size={size} />
    </View>
  );
}

