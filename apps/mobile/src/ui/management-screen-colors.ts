import { dataColors } from "../theme";

/** Situation of a goal: below 80%, 80 to 100%, reached. */
export function attainedColor(percent: string | null): string {
  const value = Number(percent ?? "0");
  if (value >= 100) return dataColors.good;
  return value >= 80 ? dataColors.warn : dataColors.bad;
}
