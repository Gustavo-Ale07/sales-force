import { useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { TextInput } from "./text-input";
import { colors, radius, spacing } from "../theme";
import { DateField } from "./date-picker";
import { type FieldCondition, type FieldDef, type FieldFilterState, sortLabels } from "./field-filter";
import { SearchSelectField } from "./search-field";
import { SelectField } from "./select-field";

const NONE = "";

/**
 * "Ordenar por <campo>" and "Filtrar por campo" for a list, inside its Filtro sheet. One field is edited at a time (the choice of
 * field is a select); every field keeps its own condition, so several fields can filter together.
 */
export function FieldFilterSections<Row>({ defs, categories, state, onChange }: { defs: readonly FieldDef<Row>[]; categories: Readonly<Record<string, readonly string[]>>; state: FieldFilterState; onChange: (next: FieldFilterState) => void }) {
  const [editing, setEditing] = useState<string>(NONE);
  const sortOptions = useMemo(() => [{ value: NONE, label: "Padrão da lista" }, ...defs.map((def) => ({ value: def.key, label: def.label }))], [defs]);
  const fieldOptions = useMemo(() => [{ value: NONE, label: "Nenhum" }, ...defs.map((def) => ({ value: def.key, label: def.label }))], [defs]);
  const sortDef = defs.find((def) => def.key === state.sort?.key);
  const labels = sortLabels(sortDef?.type ?? "text");
  const def = defs.find((candidate) => candidate.key === editing);
  const condition: FieldCondition = (def === undefined ? undefined : state.conditions[def.key]) ?? {};
  const setCondition = (patch: FieldCondition) => {
    if (def === undefined) return;
    onChange({ ...state, conditions: { ...state.conditions, [def.key]: { ...condition, ...patch } } });
  };
  const choices = def === undefined ? [] : (categories[def.key] ?? []);
  return (
    <>
      <SelectField label="Ordenar por campo" options={sortOptions} value={state.sort?.key ?? NONE} onSelect={(key) => onChange({ ...state, sort: key === NONE ? null : { key, descending: state.sort?.descending ?? false } })} />
      {state.sort !== null && (
        <SelectField
          label="Ordem do campo"
          options={[{ value: "asc", label: labels.asc }, { value: "desc", label: labels.desc }]}
          value={state.sort.descending ? "desc" : "asc"}
          onSelect={(direction) => state.sort !== null && onChange({ ...state, sort: { key: state.sort.key, descending: direction === "desc" } })}
        />
      )}
      <SelectField label="Filtrar por campo" options={fieldOptions} value={editing} onSelect={setEditing} />
      {def?.type === "text" && (
        <View style={styles.group}>
          <Text style={styles.title}>{`${def.label} contém`}</Text>
          <TextInput style={styles.input} value={condition.text ?? ""} onChangeText={(text) => setCondition({ text })} accessibilityLabel={`${def.label} contém`} autoCapitalize="none" />
        </View>
      )}
      {def?.type === "category" && (
        <View style={styles.group}>
          <Text style={styles.title}>{def.label}</Text>
          <SearchSelectField
            emptyLabel={def.label}
            searchLabel={`Pesquisar ${def.label.toLowerCase()}`}
            optionPrefix={`${def.label}:`}
            options={choices.map((label, index) => ({ code: index + 1, label }))}
            selectedCode={null}
            onSelect={() => undefined}
            plainUpTo={8}
            multi={{ selectedCodes: (condition.values ?? []).map((value) => choices.indexOf(value) + 1).filter((code) => code > 0), onChange: (codes) => setCondition({ values: codes.map((code) => choices[code - 1]).filter((value): value is string => value !== undefined) }) }}
          />
        </View>
      )}
      {def?.type === "number" && (
        <View style={styles.group}>
          <Text style={styles.title}>{`${def.label}: acima de, abaixo de ou entre`}</Text>
          <View style={styles.row}>
            <TextInput style={[styles.input, styles.half]} value={condition.min ?? ""} onChangeText={(min) => setCondition({ min })} accessibilityLabel={`${def.label} acima de`} placeholder="De" keyboardType="decimal-pad" />
            <TextInput style={[styles.input, styles.half]} value={condition.max ?? ""} onChangeText={(max) => setCondition({ max })} accessibilityLabel={`${def.label} abaixo de`} placeholder="Até" keyboardType="decimal-pad" />
          </View>
        </View>
      )}
      {def?.type === "date" && (
        <View style={styles.row}>
          <DateField label="De" accessibilityName={`${def.label} de`} value={condition.from ?? null} onChange={(from) => setCondition({ from, ...(condition.to !== undefined && condition.to !== "" && condition.to < from ? { to: from } : {}) })} />
          <DateField label="Até" accessibilityName={`${def.label} até`} value={condition.to ?? null} min={condition.from ?? null} onChange={(to) => setCondition({ to })} />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  title: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, backgroundColor: colors.surface, fontSize: 15, color: colors.text },
  row: { flexDirection: "row", gap: spacing.sm },
  half: { flex: 1 },
});
