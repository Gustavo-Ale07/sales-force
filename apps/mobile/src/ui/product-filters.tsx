import { groupCodesOf, groupPathLabel, NO_GROUP_CODE, type GroupPath, type ProductGroupTree } from "../data/group-cascade";
import type { ProductFilters } from "../data/ports";
import { ChipRow, type FilterChip } from "./customer-filters";
import { MultiFilterSheet, type FilterSection, type FilterSelection } from "./filter-sheet";

export const EMPTY_GROUP_TREE: ProductGroupTree = { items: [], hierarchical: false, hasUngrouped: false };

/** One per ticked group or subgroup (the number shown on the "Filtro" button). */
export function countActiveProductFilters(filters: ProductFilters): number {
  return (filters.groups?.length ?? 0) + (filters.subgroups?.length ?? 0) || ((filters.groupCodes?.length ?? 0) > 0 ? 1 : 0);
}

/** The filters for a cascade selection: the codes the local list matches (the server's subtree) and the selection itself. */
export function filtersOfPath(tree: ProductGroupTree, path: GroupPath): ProductFilters {
  const groupCodes = groupCodesOf(tree, path);
  return groupCodes.length === 0 ? {} : { groupPath: [...path], groupCodes };
}

/** One removable chip for the chosen group (deepest level), plus "Limpar filtros". */
export function ProductFilterChips({ filters, tree, onChange }: { filters: ProductFilters; tree: ProductGroupTree; onChange: (next: ProductFilters) => void }) {
  const path = filters.groupPath ?? [];
  const chips: FilterChip[] =
    path.length === 0
      ? []
      : [{ key: "group", label: groupPathLabel(tree, path), remove: () => onChange(filtersOfPath(tree, path.slice(0, -1))) }];
  return <ChipRow chips={chips} onClear={() => onChange({})} />;
}

const topCodes = (tree: ProductGroupTree): number[] => tree.items.filter((item) => item.parentCode === null).map((item) => item.code);

/** Subgroups (second level) offered for the groups ticked so far; with no group ticked, every subgroup. */
function subgroupOptions(tree: ProductGroupTree, groups: readonly number[]) {
  const tops = topCodes(tree);
  const parents = groups.length > 0 ? groups : tops;
  return tree.items.filter((item) => item.parentCode !== null && parents.includes(item.parentCode)).map((item) => ({ value: item.code, label: item.name }));
}

/** Cascade: choosing other groups drops the ticked subgroups that no longer belong to them. */
export function pruneSubgroups(tree: ProductGroupTree, draft: FilterSelection): FilterSelection {
  const subs = draft.subgroups ?? [];
  if (subs.length === 0) return draft;
  const valid = new Set(subgroupOptions(tree, draft.groups ?? []).map((option) => option.value));
  const kept = subs.filter((code) => valid.has(code));
  return kept.length === subs.length ? draft : { ...draft, subgroups: kept };
}

/**
 * The filters of a Grupo / Subgrupo selection. A group matches its whole subtree unless one of its subgroups is ticked (then only
 * the ticked subgroups' subtrees); "Sem grupo" is code 0. Subgroups of a group that is no longer ticked are dropped.
 */
export function filtersOfSelection(tree: ProductGroupTree, groups: readonly number[], subgroups: readonly number[]): ProductFilters {
  const valid = new Set(subgroupOptions(tree, groups).map((option) => option.value));
  const subs = subgroups.filter((code) => valid.has(code));
  const codes = new Set<number>();
  for (const code of subs) groupCodesOf(tree, [code]).forEach((item) => codes.add(item));
  for (const code of groups) {
    const hasTickedChild = subs.some((sub) => tree.items.find((item) => item.code === sub)?.parentCode === code);
    if (!hasTickedChild) (code === NO_GROUP_CODE ? [NO_GROUP_CODE] : groupCodesOf(tree, [code])).forEach((item) => codes.add(item));
  }
  if (codes.size === 0) return {};
  return { groups: [...groups], subgroups: subs, groupCodes: [...codes] };
}

/**
 * Bottom sheet "Filtro" of the catalog: Grupo and Subgrupo, each with one or more choices, "Limpar" and "Aplicar". Without a
 * hierarchy on the device it is the flat Grupo list.
 */
export function ProductFiltersSheet({ visible, onClose, filters, tree, onApply }: { visible: boolean; onClose: () => void; filters: ProductFilters; tree: ProductGroupTree; onApply: (next: ProductFilters) => void }) {
  const groupOptions = [...tree.items.filter((item) => item.parentCode === null).map((item) => ({ value: item.code, label: item.name })), ...(tree.hasUngrouped ? [{ value: NO_GROUP_CODE, label: "Sem grupo" }] : [])];
  const sections = (draft: FilterSelection): FilterSection[] => [
    { key: "groups", title: "Grupo", options: groupOptions, searchable: true },
    ...(tree.hierarchical ? [{ key: "subgroups", title: "Subgrupo", options: subgroupOptions(tree, draft.groups ?? []), emptyText: "Nenhum subgrupo.", searchable: true }] : []),
  ];
  return (
    <MultiFilterSheet
      visible={visible}
      onClose={onClose}
      selection={{ groups: filters.groups ?? [], subgroups: filters.subgroups ?? [] }}
      sections={sections}
      normalize={(draft) => pruneSubgroups(tree, draft)}
      onApply={(next) => onApply(filtersOfSelection(tree, next.groups ?? [], next.subgroups ?? []))}
    />
  );
}
