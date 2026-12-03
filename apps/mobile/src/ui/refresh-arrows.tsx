import { useEffect, useState } from "react";
import { Animated, Easing } from "react-native";
import { Icon } from "./icons";
import { useReduceMotion } from "./sync-icon";

/** Lucide RefreshCw; spins while `spinning` (static when the system asks to reduce motion). */
export function RefreshArrows({ color, size = 24, spinning = false, testID }: { color: string; size?: number; spinning?: boolean; testID?: string }) {
  const reduceMotion = useReduceMotion();
  const [turn] = useState(() => new Animated.Value(0));
  const spin = spinning && !reduceMotion;
  useEffect(() => {
    if (!spin) {
      turn.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: 1000, easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [spin, turn]);

  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: size, height: size }, { transform: [{ rotate }] }]}
    >
      <Icon name="refresh" color={color} size={size} />
    </Animated.View>
  );
}
