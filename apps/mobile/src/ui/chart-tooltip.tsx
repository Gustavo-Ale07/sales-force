import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { colors, dataColors, fontSize, radius, spacing } from "../theme";
import { Icon } from "./icons";

/**
 * The one tooltip of every chart of the app (same look and same gesture as the site's charts, PAR-1): a white box with a light
 * shadow, short labels on the left and values aligned to the right. Touch a point or a bar: the box shows ABOVE it; touch the box:
 * it opens what makes up the number; touch anywhere else: it closes.
 */

export type TooltipTone = "good" | "bad" | "neutral";

export interface TooltipRow {
  readonly label: string;
  readonly value: string;
  readonly tone?: TooltipTone;
}

/** What a touched bar or point says, and what it opens. */
export interface ChartInsight {
  /** Name above the rows (the month, the representative, the area). */
  readonly title: string;
  readonly rows: readonly TooltipRow[];
  /** Opens what makes up the number; absent = nothing more to open, the box is not touchable. */
  readonly onDetail?: () => void;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}

export type TooltipPlacement = "above" | "below" | "right" | "left";

/** Distance kept between the touched point and the box: more than a fingertip, so the box never sits under the finger. */
export const TOOLTIP_GAP = 28;
export const TOOLTIP_MARGIN = 8;

/**
 * Where the box goes: above the point, centered on it; below when there is no room above; at the side when there is no room
 * above or below. Always inside `bounds` (margin kept), never over the point (its distance is at least `gap`).
 */
export function placeTooltip(anchor: Point, box: Size, bounds: Size, gap: number = TOOLTIP_GAP, margin: number = TOOLTIP_MARGIN): { left: number; top: number; placement: TooltipPlacement } {
  const clampX = (value: number): number => Math.max(margin, Math.min(value, bounds.width - box.width - margin));
  const clampY = (value: number): number => Math.max(margin, Math.min(value, bounds.height - box.height - margin));
  const above = anchor.y - gap - box.height;
  if (above >= margin) return { left: clampX(anchor.x - box.width / 2), top: above, placement: "above" };
  const below = anchor.y + gap;
  if (below + box.height <= bounds.height - margin) return { left: clampX(anchor.x - box.width / 2), top: below, placement: "below" };
  const right = anchor.x + gap;
  if (right + box.width <= bounds.width - margin) return { left: right, top: clampY(anchor.y - box.height / 2), placement: "right" };
  return { left: Math.max(margin, anchor.x - gap - box.width), top: clampY(anchor.y - box.height / 2), placement: "left" };
}

const TONE_COLOR: Record<TooltipTone, string> = { good: dataColors.good, bad: dataColors.bad, neutral: colors.text };

export const TOOLTIP_WIDTH = 220;
/** Estimate used until the box is measured: title line plus one line per row. */
export const estimateTooltipHeight = (rows: number): number => 40 + rows * 20;

/** The box itself. Absolutely positioned by the caller through `style`. */
export function TooltipBox({
  insight,
  style,
  onLayout,
  onDetail,
  testID = "chart-tooltip",
}: {
  insight: ChartInsight;
  style?: StyleProp<ViewStyle>;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Called when the box is touched; defaults to the insight's own. */
  onDetail?: () => void;
  testID?: string;
}) {
  const open = onDetail ?? insight.onDetail;
  const body = (
    <>
      <View style={styles.head}>
        <Text style={styles.title} numberOfLines={2}>{insight.title}</Text>
        {open !== undefined && <Icon name="chevronRight" color={colors.navy} size={16} />}
      </View>
      {insight.rows.map((row) => (
        <View key={row.label} style={styles.row}>
          <Text style={styles.label} numberOfLines={1}>{row.label}</Text>
          <Text style={[styles.value, { color: TONE_COLOR[row.tone ?? "neutral"] }]} numberOfLines={1} testID={`chart-tooltip-${row.label}`}>{row.value}</Text>
        </View>
      ))}
    </>
  );
  const summary = `${insight.title}: ${insight.rows.map((row) => `${row.label} ${row.value}`).join(", ")}`;
  if (open === undefined) {
    return (
      <View style={[styles.box, style]} onLayout={onLayout} testID={testID} accessible accessibilityRole="text" accessibilityLabel={summary}>
        {body}
      </View>
    );
  }
  return (
    <Pressable style={[styles.box, style]} onLayout={onLayout} onPress={open} testID={testID} accessibilityRole="button" accessibilityLabel={`Detalhar ${summary}`}>
      {body}
    </Pressable>
  );
}

/** A touch anywhere in the area closes every open tooltip, except the one whose chart was touched. */
const DismissContext = createContext<((listener: () => void) => () => void) | null>(null);

export function ChartDismissArea({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const listeners = useRef(new Set<() => void>());
  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  return (
    <DismissContext.Provider value={subscribe}>
      <View style={style} testID="chart-dismiss-area" onTouchStart={() => listeners.current.forEach((listener) => listener())}>
        {children}
      </View>
    </DismissContext.Provider>
  );
}

/**
 * `markInside` goes on the chart's own `onTouchStart` (it runs before the area's, the touch bubbles up), so a touch on the chart
 * does not close it; a touch anywhere else in the area calls `close`.
 */
export function useCloseOnOutsideTouch(active: boolean, close: () => void): { markInside: () => void } {
  const subscribe = useContext(DismissContext);
  const inside = useRef(false);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  }, [close]);
  useEffect(() => {
    if (!active || subscribe === null) return undefined;
    return subscribe(() => {
      if (inside.current) inside.current = false;
      else closeRef.current();
    });
  }, [active, subscribe]);
  const markInside = useCallback(() => {
    inside.current = true;
  }, []);
  return { markInside };
}

/**
 * A touchable bar (or any drawn mark) with its tooltip. The box lives in a transparent window over the whole screen, so no
 * card with clipped corners can cut it; the touched point (page coordinates) places it. `children` draws the mark and gets
 * `open` to highlight it.
 */
export function TipTarget({
  insight,
  label,
  children,
  style,
  testID,
  hitSlop = 12,
}: {
  insight: ChartInsight;
  /** What a screen reader says for the mark. */
  label: string;
  children: (open: boolean) => ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  hitSlop?: number;
}) {
  const [anchor, setAnchor] = useState<Point | null>(null);
  const [measured, setMeasured] = useState<Size | null>(null);
  const screen = useWindowDimensions();
  const open = anchor !== null;
  const close = useCallback(() => {
    setAnchor(null);
    setMeasured(null);
  }, []);
  const box = measured ?? { width: TOOLTIP_WIDTH, height: estimateTooltipHeight(insight.rows.length) };
  const placed = anchor === null ? null : placeTooltip(anchor, box, { width: screen.width, height: screen.height });
  return (
    <>
      <Pressable
        style={style}
        hitSlop={hitSlop}
        testID={testID}
        onPress={(event) => setAnchor({ x: event.nativeEvent.pageX ?? screen.width / 2, y: event.nativeEvent.pageY ?? screen.height / 2 })}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: open }}
      >
        {children(open)}
      </Pressable>
      {anchor !== null && placed !== null && (
        <Modal transparent visible animationType="none" statusBarTranslucent onRequestClose={close}>
          <Pressable style={styles.backdrop} onPress={close} accessibilityRole="button" accessibilityLabel="Fechar" testID="chart-tooltip-backdrop" />
          <TooltipBox
            insight={insight}
            style={{ position: "absolute", left: placed.left, top: placed.top, width: box.width }}
            onLayout={(event) => setMeasured({ width: TOOLTIP_WIDTH, height: event.nativeEvent.layout.height })}
            {...(insight.onDetail === undefined
              ? {}
              : {
                  onDetail: () => {
                    close();
                    insight.onDetail?.();
                  },
                })}
          />
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
  box: {
    width: TOOLTIP_WIDTH,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 2,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 4,
  },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingBottom: 2 },
  title: { flex: 1, fontSize: fontSize.body, fontWeight: "700", color: colors.text },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  label: { fontSize: fontSize.caption, color: colors.textMuted },
  value: { flexShrink: 1, textAlign: "right", fontSize: fontSize.caption + 1, fontWeight: "700", fontVariant: ["tabular-nums"] },
});
