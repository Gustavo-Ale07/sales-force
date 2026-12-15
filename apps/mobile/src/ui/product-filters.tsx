import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { titleCase } from "../data/display-format";
import { groupCodesOf, groupPathLabel, NO_GROUP_CODE, type GroupPath, type ProductGroupTree } from "../data/group-cascade";
import type { CustomerListItem, CustomerRepository, ProductFilters } from "../data/ports";
import { colors, radius, spacing } from "../theme";
import { ChipRow, type FilterChip } from "./customer-filters";
import { CustomerPicker } from "./customer-picker";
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
/** The customer whose price table the catalog shows (the same "Preços para o cliente" filter as the site). */
export interface PricingCustomer {
  readonly code: number;
  readonly name: string;
}

export interface PricingCustomerPicker {
  readonly customers: CustomerRepository;
  readonly onUnauthenticated: () => void;
  readonly selected: PricingCustomer | null;
}

function PricingCustomerField({ picker, draft, change, onPicked }: { picker: PricingCustomerPicker; draft: FilterSelection; change: (next: FilterSelection) => void; onPicked: (customer: PricingCustomer) => void }) {
  const [picking, setPicking] = useState(false);
  const code = draft.customer?.[0];
  const name = code === undefined ? null : picker.selected?.code === code ? picker.selected.name : `Cliente ${code}`;
  return (
    <View style={styles.group}>
      <Text style={styles.groupTitle}>Preços para o cliente</Text>
      <Pressable style={styles.field} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Escolher cliente para os preços">
        <Text style={[styles.fieldText, name === null && styles.fieldPlaceholder]}>{name === null ? "Preço de lista" : titleCase(name)}</Text>
      </Pressable>
      {name !== null && (
        <Pressable onPress={() => change({ ...draft, customer: [] })} accessibilityRole="button" accessibilityLabel="Remover cliente dos preços" style={styles.inline}>
          <Text style={styles.clearText}>Remover cliente</Text>
        </Pressable>
      )}
      <Modal visible={picking} animationType="slide" onRequestClose={() => setPicking(false)}>
        <View style={styles.picker}>
          <View style={styles.pickerHeader}>
            <Text style={styles.pickerTitle} accessibilityRole="header">Preços para o cliente</Text>
            <Pressable onPress={() => setPicking(false)} accessibilityRole="button" accessibilityLabel="Fechar seleção de cliente" style={styles.inline}>
              <Text style={styles.clearText}>Fechar</Text>
            </Pressable>
          </View>
          <CustomerPicker
            customers={picker.customers}
            onUnauthenticated={picker.onUnauthenticated}
            onSelect={(picked: CustomerListItem) => {
              onPicked({ code: picked.code, name: picked.name });
              change({ ...draft, customer: [picked.code] });
              setPicking(false);
            }}
          />
        </View>
      </Modal>
    </View>
  );
}

export function ProductFiltersSheet({
  visible,
  onClose,
  filters,
  tree,
  onApply,
  pricing,
}: {
  visible: boolean;
  onClose: () => void;
  filters: ProductFilters;
  tree: ProductGroupTree;
  /** `customer` is the chosen price-table customer (absent = list price). */
  onApply: (next: ProductFilters, customer: PricingCustomer | null) => void;
  /** Absent = the sheet has no customer-price section (inside an order the customer is the order's). */
  pricing?: PricingCustomerPicker | undefined;
}) {
  const [picked, setPicked] = useState<PricingCustomer | null>(null);
  const known = picked ?? pricing?.selected ?? null;
  const groupOptions = [...tree.items.filter((item) => item.parentCode === null).map((item) => ({ value: item.code, label: item.name })), ...(tree.hasUngrouped ? [{ value: NO_GROUP_CODE, label: "Sem grupo" }] : [])];
  const sections = (draft: FilterSelection): FilterSection[] => [
    { key: "groups", title: "Grupo", options: groupOptions, searchable: true },
    ...(tree.hierarchical ? [{ key: "subgroups", title: "Subgrupo", options: subgroupOptions(tree, draft.groups ?? []), emptyText: "Nenhum subgrupo.", searchable: true }] : []),
    ...(pricing === undefined
      ? []
      : [
          {
            key: "customer",
            title: "Preços para o cliente",
            options: [],
            render: (current: FilterSelection, change: (next: FilterSelection) => void) => (
              <PricingCustomerField picker={{ ...pricing, selected: known }} draft={current} change={change} onPicked={setPicked} />
            ),
          },
        ]),
  ];
  return (
    <MultiFilterSheet
      visible={visible}
      onClose={onClose}
      selection={{ groups: filters.groups ?? [], subgroups: filters.subgroups ?? [], customer: pricing?.selected === null || pricing === undefined ? [] : [pricing.selected.code] }}
      sections={sections}
      normalize={(draft) => pruneSubgroups(tree, draft)}
      onApply={(next) => {
        const code = next.customer?.[0];
        onApply(filtersOfSelection(tree, next.groups ?? [], next.subgroups ?? []), code === undefined ? null : code === known?.code ? known : { code, name: `Cliente ${code}` });
      }}
    />
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  groupTitle: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  field: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, justifyContent: "center", backgroundColor: colors.surface },
  fieldText: { fontSize: 15, color: colors.text, fontWeight: "600" },
  fieldPlaceholder: { color: colors.textMuted, fontWeight: "400" },
  inline: { minHeight: 44, justifyContent: "center" },
  clearText: { color: colors.red, fontSize: 13, fontWeight: "700" },
  picker: { flex: 1, backgroundColor: colors.background, padding: spacing.lg, gap: spacing.md },
  pickerHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pickerTitle: { fontSize: 18, fontWeight: "800", color: colors.text },
});
