import { describe, expect, it } from "vitest";
import { cascadeLevels, groupCodesOfSheet, groupFilterValue, sheetSelectionOf, type GroupPath } from "./group-cascade-filter";
import { groupQueryOf, subgroupOptions } from "./group-multi-filter";

const node = (code: number, name: string, parentCode: number | null, degree: number, hasChildren: boolean) => ({ code, name, parentCode, degree, hasChildren, subtreeCodes: [code] });

// Tubos(10) > Aço(11) > Aço 1"(111); Tubos > PVC(12, final at level 2); Serviços(20, final at level 1).
const items = [
  node(10, "Tubos", null, 1, true),
  node(11, "Aço", 10, 2, true),
  node(111, 'Aço 1"', 11, 3, false),
  node(12, "PVC", 10, 2, false),
  node(20, "Serviços", null, 1, false),
];
const levelsOf = (path: GroupPath, hasUngrouped = false) => cascadeLevels(items, true, hasUngrouped, path);
const labels = (path: GroupPath, hasUngrouped = false) => levelsOf(path, hasUngrouped).levels.map((l) => l.label);

describe("cascadeLevels", () => {
  it("starts with Grupo and a disabled Subgrupo; Linha is not shown", () => {
    const { levels } = levelsOf([]);
    expect(labels([])).toEqual(["Grupo", "Subgrupo"]);
    expect(levels[0]?.options.map((o) => o.label)).toEqual(["Tubos", "Serviços"]);
    expect(levels[1]).toMatchObject({ disabled: true, options: [] });
  });

  it("choosing a group with children enables Subgrupo with its children only", () => {
    const { levels } = levelsOf(["10"]);
    expect(levels[1]?.disabled).toBe(false);
    expect(levels[1]?.options.map((o) => o.label)).toEqual(["Aço", "PVC"]);
  });

  it("a final group at level 1 keeps Subgrupo off and hides Linha", () => {
    expect(labels(["20"])).toEqual(["Grupo", "Subgrupo"]);
    expect(levelsOf(["20"]).levels[1]?.disabled).toBe(true);
  });

  it("a final subgrupo at level 2 (PVC) hides Linha", () => {
    expect(labels(["10", "12"])).toEqual(["Grupo", "Subgrupo"]);
  });

  it("Linha appears only when the chosen subgrupo has children; a final line is level 3", () => {
    expect(labels(["10", "11"])).toEqual(["Grupo", "Subgrupo", "Linha"]);
    expect(levelsOf(["10", "11"]).levels[2]?.options.map((o) => o.label)).toEqual(['Aço 1"']);
    expect(levelsOf(["10", "11", "111"]).path).toEqual(["10", "11", "111"]);
  });

  it("an option that no longer exists cuts the path there", () => {
    expect(levelsOf(["10", "999", "111"]).path).toEqual(["10"]);
    expect(levelsOf(["999"]).path).toEqual([]);
  });

  it('offers "Sem grupo" only when there is an active product without a group, and it keeps Subgrupo off', () => {
    expect(levelsOf([], false).levels[0]?.options.some((o) => o.label === "Sem grupo")).toBe(false);
    const withNone = levelsOf(["0"], true);
    expect(withNone.levels[0]?.options.at(-1)).toEqual({ value: "0", label: "Sem grupo" });
    expect(withNone.levels[1]?.disabled).toBe(true);
    expect(withNone.path).toEqual(["0"]);
  });

  it("while the hierarchy is not mirrored (flat answer) only Grupo is shown", () => {
    const flat = [node(10, "Tubos", null, 1, false), node(20, "Serviços", null, 1, false)];
    expect(cascadeLevels(flat, false, false, []).levels.map((l) => l.label)).toEqual(["Grupo"]);
    expect(cascadeLevels(flat, false, false, ["10"]).levels.map((l) => l.label)).toEqual(["Grupo"]);
  });
});

describe("groupFilterValue", () => {
  it("is the deepest level chosen, or undefined for Todos", () => {
    expect(groupFilterValue([])).toBeUndefined();
    expect(groupFilterValue(["10"])).toBe(10);
    expect(groupFilterValue(["10", "11", "111"])).toBe(111);
    expect(groupFilterValue(["0"])).toBe(0);
  });
});

describe("multi-selection helpers (Grupo / Subgrupo)", () => {
  it("sheetSelectionOf: top codes are Grupo, deeper codes are Subgrupo and bring their Grupo; unknown codes are dropped", () => {
    expect(sheetSelectionOf(items, [20, 12, 999])).toEqual({ group: ["20", "10"], subgroup: ["12"] });
    expect(sheetSelectionOf(items, undefined)).toEqual({ group: [], subgroup: [] });
    expect(sheetSelectionOf(items, [0])).toEqual({ group: ["0"], subgroup: [] });
  });

  it("groupCodesOfSheet: subgrupos win over grupos; groupQueryOf sends one code as group, several as groups", () => {
    expect(groupCodesOfSheet({ group: ["10", "20"], subgroup: ["12"] })).toEqual([12]);
    expect(groupCodesOfSheet({ group: ["10", "20"], subgroup: [] })).toEqual([10, 20]);
    expect(groupQueryOf({ group: [], subgroup: [] })).toEqual({});
    expect(groupQueryOf({ group: ["10"], subgroup: [] })).toEqual({ group: 10 });
    expect(groupQueryOf({ group: ["10", "20"], subgroup: [] })).toEqual({ groups: "10,20" });
  });

  it("subgroupOptions: children of the chosen grupos; every direct subgrupo when none is chosen", () => {
    expect(subgroupOptions(items, ["10"]).map((o) => o.value)).toEqual(["11", "12"]);
    expect(subgroupOptions(items, ["20"])).toEqual([]);
    expect(subgroupOptions(items, []).map((o) => o.value)).toEqual(["11", "12"]);
  });
});
