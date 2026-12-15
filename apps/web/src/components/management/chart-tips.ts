import { goalAttainmentPercent, goalComparison, rankPositionOf } from "@salesforce/domain";
import { formatSignedPercent, type TipContent, type TipRow } from "@salesforce/ui";
import { percent } from "../../lib/management";

/** The "Diferença" row of a month against its goal: green above, red below, neutral when equal; `null` without a goal. */
export function differenceRow(value: string | null, goal: string | null): TipRow | null {
  if (value === null) return null;
  const comparison = goalComparison(value, goal);
  if (comparison === null) return null;
  const { direction } = comparison;
  return {
    label: "Diferença",
    value: formatSignedPercent(comparison.percent),
    tone: direction === "above" ? "positive" : direction === "below" ? "negative" : "neutral",
    trend: direction === "above" ? "up" : direction === "below" ? "down" : "flat",
  };
}

/** "#2 de 10"; `null` when the list cannot rank this value. */
export function positionText(values: readonly string[], index: number): string | null {
  const position = rankPositionOf(values, index);
  return position === null ? null : `#${position} de ${values.length}`;
}

/**
 * Tooltip of a bar of a ranking: the value as the row shows it, the share of the goal when the row has one, and the position among
 * the bars of the list (`values` in list order, `index` the bar).
 */
export function barTip({
  title,
  label = "Vendas",
  shown,
  values,
  index,
  goal,
}: {
  title: string;
  label?: string;
  /** The value already formatted for the reader (R$ complete, count or percent). */
  shown: string;
  values: readonly string[];
  index: number;
  goal?: string | null;
}): TipContent {
  const rows: TipRow[] = [{ label, value: shown }];
  const value = values[index];
  const attained = value === undefined || goal === undefined ? null : goalAttainmentPercent(value, goal);
  if (attained !== null) rows.push({ label: "Do objetivo", value: percent(attained) });
  const position = positionText(values, index);
  if (position !== null) rows.push({ label: "Posição", value: position });
  return { title, rows };
}
