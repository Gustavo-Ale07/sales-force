import { useCallback, useMemo, useState } from "react";
import { normalizeSearch } from "./search";

export type ColumnType = "text" | "category" | "number" | "date";
export type ColumnCell = string | number | null | undefined;

export interface ColumnDef<T> {
  key: string;
  type: ColumnType;
  /** Cell value: text/category as shown, number as decimal string (or number), date as ISO `YYYY-MM-DD...`. */
  value: (row: T) => ColumnCell;
}

export type NumberFilterMode = "above" | "below" | "between";

export interface ColumnFilter {
  contains?: string;
  categories?: string[];
  mode?: NumberFilterMode;
  min?: string;
  max?: string;
  from?: string;
  to?: string;
}

export interface TableSort {
  key: string;
  dir: "asc" | "desc";
}

/** Normalizes pt-BR input ("R$ 1.234,56", "10%") or a decimal string into `-?\d+(.\d+)?`; null when not a number. */
export function parseDecimalInput(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  let text = typeof raw === "number" ? (Number.isFinite(raw) ? raw.toFixed(6) : "") : raw;
  text = text.replace(/R\$|%|\s/g, "");
  if (text === "") return null;
  if (text.includes(",")) text = text.replace(/\./g, "").replace(",", ".");
  else if ((text.match(/\./g) ?? []).length > 1) text = text.replace(/\./g, "");
  return /^-?\d+(\.\d+)?$/.test(text) ? text : null;
}

function scaled(value: string, scale: number): bigint {
  const negative = value.startsWith("-");
  const [int = "0", frac = ""] = (negative ? value.slice(1) : value).split(".");
  const digits = BigInt(int + frac.padEnd(scale, "0"));
  return negative ? -digits : digits;
}

/** Exact comparison of decimal strings (no floating point). */
export function compareDecimals(a: string, b: string): -1 | 0 | 1 {
  const scale = Math.max(a.split(".")[1]?.length ?? 0, b.split(".")[1]?.length ?? 0);
  const left = scaled(a, scale);
  const right = scaled(b, scale);
  return left < right ? -1 : left > right ? 1 : 0;
}

function cellText(cell: ColumnCell): string {
  return cell === null || cell === undefined ? "" : String(cell);
}

export function isFilterActive(filter: ColumnFilter | undefined, type: ColumnType): boolean {
  if (!filter) return false;
  if (type === "text") return (filter.contains ?? "").trim() !== "";
  if (type === "category") return (filter.categories?.length ?? 0) > 0;
  if (type === "number") {
    const min = parseDecimalInput(filter.min);
    const max = parseDecimalInput(filter.max);
    return filter.mode === "above" ? min !== null : filter.mode === "below" ? max !== null : min !== null || max !== null;
  }
  return Boolean(filter.from) || Boolean(filter.to);
}

function matches(cell: ColumnCell, filter: ColumnFilter, type: ColumnType): boolean {
  if (type === "text") return normalizeSearch(cellText(cell)).includes(normalizeSearch(filter.contains ?? ""));
  if (type === "category") return (filter.categories ?? []).includes(cellText(cell));
  if (type === "number") {
    const value = parseDecimalInput(cell);
    if (value === null) return false;
    const min = parseDecimalInput(filter.min);
    const max = parseDecimalInput(filter.max);
    const mode = filter.mode ?? "between";
    if ((mode === "above" || mode === "between") && min !== null && compareDecimals(value, min) < 0) return false;
    if ((mode === "below" || mode === "between") && max !== null && compareDecimals(value, max) > 0) return false;
    return true;
  }
  const day = cellText(cell).slice(0, 10);
  if (day === "") return false;
  if (filter.from && day < filter.from) return false;
  if (filter.to && day > filter.to) return false;
  return true;
}

function compareCells(a: ColumnCell, b: ColumnCell, type: ColumnType): number {
  if (type === "number") {
    const left = parseDecimalInput(a);
    const right = parseDecimalInput(b);
    if (left === null || right === null) return 0;
    return compareDecimals(left, right);
  }
  if (type === "date") return cellText(a).slice(0, 10).localeCompare(cellText(b).slice(0, 10));
  return cellText(a).localeCompare(cellText(b), "pt-BR", { sensitivity: "base", numeric: true });
}

function isEmpty(cell: ColumnCell, type: ColumnType): boolean {
  return type === "number" ? parseDecimalInput(cell) === null : cellText(cell).trim() === "";
}

export interface TableControlsOptions<T> {
  columns: ColumnDef<T>[];
  /** Text of the row searched by the magnifier (accent/case-insensitive). */
  searchText?: (row: T) => string;
  /** Initial sort (local state). */
  initialSort?: TableSort | null;
}

export interface TableControls<T> {
  /** Rows after search, filters and sort. */
  rows: T[];
  sort: TableSort | null;
  filters: Record<string, ColumnFilter>;
  search: string;
  setSearch: (value: string) => void;
  setSort: (sort: TableSort | null) => void;
  setFilter: (key: string, filter: ColumnFilter | null) => void;
  /** Distinct values of a category column over ALL source rows. */
  categoryValues: (key: string) => string[];
  columnType: (key: string) => ColumnType;
  isActive: (key: string) => boolean;
  /** Any filter or sort active (the search box is not counted: it has its own X). */
  hasActive: boolean;
  clear: () => void;
}

/** Client-side sort + per-column filter + title search for a table that already holds all its rows. */
export function useTableControls<T>(source: T[], options: TableControlsOptions<T>): TableControls<T> {
  const { columns, searchText, initialSort = null } = options;
  const [sort, setSort] = useState<TableSort | null>(initialSort);
  const [filters, setFilters] = useState<Record<string, ColumnFilter>>({});
  const [search, setSearch] = useState("");

  const setFilter = useCallback((key: string, filter: ColumnFilter | null) => {
    setFilters((current) => {
      const next = { ...current };
      if (filter) next[key] = filter;
      else delete next[key];
      return next;
    });
  }, []);

  const byKey = useMemo(() => new Map(columns.map((column) => [column.key, column])), [columns]);

  const activeKeys = useMemo(
    () => new Set(Object.keys(filters).filter((key) => {
      const column = byKey.get(key);
      return column ? isFilterActive(filters[key], column.type) : false;
    })),
    [filters, byKey],
  );

  const rows = useMemo(() => {
    const needle = normalizeSearch(search);
    let result = source;
    if (needle !== "" && searchText) result = result.filter((row) => normalizeSearch(searchText(row)).includes(needle));
    for (const key of activeKeys) {
      const column = byKey.get(key);
      const filter = filters[key];
      if (column && filter) result = result.filter((row) => matches(column.value(row), filter, column.type));
    }
    const sortColumn = sort ? byKey.get(sort.key) : undefined;
    if (sort && sortColumn) {
      const factor = sort.dir === "asc" ? 1 : -1;
      result = [...result].sort((a, b) => {
        const left = sortColumn.value(a);
        const right = sortColumn.value(b);
        const leftEmpty = isEmpty(left, sortColumn.type);
        const rightEmpty = isEmpty(right, sortColumn.type);
        if (leftEmpty || rightEmpty) return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1;
        return factor * compareCells(left, right, sortColumn.type);
      });
    }
    return result;
  }, [source, search, searchText, activeKeys, filters, sort, byKey]);

  const categoryValues = useCallback(
    (key: string) => {
      const column = byKey.get(key);
      if (!column) return [];
      const set = new Set<string>();
      for (const row of source) {
        const text = cellText(column.value(row)).trim();
        if (text !== "") set.add(text);
      }
      return [...set].sort((a, b) => a.localeCompare(b, "pt-BR", { sensitivity: "base", numeric: true }));
    },
    [source, byKey],
  );

  const columnType = useCallback((key: string): ColumnType => byKey.get(key)?.type ?? "text", [byKey]);
  const isActive = useCallback((key: string) => activeKeys.has(key) || sort?.key === key, [activeKeys, sort]);
  const clear = useCallback(() => {
    setSort(null);
    setFilters({});
  }, []);

  return {
    rows,
    sort,
    filters,
    search,
    setSearch,
    setSort,
    setFilter,
    categoryValues,
    columnType,
    isActive,
    hasActive: activeKeys.size > 0 || sort !== null,
    clear,
  };
}
