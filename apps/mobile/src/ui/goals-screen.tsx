import { useEffect, useState } from "react";
import { useOrdersPing } from "../offline/orders-ping";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { formatCount } from "../data/display-format";
import { formatBrl } from "../lib/money";
import { erpReadAtOf, type GoalsPort, type GoalsSnapshot } from "../offline/goals-service";
import { colors, fontSize, radius, spacing } from "../theme";
import { BackLink } from "./back-link";
import { formatTaskDateTime } from "./task-dates";
import { FIT_ONE_LINE } from "./fit-text";

export interface GoalsScreenProps {
  readonly goals: GoalsPort;
  readonly onBack: () => void;
}

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

/** "2026-12" -> "dezembro". */
export const goalsMonthName = (month: string): string => MONTHS[Number(month.slice(5)) - 1] ?? month;

export function goalsMonthLabel(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTHS[Number(number) - 1] ?? month} de ${year}`;
}

export function percentText(percent: string | null): string {
  return percent === null ? "—" : `${percent.replace(".", ",")}%`;
}

export function moneyText(value: string | null): string {
  return value === null ? "—" : (formatBrl(value) ?? "—");
}

/** A placeholder the ERP uses for "no seller" (e.g. "<SEM VENDEDOR>"): never a row of its own. */
export function isPlaceholderSellerName(name: string | null): boolean {
  return name !== null && /^\s*<.*>\s*$/.test(name);
}

/** "Meta R$ 1,00 · Faturado R$ 2,00 · 200%": only the parts that have a value (no lone "—"). */
export function goalRowText(revenue: { readonly target: string | null; readonly realized: string | null; readonly percent: string | null }): string {
  const parts: string[] = [];
  if (revenue.target !== null) parts.push(`Meta ${moneyText(revenue.target)}`);
  if (revenue.realized !== null) parts.push(`Faturado ${moneyText(revenue.realized)}`);
  if (revenue.percent !== null) parts.push(percentText(revenue.percent));
  return parts.join(" · ");
}

export function positivationText(figure: { positivated: number; total: number; percent: string | null } | null): string {
  return figure === null ? "—" : `${formatCount(figure.positivated)} de ${formatCount(figure.total)} (${percentText(figure.percent)})`;
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.tile} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.tileValue} {...FIT_ONE_LINE}>{value}</Text>
      <Text style={styles.tileLabel}>{label}</Text>
    </View>
  );
}

/** M-24: metas e positivação do mês. Works offline with the last value read; the time of that reading is shown as data. */
export function GoalsScreen({ goals, onBack }: GoalsScreenProps) {
  const [snapshot, setSnapshot] = useState<GoalsSnapshot | null>(null);
  const [loaded, setLoaded] = useState(false);
  const ordersPing = useOrdersPing();

  useEffect(() => {
    let current = true;
    void goals
      .cached()
      .then((found) => {
        if (current && found !== null) setSnapshot(found);
      })
      .catch(() => undefined);
    void goals
      .load()
      .then((found) => {
        if (current && found !== null) setSnapshot(found);
      })
      .catch(() => undefined)
      .finally(() => {
        if (current) setLoaded(true);
      });
    return () => {
      current = false;
    };
  }, [goals, ordersPing]);

  const data = snapshot?.data ?? null;
  return (
    <View style={styles.root}>
      <BackLink label="Início" onPress={onBack} accessibilityLabel="Voltar para Início" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title} accessibilityRole="header">
          Metas
        </Text>
        {data !== null && <Text style={styles.sub}>{goalsMonthLabel(data.month)}</Text>}
        {data === null ? (
          <Text style={styles.sub}>{loaded ? "—" : "Carregando…"}</Text>
        ) : (
          <>
            <View style={styles.grid}>
              <Tile label="Meta do mês" value={moneyText(data.total.revenue.target)} />
              <Tile label="Faturado no mês (sem IPI)" value={moneyText(data.total.revenue.realized)} />
              <Tile label="Atingido" value={percentText(data.total.revenue.percent)} />
              <Tile label="Positivação" value={positivationText(data.total.positivation)} />
            </View>
            {data.salesParts != null && (
              <View style={styles.row}>
                <Text style={styles.rowName} accessibilityRole="header">
                  {`Vendido em ${goalsMonthName(data.month)} (sem IPI)`}
                </Text>
                {(
                  [
                    ["Faturado", data.salesParts.invoiced],
                    ["+ Pedidos na empresa", data.salesParts.openOrders],
                    ["− Saldo anterior", data.salesParts.previousBalance],
                    ["Total", data.salesParts.sold],
                  ] as const
                ).map(([label, value]) => (
                  <Text key={label} style={styles.rowLine}>{`${label}: ${moneyText(value)}`}</Text>
                ))}
              </View>
            )}
            {data.bySeller.filter((row) => !isPlaceholderSellerName(row.sellerName)).map((row) => (
              <View key={row.sellerCode} style={styles.row} accessible>
                <Text style={styles.rowName}>{row.sellerName ?? String(row.sellerCode)}</Text>
                {goalRowText(row.revenue) !== "" && <Text style={styles.rowLine}>{goalRowText(row.revenue)}</Text>}
                {row.positivation !== null && <Text style={styles.rowLine}>{`Positivação ${positivationText(row.positivation)}`}</Text>}
              </View>
            ))}
            <Text style={styles.sub}>{`Atualizado em ${formatTaskDateTime(snapshot === null ? "" : erpReadAtOf(snapshot))}`}</Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  sub: { fontSize: 13, color: colors.textMuted },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tile: {
    flexGrow: 1,
    flexBasis: "45%",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: 2,
  },
  tileValue: { fontSize: fontSize.headline, fontWeight: "800", color: colors.navy },
  tileLabel: { fontSize: 13, color: colors.textMuted },
  row: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 2 },
  rowName: { fontSize: 15, fontWeight: "700", color: colors.navy },
  rowLine: { fontSize: 13, color: colors.textMuted },
});
