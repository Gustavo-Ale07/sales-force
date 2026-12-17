import { useCallback } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import type { ManagementFilter, ManagementPort } from "../data/management";
import { colors, dataColors, radius, spacing } from "../theme";
import { TipTarget } from "./chart-tooltip";
import { moneyText } from "./goals-screen";
import { BlockView, monthName, monthOptionLabel, monthShort, parts, shortMoney } from "./management-parts";
import { useRemote } from "./use-remote";

interface Column {
  readonly key: string;
  /** Under the column. */
  readonly short: string;
  /** Tooltip and screen reader. */
  readonly name: string;
  readonly value: string;
}

const HEIGHT = 120;

/** One-colour columns on the scale of the largest one. Geometry only: the values shown are the server's. */
function Columns({ title, columns, empty }: { title: string; columns: readonly Column[]; empty: string }) {
  const max = columns.reduce((found, column) => (Number(column.value) > Number(found) ? column.value : found), "0");
  return (
    <View style={[parts.card, styles.card]}>
      <View style={parts.line}>
        <Text style={parts.title} accessibilityRole="header">{title}</Text>
        {Number(max) > 0 && <Text style={parts.label}>{`máx. ${shortMoney(max)}`}</Text>}
      </View>
      {columns.length === 0 ? (
        <Text style={parts.label}>{empty}</Text>
      ) : (
        // A month of days does not fit a phone at a touchable width: it scrolls sideways.
        <ScrollView horizontal nestedScrollEnabled contentContainerStyle={styles.columns}>
          {columns.map((column) => (
            <TipTarget
              key={column.key}
              insight={{ title: column.name, rows: [{ label: "Vendas", value: moneyText(column.value) }] }}
              label={`${column.name}: ${moneyText(column.value)}`}
              style={styles.column}
              hitSlop={0}
            >
              {(open) => (
                <View style={[styles.touch, open && styles.touchOn]}>
                  <View style={styles.plot}>
                    <View style={[styles.bar, { height: Number(max) > 0 ? (Math.max(0, Number(column.value)) / Number(max)) * HEIGHT : 0 }]} />
                  </View>
                  <Text style={styles.short}>{column.short}</Text>
                </View>
              )}
            </TipTarget>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** One state: month by month up to the selected one, and each day of the selected month. */
export function ManagementRegionEvolutionCards({
  management,
  filter,
  uf,
  onUnauthenticated,
}: {
  management: ManagementPort;
  filter: ManagementFilter;
  uf: string;
  onUnauthenticated: () => void;
}) {
  const load = useCallback(() => management.regionEvolution(filter, uf), [management, filter, uf]);
  const remote = useRemote(load, onUnauthenticated);
  return (
    <BlockView title="Evolução" remote={remote}>
      {(data) => (
        <View style={parts.stack}>
          <Columns
            title="Mês a mês"
            empty="Sem venda no período"
            columns={data.months.map((entry) => ({ key: entry.month, short: monthShort(entry.month), name: monthOptionLabel(entry.month), value: entry.value }))}
          />
          <Columns
            title="Dia a dia"
            empty={`Sem venda em ${monthName(data.month)}`}
            columns={data.days.map((entry) => ({ key: entry.day, short: entry.day.slice(8, 10), name: `${entry.day.slice(8, 10)}/${entry.day.slice(5, 7)}`, value: entry.value }))}
          />
        </View>
      )}
    </BlockView>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.md },
  columns: { flexGrow: 1, gap: 2 },
  column: { flexGrow: 1, minWidth: 24 },
  touch: { alignItems: "center", gap: 4, borderRadius: radius.md },
  touchOn: { backgroundColor: dataColors.track },
  plot: { height: HEIGHT, alignSelf: "stretch", alignItems: "center", justifyContent: "flex-end", borderBottomWidth: 1, borderBottomColor: colors.border },
  bar: { width: "60%", maxWidth: 24, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: dataColors.navy },
  short: { fontSize: 10, lineHeight: 14, color: colors.textMuted },
});
