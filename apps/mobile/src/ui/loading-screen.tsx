import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Svg, { Circle } from "react-native-svg";
import type { SellerStep } from "../offline/sync-steps-text";
import { loadingColors, spacing } from "../theme";
import { Icon } from "./icons";
import { SyncIcon, useReduceMotion } from "./sync-icon";
import { useInsets } from "./use-insets";

/** How long "Tudo pronto!" stays before the fade-out starts, and how long the fade takes. */
export const DONE_HOLD_MS = 1000;
export const FADE_MS = 300;
const RING = 148;
const STROKE = 10;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const SYMBOL_OPACITY = 0.07;

const STATE_TEXT: Readonly<Record<SellerStep["state"], string>> = { pending: "aguardando", running: "em andamento", done: "concluído" };

/**
 * The Plac symbol in one color: a white disc with the P cut out (the P is painted with the screen color, so the background shows through),
 * at 7 % opacity. Drawn with Views and a letter because the shipped icon-p.png is a flat red/navy artwork with no transparent P to cut.
 */
function PlacMark({ size, color, style }: { size: number; color: string; style: object }) {
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ position: "absolute", width: size, height: size, borderRadius: size / 2, backgroundColor: loadingColors.onColor, opacity: SYMBOL_OPACITY, alignItems: "center", justifyContent: "center" }, style]}
    >
      <Text style={{ fontSize: size * 0.72, fontWeight: "900", color, includeFontPadding: false }}>P</Text>
    </View>
  );
}

/** Finished step = check, current = spinner, next = dimmed ring. The row label carries the state too (never color only). */
function StepMark({ state, error }: { state: SellerStep["state"]; error: boolean }) {
  if (state === "running" && !error) return <SyncIcon tone="busy" syncing color={loadingColors.onColor} size={22} />;
  if (state === "done") {
    return (
      <View style={styles.markDone} testID="loading-step-check">
        <Icon name="check" color={loadingColors.onColor} size={20} />
      </View>
    );
  }
  return <View style={styles.markPending} />;
}

export interface LoadingScreenProps {
  /** Real progress, 0..100. */
  readonly percent: number;
  readonly steps: readonly SellerStep[];
  /** Everything finished: green screen, then fade out and `onDone`. */
  readonly done: boolean;
  readonly onDone?: () => void;
  /** The run failed: nothing spins any more (the app's error popup explains the cause and how to try again). */
  readonly error?: boolean;
}

/** Loading screen of the full sync (login and "Sincronizar agora"): navy while working, green "Tudo pronto!" at the end. */
export function LoadingScreen({ percent, steps, done, onDone, error = false }: LoadingScreenProps) {
  const reduceMotion = useReduceMotion();
  const insets = useInsets();
  const { width, height } = useWindowDimensions();
  const shown = Math.max(0, Math.min(100, Math.round(percent)));
  const [fade] = useState(() => new Animated.Value(1));
  const [pulse] = useState(() => new Animated.Value(1));
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  // Done: hold for a moment, fade out, then tell the owner of the screen.
  useEffect(() => {
    if (!done) {
      fade.setValue(1);
      return undefined;
    }
    let animation: Animated.CompositeAnimation | null = null;
    const timer = setTimeout(() => {
      if (reduceMotion) {
        onDoneRef.current?.();
        return;
      }
      animation = Animated.timing(fade, { toValue: 0, duration: FADE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true });
      animation.start(({ finished }) => {
        if (finished) onDoneRef.current?.();
      });
    }, DONE_HOLD_MS);
    return () => {
      clearTimeout(timer);
      animation?.stop();
    };
  }, [done, reduceMotion, fade]);

  // Gentle pulse of the big check (skipped when the system asks to reduce motion).
  useEffect(() => {
    if (!done || reduceMotion) {
      pulse.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1.08, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 450, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [done, reduceMotion, pulse]);

  const background = done ? loadingColors.done : loadingColors.navy;
  const big = Math.max(width, 320) * 1.1;
  const small = Math.max(width, 320) * 0.4;

  return (
    <Animated.View
      style={[styles.screen, { backgroundColor: background, opacity: fade, paddingTop: insets.top + spacing.xl, paddingBottom: insets.bottom + spacing.xl }]}
      testID="loading-screen"
    >
      <PlacMark size={big} color={background} style={{ left: -big * 0.6, top: height * 0.3 - big / 2 }} />
      <PlacMark size={small} color={background} style={{ right: -small * 0.25, top: insets.top - small * 0.25 }} />
      {done ? (
        <View style={styles.center}>
          <Animated.View style={[styles.ring, styles.ringDone, { transform: [{ scale: pulse }] }]} testID="loading-done-check">
            <Icon name="check" color={loadingColors.done} size={72} />
          </Animated.View>
          <View accessibilityLiveRegion="polite" style={styles.texts}>
            <Text style={styles.title} accessibilityRole="header">
              Tudo pronto!
            </Text>
            <Text style={styles.subtitle}>Seus dados estão atualizados</Text>
          </View>
        </View>
      ) : (
        <View style={styles.center}>
          <View
            style={styles.ring}
            accessibilityRole="progressbar"
            accessibilityLabel="Preparando o Force"
            accessibilityValue={{ min: 0, max: 100, now: shown }}
            testID="loading-progress"
          >
            <Svg width={RING} height={RING} style={StyleSheet.absoluteFill}>
              <Circle cx={RING / 2} cy={RING / 2} r={RADIUS} stroke="rgba(255,255,255,0.25)" strokeWidth={STROKE} fill="none" />
              <Circle
                cx={RING / 2}
                cy={RING / 2}
                r={RADIUS}
                stroke={loadingColors.onColor}
                strokeWidth={STROKE}
                strokeLinecap="round"
                fill="none"
                strokeDasharray={`${CIRCUMFERENCE}`}
                strokeDashoffset={CIRCUMFERENCE * (1 - shown / 100)}
                rotation={-90}
                origin={`${RING / 2}, ${RING / 2}`}
              />
            </Svg>
            <Text style={styles.percent} testID="loading-percent">{`${shown}%`}</Text>
          </View>
          <View style={styles.texts}>
            <Text style={styles.title} accessibilityRole="header">
              Preparando o Force
            </Text>
            <Text style={styles.subtitle}>Isso leva só alguns instantes</Text>
          </View>
          <View style={styles.box} testID="loading-steps">
            {steps.map((step) => (
              <View key={step.id} style={styles.row} accessible accessibilityLabel={`${step.label}: ${STATE_TEXT[step.state]}`} testID={`loading-step-${step.id}`}>
                <StepMark state={step.state} error={error} />
                <Text style={[styles.rowLabel, step.state === "pending" && styles.rowPending, step.state === "running" && styles.rowCurrent]} numberOfLines={1}>
                  {step.label}
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: spacing.xl, overflow: "hidden" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.lg },
  ring: { width: RING, height: RING, borderRadius: RING / 2, alignItems: "center", justifyContent: "center" },
  ringDone: { backgroundColor: loadingColors.onColor },
  percent: { fontSize: 36, fontWeight: "800", color: loadingColors.onColor },
  texts: { alignItems: "center", gap: spacing.xs },
  title: { fontSize: 26, fontWeight: "800", color: loadingColors.onColor, textAlign: "center" },
  // 18 px bold counts as large text: white on the green reaches 3:1 only at that size.
  subtitle: { fontSize: 18, fontWeight: "700", color: loadingColors.onColor, textAlign: "center" },
  box: { alignSelf: "stretch", backgroundColor: "rgba(255,255,255,0.1)", borderRadius: 16, paddingVertical: spacing.sm, paddingHorizontal: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 40 },
  rowLabel: { flexShrink: 1, fontSize: 16, fontWeight: "600", color: loadingColors.onColor },
  rowCurrent: { fontWeight: "800" },
  rowPending: { opacity: 0.55, fontWeight: "500" },
  markDone: { width: 22, height: 22, alignItems: "center", justifyContent: "center" },
  markPending: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: "rgba(255,255,255,0.4)" },
});
