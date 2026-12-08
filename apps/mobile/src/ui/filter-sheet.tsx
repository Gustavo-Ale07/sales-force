import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, control, radius, spacing } from "../theme";
import { Icon } from "./icons";
import { Sheet } from "./customer-filters";
import { SearchSelectField } from "./search-field";

export interface FilterOption {
  readonly value: number;
  readonly label: string;
}

export interface FilterSection {
  readonly key: string;
  readonly title: string;
  readonly options: readonly FilterOption[];
  /** Shown instead of the options when there are none. */
  readonly emptyText?: string;
  /** "single" = exactly one option (radio); default "multi" (checkboxes). */
  readonly mode?: "single" | "multi";
  /** Single mode: the option that counts as selected while nothing is chosen. */
  readonly defaultValue?: number;
  /** A searchable field instead of a list of rows (multi-select, or one choice in "single" mode); `title` is its label. */
  readonly searchable?: boolean;
  /** A caller's own control for the section; `options` is then ignored. */
  readonly render?: (draft: FilterSelection, change: (next: FilterSelection) => void) => ReactNode;
}

/** Selected values per section key. */
export type FilterSelection = Readonly<Record<string, readonly number[]>>;

/** "Filtro" beside the search; with selections it reads "Filtro · N". */
export function FilterButton({ count, onPress }: { count: number; onPress: () => void }) {
  const label = count > 0 ? `Filtro · ${count}` : "Filtro";
  return (
    <Pressable style={[styles.button, count > 0 && styles.buttonOn]} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Icon name="filter" size={20} color={count > 0 ? colors.onNavy : colors.navy} />
      <Text style={[styles.buttonText, count > 0 && styles.buttonTextOn]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

type BodyProps = {
  selection: FilterSelection;
  sections: (draft: FilterSelection) => readonly FilterSection[];
  onApply: (next: FilterSelection) => void;
  /** Keeps the draft consistent after each change (a cascade dropping choices that no longer apply). */
  normalize?: (draft: FilterSelection) => FilterSelection;
};

/** Mounted only while the sheet is open, so the draft always starts from the applied selection. */
function FilterBody({ selection, sections, onApply, normalize }: BodyProps) {
  const [draft, setDraftRaw] = useState<FilterSelection>(selection);
  const setDraft = (next: FilterSelection) => setDraftRaw(normalize === undefined ? next : normalize(next));
  const toggle = (key: string, value: number, single: boolean) => {
    const current = draft[key] ?? [];
    if (single) {
      setDraft({ ...draft, [key]: [value] });
      return;
    }
    setDraft({ ...draft, [key]: current.includes(value) ? current.filter((item) => item !== value) : [...current, value] });
  };
  return (
    <>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {sections(draft).map((section) =>
          section.render !== undefined ? (
            <View key={section.key}>{section.render(draft, setDraft)}</View>
          ) : section.searchable === true && section.mode === "single" ? (
            <SearchSelectField
              key={section.key}
              emptyLabel={section.title}
              searchLabel={`Pesquisar ${section.title.toLowerCase()}`}
              optionPrefix={`${section.title}:`}
              options={section.options.map((option) => ({ code: option.value, label: option.label }))}
              selectedCode={draft[section.key]?.[0] ?? null}
              onSelect={(code) => setDraft({ ...draft, [section.key]: [code] })}
              plainUpTo={6}
            />
          ) : section.searchable === true ? (
            <SearchSelectField
              key={section.key}
              emptyLabel={section.title}
              searchLabel={`Pesquisar ${section.title.toLowerCase()}`}
              optionPrefix={`${section.title}:`}
              options={section.options.map((option) => ({ code: option.value, label: option.label }))}
              selectedCode={null}
              onSelect={() => undefined}
              plainUpTo={6}
              multi={{ selectedCodes: draft[section.key] ?? [], onChange: (codes) => setDraft({ ...draft, [section.key]: codes }) }}
            />
          ) : (
          <View key={section.key} style={styles.section}>
            <Text style={styles.sectionTitle} accessibilityRole="header">{section.title}</Text>
            {section.options.length === 0 && section.emptyText !== undefined && <Text style={styles.empty}>{section.emptyText}</Text>}
            {section.options.map((option) => {
              const single = section.mode === "single";
              const chosen = draft[section.key] ?? [];
              const on = single && chosen.length === 0 ? option.value === section.defaultValue : chosen.includes(option.value);
              return (
                <Pressable
                  key={option.value}
                  style={styles.row}
                  onPress={() => toggle(section.key, option.value, single)}
                  accessibilityRole={single ? "radio" : "checkbox"}
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${section.title}: ${option.label}`}
                >
                  <View style={[styles.box, single && styles.boxRound, on && styles.boxOn]}>{on && <Icon name="check" size={16} color={colors.onNavy} />}</View>
                  <Text style={styles.rowText} numberOfLines={2}>{option.label}</Text>
                </Pressable>
              );
            })}
          </View>
          ),
        )}
      </ScrollView>
      <View style={styles.actions}>
        <Pressable style={styles.secondary} onPress={() => setDraft({})} accessibilityRole="button" accessibilityLabel="Limpar">
          <Text style={styles.secondaryText}>Limpar</Text>
        </Pressable>
        <Pressable style={styles.primary} onPress={() => onApply(draft)} accessibilityRole="button" accessibilityLabel="Aplicar">
          <Text style={styles.primaryText}>Aplicar</Text>
        </Pressable>
      </View>
    </>
  );
}

/** Reusable bottom sheet of multi-select sections ("Grupo", "Subgrupo"), with "Limpar" and "Aplicar". */
export function MultiFilterSheet({ visible, onClose, title = "Filtro", ...body }: BodyProps & { visible: boolean; onClose: () => void; title?: string }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      {visible && <FilterBody {...body} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  button: { height: control.height, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.lg, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.navy, backgroundColor: colors.surface },
  buttonOn: { backgroundColor: colors.navy },
  buttonText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  buttonTextOn: { color: colors.onNavy },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: spacing.lg },
  section: { gap: spacing.xs },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  empty: { fontSize: 14, color: colors.textMuted },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 48 },
  box: { width: 24, height: 24, borderRadius: 4, borderWidth: 2, borderColor: colors.navy, alignItems: "center", justifyContent: "center" },
  boxRound: { borderRadius: 12 },
  boxOn: { backgroundColor: colors.navy },
  rowText: { flex: 1, fontSize: 15, color: colors.text },
  actions: { flexDirection: "row", gap: spacing.sm },
  secondary: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  secondaryText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  primary: { flex: 1.4, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.navy },
  primaryText: { color: colors.onNavy, fontWeight: "700", fontSize: 15 },
});
