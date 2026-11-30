/**
 * Grupo / Subgrupo filter of the public customer page, built only from what its payload carries: the group tree
 * (`code`, `name`, `parentCode`) and each item's `groupCode`/`groupName`. Grupo = a top-level node, Subgrupo = a direct child
 * of one; picking a node matches every product in its subtree. Nothing is invented: with a flat tree there is no Subgrupo.
 */

export interface GroupNodeLike {
  code: number;
  name: string;
  parentCode: number | null;
}

export interface GroupItemLike {
  groupCode: number | null;
  groupName: string | null;
}

export interface GroupOption {
  value: string;
  label: string;
}

export interface GroupSelection {
  group: readonly string[];
  subgroup: readonly string[];
}

export interface GroupModel {
  groups: GroupOption[];
  /** Subgrupos under the selected groups (all of them when none is selected). */
  subgroups: (selectedGroups: readonly string[]) => GroupOption[];
  /** Whether a product of this group passes the selection (always true for an empty selection). */
  matches: (selection: GroupSelection, groupCode: number | null) => boolean;
}

const byName = (a: GroupOption, b: GroupOption) => a.label.localeCompare(b.label, "pt-BR");

export function buildGroupModel(nodes: readonly GroupNodeLike[], items: readonly GroupItemLike[]): GroupModel {
  const known = new Map<number, GroupNodeLike>(nodes.map((node) => [node.code, node]));
  // A product group the tree does not know still gets a top-level entry (the name travels with the product).
  for (const item of items) {
    if (item.groupCode !== null && !known.has(item.groupCode)) known.set(item.groupCode, { code: item.groupCode, name: item.groupName ?? "", parentCode: null });
  }
  const all = [...known.values()];
  const parentOf = (node: GroupNodeLike) => (node.parentCode !== null && known.has(node.parentCode) ? node.parentCode : null);
  const children = new Map<number | null, GroupNodeLike[]>();
  for (const node of all) children.set(parentOf(node), [...(children.get(parentOf(node)) ?? []), node]);

  const subtree = new Map<number, Set<number>>();
  const collect = (node: GroupNodeLike, guard: Set<number>): Set<number> => {
    const cached = subtree.get(node.code);
    if (cached) return cached;
    const result = new Set<number>([node.code]);
    guard.add(node.code);
    for (const child of children.get(node.code) ?? []) if (!guard.has(child.code)) for (const code of collect(child, guard)) result.add(code);
    subtree.set(node.code, result);
    return result;
  };
  for (const node of all) collect(node, new Set());

  const present = new Set(items.flatMap((item) => (item.groupCode === null ? [] : [item.groupCode])));
  const hasItems = (node: GroupNodeLike) => [...(subtree.get(node.code) ?? [])].some((code) => present.has(code));
  const option = (node: GroupNodeLike): GroupOption => ({ value: String(node.code), label: node.name });

  const tops = (children.get(null) ?? []).filter(hasItems);
  const groups = tops.map(option).sort(byName);

  return {
    groups,
    subgroups: (selectedGroups) => {
      const parents = selectedGroups.length > 0 ? tops.filter((top) => selectedGroups.includes(String(top.code))) : tops;
      return parents
        .flatMap((top) => children.get(top.code) ?? [])
        .filter(hasItems)
        .map(option)
        .sort(byName);
    },
    matches: (selection, groupCode) => {
      const chosen = selection.subgroup.length > 0 ? selection.subgroup : selection.group;
      if (chosen.length === 0) return true;
      if (groupCode === null) return false;
      return chosen.some((value) => subtree.get(Number(value))?.has(groupCode) === true);
    },
  };
}
