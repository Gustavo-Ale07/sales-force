import { useEffect, useRef, useState } from "react";
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { SearchOption } from "../data/option-search";
import { colors, control, radius, spacing } from "../theme";
import { Icon } from "./icons";
import { SearchBox } from "./search-field";
import { useInsets } from "./use-insets";

export type LookupSearch = (text: string) => Promise<readonly SearchOption[]>;

/** Customer and product search for the panel's filters and simulator (the app's catalog and customer reads). */
export interface ManagementLookup {
  readonly customers: LookupSearch;
  readonly products: LookupSearch;
}

function Results({ search, label, onSelect }: { search: LookupSearch; label: string; onSelect: (option: SearchOption) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<readonly SearchOption[] | null>(null);
  // The shell passes a new function on every render; it must not restart the search.
  const run = useRef(search);
  useEffect(() => {
    run.current = search;
  }, [search]);
  useEffect(() => {
    let alive = true;
    run.current(query).then(
      (options) => {
        if (alive) setFound(options);
      },
      () => {
        if (alive) setFound([]);
      },
    );
    return () => {
      alive = false;
    };
  }, [query]);
  return (
    <>
      <SearchBox value={query} onChange={setQuery} label={`Pesquisar ${label.toLowerCase()}`} autoFocus />
      <FlatList
        data={found ?? []}
        keyExtractor={(option) => String(option.code)}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={found === null ? null : <Text style={styles.empty}>Nenhum resultado encontrado.</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.row} onPress={() => onSelect(item)} accessibilityRole="button" accessibilityLabel={`${label} ${item.label}`}>
            <Text style={styles.rowText} numberOfLines={1}>{item.label}</Text>
          </Pressable>
        )}
      />
    </>
  );
}

/** A field whose options come from a search (too many to list): shows the choice, can be emptied. */
export function LookupField({ label, search, selected, onSelect }: { label: string; search: LookupSearch; selected: SearchOption | null; onSelect: (option: SearchOption | null) => void }) {
  const [open, setOpen] = useState(false);
  const window = useWindowDimensions();
  const insets = useInsets();
  const close = () => setOpen(false);
  return (
    <View style={styles.line}>
      <Pressable style={styles.field} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={label} accessibilityValue={selected === null ? {} : { text: selected.label }}>
        <Text style={[styles.fieldText, selected === null && styles.fieldEmpty]} numberOfLines={1}>{selected?.label ?? label}</Text>
        <Icon name="chevronDown" color={colors.textMuted} size={20} />
      </Pressable>
      {selected !== null && (
        <Pressable style={styles.clear} onPress={() => onSelect(null)} accessibilityRole="button" accessibilityLabel={`Remover ${label.toLowerCase()}`}>
          <Text style={styles.clearText}>×</Text>
        </Pressable>
      )}
      <Modal visible={open} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <Pressable style={styles.dismiss} onPress={close} accessibilityLabel="Fechar" accessibilityRole="button" />
          <View style={[styles.sheet, { height: Math.round(window.height * 0.7), paddingBottom: spacing.md + insets.bottom }]}>
            {open && (
              <Results
                search={search}
                label={label}
                onSelect={(option) => {
                  onSelect(option);
                  close();
                }}
              />
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", gap: spacing.xs },
  field: { flex: 1, flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: control.height, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  fieldText: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.navy },
  fieldEmpty: { color: colors.textMuted, fontWeight: "400" },
  clear: { width: control.height, minHeight: control.height, alignItems: "center", justifyContent: "center" },
  clearText: { fontSize: 20, color: colors.navy },
  backdrop: { flex: 1, backgroundColor: "rgba(18, 23, 42, 0.5)", justifyContent: "flex-end" },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: spacing.lg, borderTopRightRadius: spacing.lg, padding: spacing.lg, gap: spacing.md, maxHeight: "92%" },
  row: { minHeight: control.height, justifyContent: "center", marginBottom: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  rowText: { fontSize: 15, fontWeight: "600", color: colors.navy },
  empty: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700", paddingVertical: spacing.xl },
});
