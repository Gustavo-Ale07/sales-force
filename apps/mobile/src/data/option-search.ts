import { foldText } from "./seller-search";

export interface SearchOption {
  /** Listed but not choosable. */
  readonly disabled?: boolean;
  /** Short text beside the label (why it is disabled). */
  readonly hint?: string;
  readonly code: number;
  readonly label: string;
}

/**
 * The options whose name contains every typed word (case and accent blind) or whose code contains it. No text = everyone.
 * The order of `options` is kept, except that the last one the seller chose (`lastCode`) comes first.
 */
export function filterOptions<T extends SearchOption>(options: readonly T[], query: string, lastCode: number | null = null): T[] {
  const words = foldText(query).split(" ").filter((word) => word !== "");
  const hits = options.filter((option) => {
    const name = foldText(option.label);
    const code = String(option.code);
    return words.every((word) => name.includes(word) || code.includes(word));
  });
  const last = lastCode === null ? -1 : hits.findIndex((option) => option.code === lastCode);
  if (last <= 0) return hits;
  return [hits[last] as T, ...hits.slice(0, last), ...hits.slice(last + 1)];
}

/** Alphabetical (case and accent blind), ties by code. */
export function sortByLabel<T extends SearchOption>(options: readonly T[]): T[] {
  return options
    .map((option) => ({ option, key: foldText(option.label) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.option.code - b.option.code))
    .map(({ option }) => option);
}
