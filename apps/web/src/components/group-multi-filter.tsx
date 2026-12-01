import { SearchSelect } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import type { ApiSchema } from "@salesforce/contracts/client";
import { productGroupsQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { groupCodesOfSheet, NO_GROUP_VALUE } from "./group-cascade-filter";

type GroupNode = ApiSchema<"ProductGroup">;
type Option = { value: string; label: string };

/** Chosen Grupo and Subgrupo codes; the subgrupos always belong to the chosen grupos (or to any grupo when none is chosen). */
export interface GroupMultiValue {
  readonly group: readonly string[];
  readonly subgroup: readonly string[];
}

export const EMPTY_GROUP_MULTI: GroupMultiValue = { group: [], subgroup: [] };

export function topGroupOptions(items: readonly GroupNode[], hasUngrouped: boolean): Option[] {
  const tops: Option[] = items.filter((item) => item.parentCode === null).map((item) => ({ value: String(item.code), label: item.name }));
  return hasUngrouped ? [...tops, { value: NO_GROUP_VALUE, label: "Sem grupo" }] : tops;
}

export function subgroupOptions(items: readonly GroupNode[], selectedGroups: readonly string[]): Option[] {
  const tops = new Set(items.filter((item) => item.parentCode === null).map((item) => item.code));
  return items
    .filter((item) => item.parentCode !== null && (selectedGroups.length === 0 ? tops.has(item.parentCode) : selectedGroups.includes(String(item.parentCode))))
    .map((item) => ({ value: String(item.code), label: item.name }));
}

/** Query values for the products API: one code as `group`, several as `groups` (comma list); neither when nothing is chosen. */
export function groupQueryOf(value: GroupMultiValue): { group?: number; groups?: string } {
  const codes = groupCodesOfSheet(value);
  if (codes.length === 0) return {};
  return codes.length === 1 ? { group: codes[0] as number } : { groups: codes.join(",") };
}

export interface GroupMultiFilterProps {
  value: GroupMultiValue;
  onChange: (next: GroupMultiValue) => void;
}

/** Grupo and Subgrupo as searchable multi-selection lists. Changing the grupos drops the subgrupos that no longer belong. */
export function GroupMultiFilter({ value, onChange }: GroupMultiFilterProps) {
  const api = useApi();
  const groups = useQuery(productGroupsQueryOptions(api));
  const items = groups.data?.items ?? [];
  const tops = topGroupOptions(items, groups.data?.hasUngrouped ?? false);
  const subs = subgroupOptions(items, value.group);
  return (
    <>
      <SearchSelect
        multiple
        aria-label="Grupo"
        options={tops}
        value={null}
        onValueChange={() => undefined}
        values={value.group}
        onValuesChange={(next) => {
          const valid = new Set(subgroupOptions(items, next).map((option) => option.value));
          onChange({ group: next, subgroup: value.subgroup.filter((code) => valid.has(code)) });
        }}
        placeholder="Grupo"
        searchLabel="Pesquisar grupo"
        disabled={tops.length === 0}
        className="w-full sm:w-[200px]"
      />
      <SearchSelect
        multiple
        aria-label="Subgrupo"
        options={subs}
        value={null}
        onValueChange={() => undefined}
        values={value.subgroup}
        onValuesChange={(next) => onChange({ group: value.group, subgroup: next })}
        placeholder="Subgrupo"
        searchLabel="Pesquisar subgrupo"
        disabled={subs.length === 0}
        className="w-full sm:w-[200px]"
      />
    </>
  );
}
