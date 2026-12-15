import type { ManagementFigures } from "@salesforce/contracts";
import { goalAttainmentPercent, rankPositionOf } from "@salesforce/domain";
import type { ChartInsight, TooltipRow } from "./chart-tooltip";
import { moneyText, percentText } from "./goals-screen";

/** Spread on a `Row`: the `insight` prop only when there is one. */
export const optionalInsight = (insight: ChartInsight | undefined): { insight?: ChartInsight } => (insight === undefined ? {} : { insight });

/** "#2 de 9": the position of `values[index]` (highest first); no row when it cannot be told. Every figure comes from `@salesforce/domain`. */
export function positionRow(values: readonly string[], index: number): TooltipRow[] {
  const position = rankPositionOf(values, index);
  return position === null ? [] : [{ label: "Posição", value: `#${position} de ${values.length}` }];
}

/** A representative's bar in "Mês" and "Representantes": sales, % of the goal (when there is a goal) and position by sales. */
export function sellerSalesInsight(
  rows: readonly { readonly name: string; readonly figures: ManagementFigures }[],
  index: number,
  onDetail?: () => void,
): ChartInsight | undefined {
  const row = rows[index];
  if (row === undefined) return undefined;
  const attained = goalAttainmentPercent(row.figures.monthSales, row.figures.goal);
  return {
    title: row.name,
    rows: [
      { label: "Vendas", value: moneyText(row.figures.monthSales) },
      ...(attained === null ? [] : [{ label: "Objetivo", value: moneyText(row.figures.goal) }, { label: "% do objetivo", value: percentText(attained) }]),
      ...positionRow(
        rows.map((item) => item.figures.monthSales),
        index,
      ),
    ],
    ...(onDetail === undefined ? {} : { onDetail }),
  };
}

/** A bar of a ranked list that has no goal: its value, an optional share and the position among the list's values. */
export function rankedInsight(
  title: string,
  values: readonly string[],
  index: number,
  shown: { readonly label: string; readonly value: string },
  extra: readonly TooltipRow[] = [],
  onDetail?: () => void,
): ChartInsight {
  return { title, rows: [shown, ...extra, ...positionRow(values, index)], ...(onDetail === undefined ? {} : { onDetail }) };
}
