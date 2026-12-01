import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, spacing } from "../theme";
import { SearchSelectField } from "./search-field";

export interface SelectChoice<V> {
  readonly value: V;
  readonly label: string;
}

/**
 * One choice among a short list as a select (never a row of pills): the field shows the chosen label and a tap opens the sheet,
 * a plain list up to six choices and searchable beyond. Values may be anything comparable with `===` (including `undefined`).
 */
export function SelectField<V>({ label, options, value, onSelect, showTitle = true }: { readonly label: string; readonly options: ReadonlyArray<SelectChoice<V>>; readonly value: V; readonly onSelect: (value: V) => void; readonly showTitle?: boolean }) {
  const coded = useMemo(() => options.map((option, index) => ({ code: index, label: option.label })), [options]);
  const index = options.findIndex((option) => option.value === value);
  return (
    <View style={styles.group}>
      {showTitle && <Text style={styles.title}>{label}</Text>}
      <SearchSelectField
        emptyLabel={label}
        searchLabel={`Pesquisar ${label.toLowerCase()}`}
        optionPrefix={`${label}:`}
        options={coded}
        selectedCode={index < 0 ? null : index}
        onSelect={(code) => {
          const picked = options[code];
          if (picked !== undefined) onSelect(picked.value);
        }}
        plainUpTo={6}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  title: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
});
