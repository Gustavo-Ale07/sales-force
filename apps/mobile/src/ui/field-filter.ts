/**
 * Order and filter a list by field, inside each list's "Filtro" (the app has no table header). Pure: text "contains",
 * category (any of the ticked values), number/money "acima de / abaixo de / entre" compared as exact decimals (never `number`),
 * date from/to (inclusive `YYYY-MM-DD`).
 */
export type FieldType = "text" | "category" | "number" | "date";

export interface FieldDef<Row> {
  readonly key: string;
  readonly label: string;
  readonly type: FieldType;
  /** The value of the field in a row; `null` = no value (never matches a filter on that field). Numbers as decimal strings. */
  readonly read: (row: Row) => string | null;
}

export interface FieldCondition {
  readonly text?: string;
  readonly values?: readonly string[];
  readonly min?: string;
  readonly max?: string;
  /** `YYYY-MM-DD`. */
  readonly from?: string;
  readonly to?: string;
}

export interface FieldFilterState {
  readonly conditions: Readonly<Record<string, FieldCondition>>;
  readonly sort: { readonly key: string; readonly descending: boolean } | null;
}

export const EMPTY_FIELD_FILTER: FieldFilterState = { conditions: {}, sort: null };

const SCALE = 6;

/** "1.234,50" / "1234.5" / "-3" to an exact scaled integer; `null` when it is not a number. */
export function decimalOf(text: string): bigint | null {
  const trimmed = text.trim();
  const plain = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(plain);
  if (match === null) return null;
  const fraction = ((match[3] ?? "") + "0".repeat(SCALE)).slice(0, SCALE);
  const value = BigInt(`${match[2]}${fraction}`);
  return match[1] === "-" ? -value : value;
}

const plain = (value: string): string => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function conditionActive(condition: FieldCondition | undefined): boolean {
  if (condition === undefined) return false;
  return (condition.text ?? "").trim() !== "" || (condition.values?.length ?? 0) > 0 || (condition.min ?? "").trim() !== "" || (condition.max ?? "").trim() !== "" || (condition.from ?? "") !== "" || (condition.to ?? "") !== "";
}

/** Number of fields with a condition (+1 when a field sort is chosen): the "Filtro · N" contribution. */
export function countFieldFilters(state: FieldFilterState): number {
  return Object.values(state.conditions).filter(conditionActive).length + (state.sort !== null ? 1 : 0);
}

function matches(type: FieldType, value: string | null, condition: FieldCondition): boolean {
  if (!conditionActive(condition)) return true;
  if (value === null) return false;
  switch (type) {
    case "text":
      return plain(value).includes(plain((condition.text ?? "").trim()));
    case "category":
      return (condition.values?.length ?? 0) === 0 || (condition.values ?? []).includes(value);
    case "number": {
      const v = decimalOf(value);
      if (v === null) return false;
      const min = (condition.min ?? "").trim() === "" ? null : decimalOf(condition.min ?? "");
      const max = (condition.max ?? "").trim() === "" ? null : decimalOf(condition.max ?? "");
      return (min === null || v >= min) && (max === null || v <= max);
    }
    case "date": {
      const day = value.slice(0, 10);
      return ((condition.from ?? "") === "" || day >= (condition.from ?? "")) && ((condition.to ?? "") === "" || day <= (condition.to ?? ""));
    }
  }
}

export function applyFieldFilters<Row>(rows: readonly Row[], defs: readonly FieldDef<Row>[], state: FieldFilterState): Row[] {
  const active = defs.filter((def) => conditionActive(state.conditions[def.key]));
  let result = rows.filter((row) => active.every((def) => matches(def.type, def.read(row), state.conditions[def.key] ?? {})));
  const sortDef = state.sort === null ? undefined : defs.find((def) => def.key === state.sort?.key);
  if (state.sort !== null && sortDef !== undefined) {
    const direction = state.sort.descending ? -1 : 1;
    const compare = (a: Row, b: Row): number => {
      const x = sortDef.read(a);
      const y = sortDef.read(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      if (sortDef.type === "number") {
        const dx = decimalOf(x) ?? 0n;
        const dy = decimalOf(y) ?? 0n;
        return dx === dy ? 0 : dx < dy ? -direction : direction;
      }
      return plain(x).localeCompare(plain(y), "pt-BR") * direction;
    };
    result = result.map((row, index) => ({ row, index })).sort((a, b) => compare(a.row, b.row) || a.index - b.index).map((entry) => entry.row);
  }
  return result;
}

export function sortLabels(type: FieldType): { asc: string; desc: string } {
  switch (type) {
    case "text":
    case "category":
      return { asc: "De A a Z", desc: "De Z a A" };
    case "number":
      return { asc: "Menor primeiro", desc: "Maior primeiro" };
    case "date":
      return { asc: "Mais antigo primeiro", desc: "Mais recente primeiro" };
  }
}
