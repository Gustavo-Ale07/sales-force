import { FlatList, StyleSheet, Text, View } from "react-native";
import type { OwnerView } from "@salesforce/contracts";
import { regionState } from "@salesforce/domain";
import { titleCase } from "../data/display-format";
import { fullDate } from "../data/owner-view";
import { colors, dataColors, fontSize, spacing } from "../theme";
import { BackLink } from "./back-link";
import { moneyText, percentText } from "./goals-screen";
import { monthName, parts, plainDecimalText, previousMonth, variationText } from "./management-parts";

/** The list behind each number of the owner view. */
export type OwnerListKey =
  | "days"
  | "debtors"
  | "recentDebtors"
  | "coming"
  | "atRisk"
  | "production"
  | "outOfStock"
  | "states"
  | "incomplete"
  | "openOrders"
  | "quotes"
  | "overdueBuyers"
  | "dropped"
  | "dependency";

interface Line {
  readonly key: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly value: string;
  readonly detail?: string;
  readonly change?: string | null;
}

interface List {
  readonly title: string;
  /** Name of the right-hand column. */
  readonly column: string;
  readonly lines: readonly Line[];
}

export const stateName = (uf: string): string => regionState(uf)?.name ?? uf;
export const capitalized = (text: string): string => text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1);
export const changeColor = (percent: string | null): string => {
  const value = percent === null ? 0 : Number(percent);
  return value > 0 ? dataColors.good : value < 0 ? dataColors.bad : colors.textMuted;
};

type Named = { readonly customerCode: number; readonly name: string; readonly value: string };

function customerList(title: string, items: readonly Named[] | undefined, column = "Valor"): List | null {
  if (!items) return null;
  return { title, column, lines: items.map((item) => ({ key: String(item.customerCode), title: titleCase(item.name), value: moneyText(item.value) })) };
}

export function ownerListOf(key: OwnerListKey, view: OwnerView): List | null {
  switch (key) {
    case "days": {
      const forecast = view.forecast;
      if (!forecast?.outlook) return null;
      const before = capitalized(monthName(previousMonth(forecast.month)));
      return {
        title: "Faturado por dia trabalhado",
        column: capitalized(monthName(forecast.month)),
        lines: forecast.outlook.curve.map((point) => ({
          key: String(point.workDay),
          title: `${point.workDay}º dia`,
          subtitle: `${before} ${moneyText(point.previous)}`,
          value: moneyText(point.current),
        })),
      };
    }
    case "debtors":
      return view.receivables
        ? {
            title: "Quem deve",
            column: "Vencido",
            lines: view.receivables.debtors.map((item) => ({ key: String(item.customerCode), title: titleCase(item.name), subtitle: `Dias ${item.days}`, value: moneyText(item.value) })),
          }
        : null;
    case "recentDebtors":
      return customerList("Venceu nos últimos 30 dias", view.attention?.find((item) => item.kind === "overdue")?.customers, "Vencido");
    case "coming":
      return view.receivables
        ? {
            title: "A receber em 30 dias",
            column: "Valor",
            lines: view.receivables.coming.map((item) => ({ key: String(item.customerCode), title: titleCase(item.name), subtitle: `Vencimento ${fullDate(item.dueDate)}`, value: moneyText(item.value) })),
          }
        : null;
    case "atRisk":
      return customerList("Clientes em risco", view.customers?.atRiskList, "Compra por mês");
    case "production":
    case "outOfStock":
      return view.production
        ? {
            title: key === "production" ? "O que produzir primeiro" : "Mais vendidos sem estoque",
            column: "Dura (dias)",
            lines: view.production.items
              .filter((item) => key === "production" || item.state === "out")
              .map((item) => ({
                key: String(item.productCode),
                title: titleCase(item.name),
                subtitle: `${item.rank}º · Livre ${plainDecimalText(item.free)} · Por dia ${plainDecimalText(item.perDay)}`,
                value: plainDecimalText(item.daysLeft),
              })),
          }
        : null;
    case "states":
      return view.growth
        ? {
            title: "Onde estou crescendo?",
            column: "Valor",
            lines: view.growth.states.map((state) => ({ key: state.uf, title: stateName(state.uf), value: moneyText(state.value), detail: variationText(state.changePercent), change: state.changePercent })),
          }
        : null;
    case "incomplete":
      return view.incomplete
        ? {
            title: "Produtos que mais faltaram",
            column: "Valor sem IPI",
            lines: view.incomplete.products.map((item) => ({
              key: String(item.productCode),
              title: titleCase(item.name),
              subtitle: `${item.orders === 1 ? "1 pedido" : `${item.orders} pedidos`}${item.discontinued ? " · fora de linha" : ""}`,
              value: moneyText(item.value),
            })),
          }
        : null;
    case "openOrders":
      return customerList("Pedidos abertos", view.goalGap?.openOrdersList);
    case "quotes":
      return customerList("Orçamentos sem pedido", view.goalGap?.quotesList);
    case "overdueBuyers":
      // All of them; the goal card's list leaves out who already has an order or quotation open.
      return customerList("Já deviam ter comprado", view.attention?.find((item) => item.kind === "overdue_customers")?.customers ?? view.goalGap?.overdueList, "Pedido médio");
    case "dropped":
      return view.dropped
        ? {
            title: "Pararam de levar",
            column: "Por mês",
            lines: view.dropped.items.map((item, index) => ({
              key: `${item.customerCode}-${index}`,
              title: titleCase(item.name),
              subtitle: `${titleCase(item.group)} · Meses ${item.months}`,
              value: moneyText(item.value),
            })),
          }
        : null;
    case "dependency":
      return view.dependency
        ? {
            title: "10 maiores clientes",
            column: "Valor",
            lines: view.dependency.customers.map((item) => ({ key: String(item.customerCode), title: titleCase(item.name), value: moneyText(item.value), detail: percentText(item.percent) })),
          }
        : null;
  }
}

export function OwnerList({ list, view, onBack }: { list: OwnerListKey; view: OwnerView; onBack: () => void }) {
  const content = ownerListOf(list, view);
  return (
    <View style={styles.screen}>
      <BackLink label="Início" accessibilityLabel="Voltar para o Início" onPress={onBack} />
      <View style={styles.head}>
        <Text style={styles.title} accessibilityRole="header">{content?.title ?? "Sem dados agora"}</Text>
        {content === null ? null : <Text style={parts.column}>{content.column}</Text>}
      </View>
      {content === null ? null : (
        <FlatList
          data={content.lines}
          keyExtractor={(line) => line.key}
          contentContainerStyle={styles.lines}
          ListEmptyComponent={<Text style={styles.none}>Nada na lista</Text>}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={parts.rowText}>
                <Text style={parts.rowTitle}>{item.title}</Text>
                {item.subtitle === undefined ? null : <Text style={parts.label}>{item.subtitle}</Text>}
              </View>
              <View style={parts.rowEnd}>
                <Text style={parts.rowValue}>{item.value}</Text>
                {item.detail === undefined ? null : <Text style={[parts.label, item.change === undefined ? null : { color: changeColor(item.change) }]}>{item.detail}</Text>}
              </View>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  head: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  title: { flex: 1, fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  lines: { paddingBottom: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  none: { textAlign: "center", color: colors.textMuted, fontSize: fontSize.body, paddingVertical: spacing.xl },
});
