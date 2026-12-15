import { useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, G, Line, Polygon, Polyline, Text as SvgText } from "react-native-svg";
import type { ManagementSellerDetail } from "@salesforce/contracts";
import { goalComparison } from "@salesforce/domain";
import { colors, control, dataColors, fontSize, radius, spacing } from "../theme";
import { TOOLTIP_WIDTH, TooltipBox, estimateTooltipHeight, placeTooltip, useCloseOnOutsideTouch, type ChartInsight, type TooltipRow } from "./chart-tooltip";
import { moneyText } from "./goals-screen";
import { monthOptionLabel, parts, variationText } from "./management-parts";

export type Evolution = ManagementSellerDetail["evolution"];
type Month = Evolution["months"][number];
type Series = "current" | "previous" | "goal";

const HEIGHT = 210;
const LEFT = 44;
const RIGHT = 18;
const TOP = 16;
const BOTTOM = 26;
const DEFAULT_WIDTH = 320;
const SERIES_COLOR: Record<Series, string> = { current: dataColors.navy, previous: dataColors.navyLight, goal: colors.red };
const SHORT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

/** Step of the money axis (same steps as the site): four intervals, at least R$ 1.000 each. */
export function axisStep(max: number): number {
  const raw = Math.max(max / 4, 1000);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5].find((step) => step * magnitude >= raw) ?? 10) * magnitude;
}

/** 1234 -> "1.234": axis labels in thousands of reais. */
export function groupedInteger(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** The month the chart's touch lands on, from the x inside the chart (the whole column of a month belongs to it). */
export function monthIndexAt(x: number, width: number): number {
  const step = (width - LEFT - RIGHT) / 11;
  return Math.max(0, Math.min(11, Math.round((x - LEFT) / step)));
}

/** What the box of one month says: only the visible series; the difference needs both the year and the goal visible. */
export function evolutionInsight(evolution: Evolution, index: number, visible: Record<Series, boolean>, compared: boolean, onOpen?: (month: number) => void): ChartInsight | null {
  const entry = evolution.months[index];
  if (entry === undefined) return null;
  const rows: TooltipRow[] = [];
  if (visible.current && entry.current !== null) rows.push({ label: String(evolution.year), value: moneyText(entry.current) });
  if (compared && visible.previous && entry.previous !== null) rows.push({ label: String(evolution.previousYear), value: moneyText(entry.previous) });
  if (visible.goal && entry.goal !== null) rows.push({ label: "Objetivo", value: moneyText(entry.goal) });
  if (visible.current && visible.goal && entry.current !== null) {
    const difference = goalComparison(entry.current, entry.goal);
    if (difference !== null) rows.push({ label: "Diferença", value: variationText(difference.percent), tone: difference.direction === "above" ? "good" : difference.direction === "below" ? "bad" : "neutral" });
  }
  if (rows.length === 0) return null;
  const title = monthOptionLabel(`${evolution.year}-${String(entry.month).padStart(2, "0")}`);
  return { title, rows, ...(onOpen === undefined || entry.current === null ? {} : { onDetail: () => onOpen(entry.month) }) };
}

/** Consecutive months with a value; a missing month breaks the line. */
function runs(months: readonly Month[], series: Series, x: (index: number) => number, y: (value: string) => number): { x: number; y: number }[][] {
  const result: { x: number; y: number }[][] = [];
  let run: { x: number; y: number }[] = [];
  months.forEach((entry, index) => {
    const value = entry[series];
    if (value === null) {
      if (run.length > 0) result.push(run);
      run = [];
    } else run.push({ x: x(index), y: y(value) });
  });
  if (run.length > 0) result.push(run);
  return result;
}

const points = (run: readonly { x: number; y: number }[]): string => run.map((p) => `${p.x},${p.y}`).join(" ");

/**
 * Sales per month of one representative (same data and look as the site's "Evolução"): the selected year with its area, the
 * previous year, the goal. Touch a month (the whole column) or drag sideways: guide line, highlighted points and the box.
 */
export function EvolutionChart({ evolution, name, onOpenMonth }: { evolution: Evolution; name: string; onOpenMonth?: (month: number) => void }) {
  const { months, year, previousYear } = evolution;
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [visible, setVisible] = useState<Record<Series, boolean>>({ current: true, previous: true, goal: true });
  const [selected, setSelected] = useState<{ index: number; touchY: number | null } | null>(null);
  const [boxHeight, setBoxHeight] = useState<number | null>(null);
  const { markInside } = useCloseOnOutsideTouch(selected !== null, () => setSelected(null));
  const touchRef = useRef({ column: 0, startX: 0, dragged: false });

  const compared = months.some((entry) => entry.previous !== null);
  const max = Math.max(0, ...months.flatMap((m) => [m.current, m.previous, m.goal].map((value) => Number(value ?? 0))));
  const step = axisStep(max);
  const top = step * 4;
  const plotBottom = HEIGHT - BOTTOM;
  const stepX = (width - LEFT - RIGHT) / 11;
  const x = (index: number): number => LEFT + index * stepX;
  const y = (value: string): number => plotBottom - (Math.min(top, Math.max(0, Number(value))) / top) * (plotBottom - TOP);
  const label = `Vendas por mês de ${name} em ${year}, comparadas ${compared ? `com ${previousYear} e ` : ""}com o objetivo, em reais`;

  const insight = selected === null ? null : evolutionInsight(evolution, selected.index, visible, compared, onOpenMonth);
  const chosen = selected === null ? null : months[selected.index];
  const select = (index: number, touchY: number | null) => setSelected({ index, touchY });

  // The box sits above the highest of the point and the finger.
  let placed: ReturnType<typeof placeTooltip> | null = null;
  if (selected !== null && chosen !== undefined && chosen !== null && insight !== null) {
    const ys = (["current", "previous", "goal"] as const).filter((series) => visible[series] && chosen[series] !== null).map((series) => y(chosen[series]!));
    const pointY = ys.length === 0 ? plotBottom : Math.min(...ys);
    const anchorY = selected.touchY === null ? pointY : Math.min(pointY, selected.touchY);
    placed = placeTooltip({ x: x(selected.index), y: anchorY }, { width: TOOLTIP_WIDTH, height: boxHeight ?? estimateTooltipHeight(insight.rows.length) }, { width, height: HEIGHT });
  }

  const legend: readonly (readonly [Series, string])[] = [
    ["current", String(year)],
    ...(compared ? ([["previous", String(previousYear)]] as const) : []),
    ["goal", "Objetivo"],
  ];

  return (
    <View style={[parts.card, styles.card]}>
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">Evolução</Text>
        <Text style={styles.unit}>R$ mil</Text>
      </View>
      <View style={styles.legend}>
        {legend.map(([series, text]) => (
          <Pressable
            key={series}
            style={[styles.legendItem, visible[series] && styles.legendOn]}
            onPress={() => setVisible((current) => ({ ...current, [series]: !current[series] }))}
            accessibilityRole="button"
            accessibilityLabel={`Série ${text}`}
            accessibilityState={{ selected: visible[series] }}
            testID={`evolution-legend-${series}`}
          >
            <View style={[styles.swatch, { backgroundColor: SERIES_COLOR[series] }, !visible[series] && styles.swatchOff]} />
            <Text style={[styles.legendText, !visible[series] && styles.legendTextOff]}>{text}</Text>
          </Pressable>
        ))}
      </View>
      <View
        style={styles.chart}
        onLayout={(event: LayoutChangeEvent) => setWidth(Math.max(240, event.nativeEvent.layout.width))}
        onTouchStart={markInside}
        onTouchMove={(event: GestureResponderEvent) => {
          const { locationX, locationY } = event.nativeEvent;
          if (typeof locationX !== "number") return;
          const index = monthIndexAt(x(touchRef.current.column) - stepX / 2 + locationX, width);
          if (selected === null || index !== selected.index) {
            touchRef.current.dragged = true;
            select(index, typeof locationY === "number" ? locationY : null);
          }
        }}
        testID="evolution-touch"
        accessibilityLabel={label}
      >
        <Svg width={width} height={HEIGHT} pointerEvents="none">
          {[0, 1, 2, 3, 4].map((tick) => {
            const at = plotBottom - (tick / 4) * (plotBottom - TOP);
            return (
              <G key={tick}>
                <Line x1={LEFT} x2={width - RIGHT + 6} y1={at} y2={at} stroke={tick === 0 ? colors.border : dataColors.track} strokeWidth={1} />
                <SvgText x={LEFT - 6} y={at + 4} fontSize={10} fill={colors.textMuted} textAnchor="end">
                  {groupedInteger((step * tick) / 1000)}
                </SvgText>
              </G>
            );
          })}
          {months.map((entry, index) => (
            <SvgText key={entry.month} x={x(index)} y={HEIGHT - 8} fontSize={10} fill={selected?.index === index ? colors.text : colors.textMuted} fontWeight={selected?.index === index ? "700" : "400"} textAnchor="middle">
              {SHORT[entry.month - 1] ?? entry.month}
            </SvgText>
          ))}
          {selected !== null && <Line x1={x(selected.index)} x2={x(selected.index)} y1={TOP} y2={plotBottom} stroke={colors.textMuted} strokeWidth={1} />}
          {visible.goal &&
            runs(months, "goal", x, y).map((run) => (run.length === 1 ? <Line key={run[0]!.x} x1={run[0]!.x - 6} x2={run[0]!.x + 6} y1={run[0]!.y} y2={run[0]!.y} stroke={SERIES_COLOR.goal} strokeWidth={1.5} /> : <Polyline key={run[0]!.x} points={points(run)} fill="none" stroke={SERIES_COLOR.goal} strokeWidth={1.5} strokeDasharray="2 4" />))}
          {compared &&
            visible.previous &&
            runs(months, "previous", x, y).map((run) => (run.length === 1 ? <Line key={run[0]!.x} x1={run[0]!.x - 6} x2={run[0]!.x + 6} y1={run[0]!.y} y2={run[0]!.y} stroke={SERIES_COLOR.previous} strokeWidth={1.5} /> : <Polyline key={run[0]!.x} points={points(run)} fill="none" stroke={SERIES_COLOR.previous} strokeWidth={1.5} strokeDasharray="4 4" strokeLinejoin="round" strokeLinecap="round" />))}
          {visible.current &&
            runs(months, "current", x, y).map((run) =>
              run.length === 1 ? (
                <Line key={run[0]!.x} x1={run[0]!.x - 6} x2={run[0]!.x + 6} y1={run[0]!.y} y2={run[0]!.y} stroke={SERIES_COLOR.current} strokeWidth={2} />
              ) : (
                <G key={run[0]!.x}>
                  <Polygon points={`${points(run)} ${run[run.length - 1]!.x},${plotBottom} ${run[0]!.x},${plotBottom}`} fill={SERIES_COLOR.current} fillOpacity={0.07} />
                  <Polyline points={points(run)} fill="none" stroke={SERIES_COLOR.current} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                </G>
              ),
            )}
          {chosen !== undefined &&
            chosen !== null &&
            selected !== null &&
            (["goal", "previous", "current"] as const).map((series) =>
              visible[series] && chosen[series] !== null && (series !== "previous" || compared) ? (
                <Circle key={series} cx={x(selected.index)} cy={y(chosen[series]!)} r={6} fill={SERIES_COLOR[series]} stroke={colors.surface} strokeWidth={2} />
              ) : null,
            )}
        </Svg>
        {months.map((entry, index) => {
          const own = evolutionInsight(evolution, index, visible, compared);
          const summary = own === null ? "sem dados" : own.rows.map((row) => `${row.label} ${row.value}`).join(", ");
          return (
            <Pressable
              key={entry.month}
              style={[styles.column, { left: x(index) - stepX / 2, width: stepX }]}
              onTouchStart={(event: GestureResponderEvent) => {
                touchRef.current.column = index;
                touchRef.current.startX = event.nativeEvent.locationX ?? 0;
                touchRef.current.dragged = false;
              }}
              onPress={(event) => {
                if (touchRef.current.dragged) return;
                const locationY = event.nativeEvent.locationY;
                select(index, typeof locationY === "number" ? locationY : null);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${monthOptionLabel(`${year}-${String(entry.month).padStart(2, "0")}`)}: ${summary}`}
              accessibilityState={{ selected: selected?.index === index }}
              testID={`evolution-column-${entry.month}`}
            />
          );
        })}
        {insight !== null && placed !== null && (
          <TooltipBox
            insight={insight}
            style={{ position: "absolute", left: placed.left, top: placed.top }}
            onLayout={(event) => setBoxHeight(event.nativeEvent.layout.height)}
            {...(insight.onDetail === undefined
              ? {}
              : {
                  onDetail: () => {
                    setSelected(null);
                    insight.onDetail?.();
                  },
                })}
          />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.sm },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: fontSize.bodyLarge, fontWeight: "700", color: colors.text },
  unit: { fontSize: fontSize.caption, color: colors.textMuted },
  legend: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  legendItem: { minHeight: control.height, minWidth: control.height, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  legendOn: { backgroundColor: dataColors.track },
  swatch: { width: 14, height: 4, borderRadius: 2 },
  swatchOff: { opacity: 0.3 },
  legendText: { fontSize: fontSize.body, fontWeight: "700", color: colors.text },
  legendTextOff: { color: colors.textMuted, fontWeight: "400" },
  chart: { height: HEIGHT },
  column: { position: "absolute", top: 0, height: HEIGHT },
});
