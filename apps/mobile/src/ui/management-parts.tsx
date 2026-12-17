import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, BackHandler, Pressable, StyleSheet, Text, View } from "react-native";
import type { ManagementDetailCard, PortfolioCounts } from "@salesforce/contracts";
import { formatCount } from "../data/display-format";
import { colors, control, dataColors, fontSize, radius, spacing } from "../theme";
import { TipTarget, type ChartInsight } from "./chart-tooltip";
import { FIT_ONE_LINE } from "./fit-text";
import { goalsMonthLabel, moneyText, percentText } from "./goals-screen";
import { Icon } from "./icons";
import type { Remote } from "./use-remote";

/** "2026-11" -> "Novembro de 2026". */
export function monthOptionLabel(month: string): string {
  const label = goalsMonthLabel(month);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "2026-11" -> "novembro". */
export function monthName(month: string): string {
  return goalsMonthLabel(month).split(" de ")[0] ?? month;
}

export function previousMonth(month: string): string {
  const [year = 0, number = 1] = month.split("-").map(Number);
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, "0")}`;
}

export function monthsText(months: number): string {
  return months === 1 ? "1 mês" : `${months} meses`;
}

/** Width of a bar part, 0 to 100. Only for drawing: values are always shown from the server's own strings. */
export function barWidth(percent: string | null): number {
  const value = percent === null ? 0 : Number(percent);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

/** Money that may be negative (commission after returns). */
export function signedMoneyText(value: string): string {
  return value.startsWith("-") ? `-${moneyText(value.slice(1))}` : moneyText(value);
}

/** "+4", "-3", "0". */
export function deltaText(delta: number): string {
  return delta > 0 ? `+${formatCount(delta)}` : delta < 0 ? `-${formatCount(-delta)}` : "0";
}

/** Signed percent of a comparison ("+3,3%"). */
export function variationText(percent: string | null): string {
  if (percent === null) return "—";
  return `${percent.startsWith("-") || Number(percent) === 0 ? "" : "+"}${percentText(percent)}`;
}

/** A server decimal without trailing zeros, pt-BR comma: "7.1000" -> "7,1". */
export function plainDecimalText(value: string): string {
  return (value.includes(".") ? value.replace(/\.?0+$/, "") : value).replace(".", ",");
}

export const rateText = (value: string | null): string => (value === null ? "—" : `${plainDecimalText(value)}%`);

const SHORT_MONTHS = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

/** "2026-11" -> "Nov". */
export function monthShort(month: string): string {
  return SHORT_MONTHS[Number(month.slice(5, 7)) - 1] ?? month;
}

/**
 * Summarized value, same as the site: "R$ 1,27M", "R$ 533K", "R$ 4,5K", "R$ 870"; nothing is "—". Rounds on whole cents
 * (half up); places that show the full value keep `moneyText`.
 */
export function shortMoney(value: string): string {
  const cents = Math.round(Number(value) * 100);
  if (!(cents > 0)) return "—";
  const scaled = (centsPerStep: number, decimals: number): string => {
    const steps = Math.round(cents / centsPerStep);
    const unit = 10 ** decimals;
    const whole = formatCount(Math.floor(steps / unit));
    return decimals === 0 ? whole : `${whole},${String(steps % unit).padStart(decimals, "0")}`;
  };
  if (cents >= 100_000_000) return `R$ ${scaled(1_000_000, 2)}M`;
  if (cents >= 1_000_000) return `R$ ${scaled(100_000, 0)}K`;
  if (cents >= 100_000) return `R$ ${scaled(10_000, 1)}K`;
  return `R$ ${scaled(100, 0)}`;
}

/** Android Back goes up one drill-down level before the shell sees it (the latest listener is asked first). */
export function useBackStep(onBack: (() => void) | null): void {
  const step = useRef(onBack);
  useEffect(() => {
    step.current = onBack;
  }, [onBack]);
  const active = onBack !== null;
  useEffect(() => {
    if (!active) return undefined;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      step.current?.();
      return true;
    });
    return () => subscription.remove();
  }, [active]);
}

export function EmptyData() {
  return <Text style={parts.empty}>Sem dados ainda</Text>;
}

/** Loading, error (with retry) and content of one online read. */
export function RemoteView<T>({ remote, children }: { remote: Remote<T>; children: (data: T) => ReactNode }) {
  if (remote.loading) return <ActivityIndicator style={parts.spinner} color={colors.navy} accessibilityLabel="Carregando" />;
  if (remote.error !== null) {
    return (
      <View style={parts.notice} accessibilityRole="alert">
        <Text style={parts.noticeText}>{remote.error}</Text>
        <Pressable style={parts.retryTarget} onPress={remote.retry} accessibilityRole="button" accessibilityLabel="Tentar novamente">
          <Text style={parts.retry}>Tentar novamente</Text>
        </Pressable>
      </View>
    );
  }
  return remote.data === null ? null : <>{children(remote.data)}</>;
}

/** One block of the panel with its own read: a failed read says so, never a zero in its place (same as the site). */
export function BlockView<T>({ title, remote, children }: { title: string; remote: Remote<T>; children: (data: T) => ReactNode }) {
  if (remote.loading) return <ActivityIndicator style={parts.spinner} color={colors.navy} accessibilityLabel={`Carregando ${title}`} />;
  if (remote.data === null) {
    return (
      <View style={[parts.card, parts.noData]}>
        <Text style={parts.title} accessibilityRole="header">{title}</Text>
        <Text style={parts.label}>Sem dados agora</Text>
        <Pressable style={parts.retryTarget} onPress={remote.retry} accessibilityRole="button" accessibilityLabel={`Tentar de novo: ${title}`}>
          <Text style={parts.retry}>Tentar de novo</Text>
        </Pressable>
      </View>
    );
  }
  return <>{children(remote.data)}</>;
}

/** What a number card asks the detail screen for (the screen adds month, group and supervisor). */
export interface CardTarget {
  readonly card: ManagementDetailCard;
  /** Defaults to the card's label. */
  readonly title?: string;
  readonly seller?: number;
  /** A month other than the screen's ("2026-05"): the points of the evolution chart. */
  readonly month?: string;
  /** "Regiões" asks with the server's region rule. */
  readonly scope?: "region";
  readonly uf?: string;
  readonly city?: string;
  readonly neighborhood?: string;
  /** Filters of "Produtos" (cards abcA/B/C). */
  readonly period?: "month" | "quarter" | "semester" | "year";
  readonly productGroup?: number;
  readonly productSubgroup?: number;
  readonly customer?: number;
}

export const OpenCardContext = createContext<(target: CardTarget & { readonly title: string }) => void>(() => undefined);

export function Kpi({ label, value, detail, target }: { label: string; value: string; detail?: string; target?: CardTarget }) {
  const open = useContext(OpenCardContext);
  const body = (
    <>
      <Text style={parts.label}>{label}</Text>
      <Text style={parts.kpiValue} {...FIT_ONE_LINE}>{value}</Text>
      {detail !== undefined && <Text style={parts.label}>{detail}</Text>}
    </>
  );
  if (target === undefined) return <View style={[parts.card, parts.kpi]}>{body}</View>;
  return (
    <Pressable style={[parts.card, parts.kpi]} onPress={() => open({ title: label, ...target })} accessibilityRole="button" accessibilityLabel={`Detalhar ${label}`}>
      {body}
    </Pressable>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <View style={parts.kpis}>{children}</View>;
}

const SITUATIONS = [
  ["active", "Ativos", dataColors.good],
  ["atRisk", "Em risco", dataColors.warn],
  ["stopped", "Parados", dataColors.bad],
] as const;

/** Customers by situation: one segmented bar with its legend. */
export function PortfolioCard({ title, counts, onOpen }: { title: string; counts: PortfolioCounts; onOpen?: (card: "atRisk" | "stopped", label: string) => void }) {
  return (
    <View style={[parts.card, parts.portfolio]}>
      <View style={parts.line}>
        <Text style={parts.title} accessibilityRole="header">{title}</Text>
        <Text style={parts.label}>{formatCount(counts.total)}</Text>
      </View>
      <View style={parts.segments} accessible={onOpen === undefined} accessibilityRole="image" accessibilityLabel={`${title}: ${counts.active} ativos, ${counts.atRisk} em risco, ${counts.stopped} parados`}>
        {SITUATIONS.map(([key, label, color]) => {
          if (counts[key] <= 0) return null;
          const style = [parts.segment, { flexGrow: counts[key], backgroundColor: color }];
          const text = <Text style={[parts.segmentText, key === "atRisk" && parts.segmentTextDark]} numberOfLines={1}>{formatCount(counts[key])}</Text>;
          return onOpen === undefined || key === "active" ? (
            <View key={key} style={style}>{text}</View>
          ) : (
            <Pressable key={key} style={style} hitSlop={12} onPress={() => onOpen(key, label)} accessibilityRole="button" accessibilityLabel={`Detalhar ${label} da carteira`}>
              {text}
            </Pressable>
          );
        })}
      </View>
      <View style={parts.legend}>
        {SITUATIONS.map(([key, label, color]) => (
          <View key={key} style={parts.legendItem}>
            <View style={[parts.swatch, { backgroundColor: color }]} />
            <Text style={parts.label}>{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

export function Toggle<K extends string>({ options, value, onChange }: { options: readonly { key: K; label: string; count: number }[]; value: K; onChange: (key: K) => void }) {
  return (
    <View style={parts.toggle}>
      {options.map((option) => {
        const on = option.key === value;
        return (
          <Pressable
            key={option.key}
            style={[parts.toggleItem, on && parts.toggleOn]}
            onPress={() => onChange(option.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${option.label} ${option.count}`}
          >
            <Text style={[parts.toggleText, on && parts.toggleTextOn]} {...FIT_ONE_LINE}>{`${option.label} ${formatCount(option.count)}`}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ListCard({ title, aside, children }: { title?: string; aside?: string; children: ReactNode }) {
  return (
    <View style={[parts.card, parts.list]}>
      {title !== undefined && (
        <View style={parts.listHead}>
          <Text style={parts.title} accessibilityRole="header">{title}</Text>
          {aside !== undefined && <Text style={parts.column}>{aside}</Text>}
        </View>
      )}
      {children}
    </View>
  );
}

/** One line of a list: name, optional second line, value on the right, optional bar below; pressable when it drills down. */
export function Row({
  title,
  subtitle,
  value,
  detail,
  bar,
  insight,
  onPress,
  accessibilityLabel,
}: {
  title: string;
  subtitle?: string;
  value?: string;
  detail?: string;
  bar?: { readonly percent: number; readonly color: string; readonly testID?: string };
  /** Touching the bar shows this box (value, % of the goal, position) and highlights the bar. */
  insight?: ChartInsight;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const body = (
    <>
      <View style={parts.line}>
        <View style={parts.rowText}>
          <Text style={parts.rowTitle} numberOfLines={2} testID="management-row-title">{title}</Text>
          {subtitle !== undefined && subtitle !== "" && <Text style={parts.label} numberOfLines={2} testID="management-row-subtitle">{subtitle}</Text>}
        </View>
        {(value !== undefined || detail !== undefined) && (
          <View style={parts.rowEnd}>
            {value !== undefined && <Text style={parts.rowValue}>{value}</Text>}
            {detail !== undefined && <Text style={parts.label}>{detail}</Text>}
          </View>
        )}
      </View>
      {bar !== undefined && insight === undefined && (
        <View style={parts.track}>
          <View {...(bar.testID === undefined ? {} : { testID: bar.testID })} style={[parts.trackFill, { width: `${bar.percent}%`, backgroundColor: bar.color }]} />
        </View>
      )}
      {bar !== undefined && insight !== undefined && (
        <TipTarget insight={insight} label={`Barra de ${title}`} style={parts.barTouch}>
          {(open) => (
            <View style={[parts.track, open && parts.trackOn]}>
              <View {...(bar.testID === undefined ? {} : { testID: bar.testID })} style={[parts.trackFill, { width: `${bar.percent}%`, backgroundColor: bar.color }]} />
            </View>
          )}
        </TipTarget>
      )}
    </>
  );
  if (onPress === undefined) return <View style={parts.row}>{body}</View>;
  return (
    <Pressable style={parts.row} onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title}>
      {body}
    </Pressable>
  );
}

/** The first `limit` rows and "Ver todos". */
export function ShortList<T>({ items, limit = 5, label, render }: { items: readonly T[]; limit?: number; label: string; render: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {items.length === 0 && <Text style={parts.none}>Nenhum</Text>}
      {(all ? items : items.slice(0, limit)).map(render)}
      {!all && items.length > limit && (
        <Pressable style={parts.more} onPress={() => setAll(true)} accessibilityRole="button" accessibilityLabel={`Ver todos: ${label}`}>
          <Text style={parts.moreText}>Ver todos</Text>
          <Icon name="chevronDown" color={colors.navy} size={18} />
        </Pressable>
      )}
    </>
  );
}

export const parts = StyleSheet.create({
  stack: { gap: spacing.md },
  spinner: { marginTop: spacing.xl },
  empty: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700", marginTop: spacing.xl },
  notice: { backgroundColor: colors.errorBackground, borderRadius: radius.md, padding: spacing.lg, gap: spacing.sm },
  noticeText: { color: colors.text, fontSize: 14 },
  retryTarget: { minHeight: control.height, justifyContent: "center" },
  retry: { color: colors.red, fontWeight: "700", fontSize: 14 },
  noData: { padding: spacing.lg, gap: spacing.xs },
  card: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  label: { fontSize: 13, lineHeight: 18, color: colors.textMuted },
  kpis: { flexDirection: "row", gap: spacing.md },
  kpi: { flex: 1, minWidth: 0, paddingHorizontal: spacing.lg, paddingTop: 14, paddingBottom: spacing.lg, gap: spacing.xs },
  kpiValue: { fontSize: 18, lineHeight: 26, fontWeight: "700", color: colors.text },
  portfolio: { padding: spacing.lg, gap: spacing.md },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  title: { flex: 1, fontSize: fontSize.bodyLarge, fontWeight: "700", color: colors.text },
  segments: { flexDirection: "row", height: 24, borderRadius: radius.md, overflow: "hidden", gap: 2, backgroundColor: dataColors.track },
  segment: { flexBasis: 0, minWidth: 28, alignItems: "center", justifyContent: "center" },
  segmentText: { color: colors.onNavy, fontSize: fontSize.caption, fontWeight: "700" },
  segmentTextDark: { color: colors.text },
  legend: { flexDirection: "row", flexWrap: "wrap", columnGap: 14, rowGap: 6 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  toggle: { flexDirection: "row", gap: spacing.xs, padding: spacing.sm },
  toggleItem: { flex: 1, minWidth: 0, minHeight: control.height, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.xs },
  toggleOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  toggleText: { color: colors.navy, fontWeight: "700", fontSize: 13 },
  toggleTextOn: { color: colors.onNavy },
  list: { overflow: "hidden" },
  listHead: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48, paddingHorizontal: spacing.lg },
  column: { fontSize: fontSize.caption, fontWeight: "700", color: colors.textMuted },
  row: { minHeight: 52, justifyContent: "center", paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, gap: 6, borderTopWidth: 1, borderTopColor: colors.border },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: fontSize.body, fontWeight: "700", color: colors.text },
  rowEnd: { alignItems: "flex-end" },
  rowValue: { fontSize: fontSize.body, fontWeight: "700", color: colors.text, fontVariant: ["tabular-nums"] },
  track: { height: 6, borderRadius: radius.pill, overflow: "hidden", backgroundColor: dataColors.track },
  trackFill: { height: "100%", borderRadius: radius.pill },
  /** The touched bar: taller, with a navy ring. */
  trackOn: { height: 10, borderWidth: 1.5, borderColor: colors.navy },
  barTouch: { justifyContent: "center" },
  none: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, color: colors.textMuted, fontSize: fontSize.body, borderTopWidth: 1, borderTopColor: colors.border },
  more: { minHeight: control.height, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border },
  moreText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
});
