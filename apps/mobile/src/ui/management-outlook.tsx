import { useCallback, useState } from "react";
import { StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { G, Line, Polyline, Text as SvgText } from "react-native-svg";
import type { ManagementOutlook } from "@salesforce/contracts";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { colors, dataColors, fontSize, radius, spacing } from "../theme";
import { TipTarget, type TooltipRow } from "./chart-tooltip";
import { axisStep, groupedInteger } from "./evolution-chart";
import { FIT_ONE_LINE } from "./fit-text";
import { moneyText, percentText } from "./goals-screen";
import { BlockView, ListCard, Row, monthName, monthShort, parts, previousMonth, shortMoney } from "./management-parts";
import { useRemote } from "./use-remote";

type Forecast = NonNullable<ManagementOutlook["forecast"]>;

const HEIGHT = 180;
const LEFT = 40;
const RIGHT = 10;
const TOP = 10;
const BOTTOM = 22;
const DEFAULT_WIDTH = 320;

/** Accumulated invoicing by worked day: this month solid, the previous one dashed. Geometry only. */
export function ForecastChart({ curve, month }: { curve: Forecast["curve"]; month: string }) {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const step = axisStep(Math.max(0, ...curve.flatMap((point) => [Number(point.current ?? 0), Number(point.previous ?? 0)])));
  const plotBottom = HEIGHT - BOTTOM;
  const stepX = (width - LEFT - RIGHT) / Math.max(1, curve.length - 1);
  const x = (index: number): number => LEFT + index * stepX;
  const y = (value: string): number => plotBottom - (Math.min(step * 4, Math.max(0, Number(value))) / (step * 4)) * (plotBottom - TOP);
  const points = (series: "current" | "previous"): string =>
    curve.flatMap((point, index) => (point[series] === null ? [] : [`${x(index)},${y(point[series])}`])).join(" ");
  const names = { current: monthName(month), previous: monthName(previousMonth(month)) };
  const rowsOf = (point: Forecast["curve"][number]): TooltipRow[] => [
    ...(point.current === null ? [] : [{ label: names.current, value: moneyText(point.current) }]),
    ...(point.previous === null ? [] : [{ label: names.previous, value: moneyText(point.previous) }]),
  ];
  return (
    <>
      <View style={parts.legend}>
        <View style={parts.legendItem}>
          <View style={[parts.swatch, { backgroundColor: dataColors.navy }]} />
          <Text style={parts.label}>{names.current}</Text>
        </View>
        <View style={parts.legendItem}>
          <View style={[parts.swatch, { backgroundColor: dataColors.navyLight }]} />
          <Text style={parts.label}>{names.previous}</Text>
        </View>
        <Text style={styles.unit}>R$ K por dia trabalhado</Text>
      </View>
      <View style={styles.chart} onLayout={(event: LayoutChangeEvent) => setWidth(Math.max(240, event.nativeEvent.layout.width))}>
        <Svg width={width} height={HEIGHT} pointerEvents="none">
          {[0, 1, 2, 3, 4].map((tick) => {
            const at = plotBottom - (tick / 4) * (plotBottom - TOP);
            return (
              <G key={tick}>
                <Line x1={LEFT} x2={width - RIGHT} y1={at} y2={at} stroke={tick === 0 ? colors.border : dataColors.track} strokeWidth={1} />
                <SvgText x={LEFT - 6} y={at + 4} fontSize={10} fill={colors.textMuted} textAnchor="end">
                  {groupedInteger((step * tick) / 1000)}
                </SvgText>
              </G>
            );
          })}
          {curve.map((point, index) => (
            <SvgText key={point.workDay} x={x(index)} y={HEIGHT - 6} fontSize={9} fill={colors.textMuted} textAnchor="middle">
              {point.workDay}
            </SvgText>
          ))}
          <Polyline points={points("previous")} fill="none" stroke={dataColors.navyLight} strokeWidth={1.5} strokeDasharray="4 4" strokeLinejoin="round" />
          <Polyline points={points("current")} fill="none" stroke={dataColors.navy} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        </Svg>
        {curve.map((point, index) => {
          const rows = rowsOf(point);
          const title = `${point.workDay}º dia trabalhado`;
          return (
            <TipTarget
              key={point.workDay}
              insight={{ title, rows }}
              label={`${title}: ${rows.map((row) => `${row.label} ${row.value}`).join("; ")}`}
              style={[styles.column, { left: x(index) - stepX / 2, width: stepX }]}
              hitSlop={0}
            >
              {(open) => <View style={[styles.columnFill, open && styles.columnOn]} />}
            </TipTarget>
          );
        })}
      </View>
    </>
  );
}

function ForecastCard({ forecast, month }: { forecast: Forecast; month: string }) {
  return (
    <View style={[parts.card, styles.card]} testID="management-forecast">
      <View style={styles.head}>
        <View style={styles.values}>
          <Text style={parts.label} accessibilityRole="header">Deve fechar em</Text>
          <Text style={styles.expected} {...FIT_ONE_LINE}>{shortMoney(forecast.expected)}</Text>
          {forecast.low === null || forecast.high === null ? null : (
            <Text style={parts.label}>{`entre ${shortMoney(forecast.low)} e ${shortMoney(forecast.high)}`}</Text>
          )}
        </View>
        {forecast.goalPercent === null ? null : (
          <View style={styles.goal}>
            <Text style={styles.percent}>{percentText(forecast.goalPercent)}</Text>
            <Text style={parts.label}>do objetivo</Text>
          </View>
        )}
      </View>
      <ForecastChart curve={forecast.curve} month={month} />
    </View>
  );
}

/** "4,5 dias", "1 dia". */
function daysText(value: number): string {
  return `${String(Math.round(value * 10) / 10).replace(".", ",")} ${value === 1 ? "dia" : "dias"}`;
}

function LeadTimesCard({ leadTimes }: { leadTimes: ManagementOutlook["leadTimes"] }) {
  const max = Math.max(0, ...leadTimes.map((entry) => entry.medianDays));
  return (
    <ListCard title="Do pedido à nota" aside="mediana">
      {leadTimes.length === 0 ? (
        <Text style={parts.none}>Nenhuma nota</Text>
      ) : (
        leadTimes.map((entry) => (
          <Row
            key={entry.month}
            title={`${monthShort(entry.month)}/${entry.month.slice(2, 4)}`}
            value={daysText(entry.medianDays)}
            bar={{ percent: max > 0 ? (entry.medianDays / max) * 100 : 0, color: dataColors.navy }}
          />
        ))
      )}
    </ListCard>
  );
}

/** "Deve fechar em" (month in progress only) and days from order to invoice. */
export function ManagementOutlookCards({
  management,
  filter,
  month,
  onUnauthenticated,
}: {
  management: ManagementPort;
  filter: ManagementFilter;
  month: string;
  onUnauthenticated: () => void;
}) {
  const load = useCallback(() => management.outlook(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);
  return (
    <BlockView title="Previsão e prazo" remote={remote}>
      {(data) => (
        <View style={parts.stack}>
          {data.forecast === null ? null : <ForecastCard forecast={data.forecast} month={month} />}
          <LeadTimesCard leadTimes={data.leadTimes} />
        </View>
      )}
    </BlockView>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.md },
  head: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md },
  values: { flex: 1, minWidth: 0, gap: 2 },
  expected: { fontSize: 24, lineHeight: 32, fontWeight: "700", color: colors.text },
  goal: { alignItems: "flex-end" },
  percent: { fontSize: 28, lineHeight: 36, fontWeight: "700", color: colors.text },
  unit: { flexGrow: 1, textAlign: "right", fontSize: fontSize.caption, color: colors.textMuted },
  chart: { height: HEIGHT },
  column: { position: "absolute", top: 0, height: HEIGHT },
  columnFill: { height: HEIGHT, borderRadius: radius.md },
  columnOn: { backgroundColor: colors.navy, opacity: 0.1 },
});
