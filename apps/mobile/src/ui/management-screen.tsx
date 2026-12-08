import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ManagementFigures, ManagementMonth, ManagementSellerRow } from "@salesforce/contracts";
import { describeDataError } from "../data/errors";
import type { ManagementPort } from "../data/management";
import { colors, control, dataColors, fontSize, radius, spacing } from "../theme";
import { FIT_ONE_LINE } from "./fit-text";
import { goalsMonthLabel, moneyText, percentText } from "./goals-screen";
import { Icon } from "./icons";
import { SearchSelectField } from "./search-field";

export interface ManagementScreenProps {
  readonly management: ManagementPort;
  readonly onUnauthenticated: () => void;
}

/** "2026-11" -> "Novembro de 2026". */
export function monthOptionLabel(month: string): string {
  const label = goalsMonthLabel(month);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "2026-11" -> "novembro". */
export function monthName(month: string): string {
  return goalsMonthLabel(month).split(" de ")[0] ?? month;
}

/** "2026-11-30" -> "30/11" (string slicing: a calendar date never goes through a time zone). */
export function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

/** Width of a bar part, 0 to 100. Only for drawing: values are always shown from the server's own strings. */
export function barWidth(percent: string | null): number {
  const value = percent === null ? 0 : Number(percent);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

export function attainedColor(percent: string | null): string {
  const value = Number(percent ?? "0");
  if (value >= 100) return dataColors.good;
  return value >= 80 ? dataColors.warn : dataColors.bad;
}

const LEGEND = [
  ["Faturado", dataColors.navy],
  ["Na empresa", dataColors.navyLight],
  ["Falta", dataColors.track],
] as const;

function MonthCard({ month, total }: { month: string; total: ManagementFigures }) {
  const invoiced = barWidth(total.invoicedPercent);
  const open = Math.min(barWidth(total.openPercent), 100 - invoiced);
  const barLabel =
    total.invoicedPercent === null
      ? undefined
      : `Do objetivo: ${percentText(total.invoicedPercent)} faturado, ${percentText(total.openPercent)} em pedidos na empresa, falta ${percentText(total.missingPercent)}`;
  return (
    <View style={[styles.card, styles.monthCard]}>
      <View style={styles.monthHead}>
        <View style={styles.monthValues}>
          <Text style={styles.label}>{`Faturado em ${monthName(month)}`}</Text>
          <Text style={styles.monthValue} {...FIT_ONE_LINE}>{moneyText(total.invoiced)}</Text>
          <Text style={styles.muted}>{`Objetivo ${moneyText(total.goal)}`}</Text>
        </View>
        <Text style={styles.percent}>{percentText(total.invoicedPercent)}</Text>
      </View>
      <View style={styles.splitBar} accessible={barLabel !== undefined} accessibilityRole="image" accessibilityLabel={barLabel}>
        {invoiced > 0 && <View style={[styles.splitPart, { width: `${invoiced}%`, backgroundColor: dataColors.navy }]} />}
        {open > 0 && <View style={[styles.splitPart, { width: `${open}%`, backgroundColor: dataColors.navyLight }]} />}
        <View style={styles.splitRest} />
      </View>
      <View style={styles.legend}>
        {LEGEND.map(([text, color]) => (
          <View key={text} style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: color }]} />
            <Text style={styles.label}>{text}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={[styles.card, styles.kpi]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.kpiValue} {...FIT_ONE_LINE}>{value}</Text>
      <Text style={styles.muted}>{detail}</Text>
    </View>
  );
}

function SellerRow({ row }: { row: ManagementSellerRow }) {
  const percent = row.figures.attainedPercent;
  const reached = percent !== null && Number(percent) >= 100;
  return (
    <View style={styles.rep} testID={`management-seller-${row.sellerCode}`}>
      <View style={styles.repLine}>
        <Text style={styles.repName} numberOfLines={1}>{row.name}</Text>
        <Text style={styles.repValue}>{percentText(percent)}</Text>
      </View>
      {(row.region !== null || reached) && (
        <View style={styles.repLine}>
          <Text style={styles.repRegion} numberOfLines={1}>{row.region ?? ""}</Text>
          {reached && (
            <View accessible accessibilityRole="image" accessibilityLabel="Objetivo batido">
              <Icon name="reached" color={dataColors.good} size={14} />
            </View>
          )}
        </View>
      )}
      <View style={styles.track}>
        <View testID={`management-bar-${row.sellerCode}`} style={[styles.trackFill, { width: `${barWidth(percent)}%`, backgroundColor: attainedColor(percent) }]} />
      </View>
    </View>
  );
}

type State =
  | { readonly phase: "loading" }
  | { readonly phase: "ready" }
  | { readonly phase: "error"; readonly message: string };

/**
 * "Gestão" (manager only): goal and sales of one month. Online only; what was read lives in this component's state and is gone
 * when the tab is left. The shell mounts it only while the tab is on screen and only for an account with the panel.
 */
export function ManagementScreen({ management, onUnauthenticated }: ManagementScreenProps) {
  const [month, setMonth] = useState<string | undefined>(undefined);
  const [data, setData] = useState<ManagementMonth | null>(null);
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  // The shell passes a new function on every render; it must not restart the read.
  const expired = useRef(onUnauthenticated);
  useEffect(() => {
    expired.current = onUnauthenticated;
  }, [onUnauthenticated]);

  useEffect(() => {
    let current = true;
    management.month(month).then(
      (found) => {
        if (!current) return;
        setData(found);
        setState({ phase: "ready" });
      },
      (error: unknown) => {
        if (!current) return;
        const info = describeDataError(error);
        if (info.kind === "unauthenticated") expired.current();
        else setState({ phase: "error", message: info.message });
      },
    );
    return () => {
      current = false;
    };
  }, [management, month, attempt]);

  const choose = useCallback(
    (next: string) => {
      if (next === (month ?? data?.month)) return;
      setState({ phase: "loading" });
      setMonth(next);
    },
    [month, data],
  );
  const retry = () => {
    setState({ phase: "loading" });
    setAttempt((n) => n + 1);
  };

  const selected = month ?? data?.month;
  const months = data === null ? [] : data.availableMonths.includes(data.month) ? data.availableMonths : [data.month, ...data.availableMonths];

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.title} accessibilityRole="header">Gestão</Text>
      {selected !== undefined && (
        <SearchSelectField
          emptyLabel="Mês"
          searchLabel="Pesquisar mês"
          optionPrefix="Mês"
          options={months.map((key, index) => ({ code: index, label: monthOptionLabel(key) }))}
          selectedCode={months.includes(selected) ? months.indexOf(selected) : null}
          plainUpTo={months.length}
          onSelect={(index) => {
            const next = months[index];
            if (next !== undefined) choose(next);
          }}
        />
      )}
      {state.phase === "loading" && <ActivityIndicator style={styles.spinner} color={colors.navy} />}
      {state.phase === "error" && (
        <View style={styles.notice} accessibilityRole="alert">
          <Text style={styles.noticeText}>{state.message}</Text>
          <Pressable style={styles.retryTarget} onPress={retry} accessibilityRole="button" accessibilityLabel="Tentar novamente">
            <Text style={styles.retry}>Tentar novamente</Text>
          </Pressable>
        </View>
      )}
      {state.phase === "ready" && data !== null && (data.syncedAt === null ? (
        <Text style={styles.empty}>Sem dados ainda</Text>
      ) : (
        <>
          <MonthCard month={data.month} total={data.total} />
          <View style={styles.kpis}>
            <Kpi label="Pedidos na empresa" value={moneyText(data.total.openOrders)} detail={`em ${dayMonth(data.referenceDate)}`} />
            <Kpi
              label={`Vendas de ${monthName(data.month)}`}
              value={moneyText(data.total.monthSales)}
              detail={data.total.attainedPercent === null ? "—" : `${percentText(data.total.attainedPercent)} do objetivo`}
            />
          </View>
          <View style={[styles.card, styles.list]}>
            <View style={styles.listHead}>
              <Text style={styles.listTitle} accessibilityRole="header">Representantes</Text>
              <Text style={styles.listColumn}>Atingido</Text>
            </View>
            {data.sellers.map((row) => (
              <SellerRow key={row.sellerCode} row={row} />
            ))}
          </View>
        </>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  spinner: { marginTop: spacing.xl },
  empty: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700", marginTop: spacing.xl },
  notice: { backgroundColor: colors.errorBackground, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm },
  noticeText: { color: colors.text, fontSize: 14 },
  retryTarget: { minHeight: control.height, justifyContent: "center" },
  retry: { color: colors.red, fontWeight: "700", fontSize: 14 },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  label: { fontSize: 13, lineHeight: 18, color: colors.textMuted },
  muted: { fontSize: 13, lineHeight: 18, color: colors.textMuted },
  monthCard: { padding: spacing.lg, gap: 14 },
  monthHead: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md },
  monthValues: { flex: 1, minWidth: 0, gap: 2 },
  monthValue: { fontSize: 20, lineHeight: 28, fontWeight: "700", color: colors.text },
  percent: { fontSize: 36, lineHeight: 44, fontWeight: "700", color: colors.text },
  splitBar: { flexDirection: "row", height: 12, borderRadius: radius.pill, overflow: "hidden", gap: 2 },
  splitPart: { height: "100%" },
  splitRest: { flex: 1, backgroundColor: dataColors.track },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  kpis: { flexDirection: "row", gap: spacing.md },
  kpi: { flex: 1, minWidth: 0, paddingHorizontal: spacing.lg, paddingTop: 14, paddingBottom: spacing.lg, gap: spacing.xs },
  kpiValue: { fontSize: 18, lineHeight: 26, fontWeight: "700", color: colors.text },
  list: { overflow: "hidden" },
  listHead: { flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: spacing.lg },
  listTitle: { flex: 1, fontSize: fontSize.bodyLarge, fontWeight: "700", color: colors.text },
  listColumn: { fontSize: fontSize.caption, fontWeight: "700", color: colors.textMuted },
  rep: { paddingHorizontal: spacing.lg, paddingTop: 9, paddingBottom: spacing.md, gap: 2, borderTopWidth: 1, borderTopColor: colors.border },
  repLine: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  repName: { flex: 1, minWidth: 0, fontSize: fontSize.body, fontWeight: "700", color: colors.text },
  repValue: { fontSize: fontSize.body, fontWeight: "700", color: colors.text, fontVariant: ["tabular-nums"] },
  repRegion: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.textMuted },
  track: { height: 6, marginTop: 6, borderRadius: radius.pill, overflow: "hidden", backgroundColor: dataColors.track },
  trackFill: { height: "100%", borderRadius: radius.pill },
});
