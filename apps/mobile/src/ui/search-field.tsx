import { useMemo, useState, type ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
import { filterOptions, type SearchOption } from "../data/option-search";
import { useLastChoice } from "../data/last-choice";
import { colors, control, radius, spacing } from "../theme";
import { Icon } from "./icons";
import { useInsets } from "./use-insets";

/** The one search box of the app's pickers: a magnifier and the text, filtering while typing (no search button). */
export function SearchBox({ value, onChange, label, autoFocus = false, error = false }: { readonly value: string; readonly onChange: (text: string) => void; readonly label: string; readonly autoFocus?: boolean; readonly error?: boolean }) {
  return (
    <View style={[styles.search, error && styles.searchError]}>
      <Icon name="search" color={colors.textMuted} size={20} />
      <TextInput
        style={styles.input}
        value={value}
        onChangeText={onChange}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        autoFocus={autoFocus}
        placeholderTextColor={colors.textMuted}
      />
    </View>
  );
}

export interface SearchSelectFieldProps {
  /** Text of the field while nothing is chosen ("Escolher transportadora"); also its accessibility label. */
  readonly emptyLabel: string;
  readonly options: readonly SearchOption[];
  readonly selectedCode: number | null;
  /** Text shown for the chosen code when it is not in `options` (a value the list no longer carries). */
  readonly fallbackLabel?: string;
  readonly onSelect: (code: number) => void;
  /** Where the last choice is remembered ("carrier"). */
  readonly memoryKey?: string;
  /** With this many options or fewer the sheet is a plain list (no search box); more become searchable. */
  readonly plainUpTo?: number;
  /** Accessibility label of the search box and title of the sheet's search ("Pesquisar transportadora"). */
  readonly searchLabel: string;
  /** Prefix of each row's accessibility label ("Transportadora" gives "Transportadora Fulano"). */
  readonly optionPrefix: string;
  readonly disabled?: boolean;
  readonly missing?: boolean;
  /** Replaces the field with a caller's control (a button); it receives the function that opens the sheet. */
  readonly trigger?: (open: () => void) => ReactNode;
  /**
   * Multiple selection (additive): rows toggle and the sheet stays open until "Concluir"; the field shows the chosen names.
   * `selectedCode` / `onSelect` are then ignored (pass `null` / a no-op).
   */
  readonly multi?: { readonly selectedCodes: readonly number[]; readonly onChange: (codes: number[]) => void };
}

const ROW_HEIGHT = control.height + spacing.xs;

/**
 * Selection field with search: shows only the chosen value (or `emptyLabel`); a tap opens a bottom sheet with the search box on
 * top (focused) and a virtualized list below. The last code the seller chose comes first. One tap on a row chooses and closes.
 */
export function SearchSelectField({ emptyLabel, options, selectedCode, fallbackLabel, onSelect, memoryKey, plainUpTo, searchLabel, optionPrefix, disabled = false, missing = false, trigger, multi }: SearchSelectFieldProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [last, remember] = useLastChoice(memoryKey ?? "");
  const plain = plainUpTo !== undefined && options.length <= plainUpTo;
  const window = useWindowDimensions();
  const insets = useInsets();
  const shown = useMemo(() => (plain ? options : filterOptions(options, query, memoryKey === undefined ? null : last)), [plain, options, query, last, memoryKey]);
  const multiCodes = multi?.selectedCodes ?? [];
  const chosen =
    multi !== undefined
      ? multiCodes.length === 0
        ? null
        : options.filter((option) => multiCodes.includes(option.code)).map((option) => option.label).join(", ") || String(multiCodes.length)
      : selectedCode === null
        ? null
        : (options.find((option) => option.code === selectedCode)?.label ?? fallbackLabel ?? String(selectedCode));
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  return (
    <>
      {trigger !== undefined ? (
        trigger(() => setOpen(true))
      ) : (
        <Pressable
          style={[styles.field, missing && styles.fieldMissing]}
          onPress={() => setOpen(true)}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={emptyLabel}
          accessibilityValue={chosen === null ? {} : { text: chosen }}
        >
          <Text style={[styles.fieldText, chosen === null && styles.fieldEmpty]} numberOfLines={1}>{chosen ?? emptyLabel}</Text>
          <Text style={styles.chevron}>▾</Text>
        </Pressable>
      )}
      <Modal visible={open} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
        <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <Pressable style={styles.dismiss} onPress={close} accessibilityLabel="Fechar" accessibilityRole="button" />
          <View style={[styles.sheet, { height: Math.round(window.height * 0.7), paddingBottom: spacing.md + insets.bottom }]}>
            {!plain && <SearchBox value={query} onChange={setQuery} label={searchLabel} autoFocus />}
            <FlatList
              data={shown}
              keyExtractor={(option) => String(option.code)}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              windowSize={5}
              removeClippedSubviews
              getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
              extraData={multi === undefined ? selectedCode : multiCodes}
              ListEmptyComponent={<Text style={styles.empty}>Nenhum resultado encontrado.</Text>}
              renderItem={({ item }) => {
                const on = multi === undefined ? item.code === selectedCode : multiCodes.includes(item.code);
                return (
                  <Pressable
                    style={[styles.row, on && styles.rowOn]}
                    onPress={() => {
                      if (multi !== undefined) {
                        multi.onChange(on ? multiCodes.filter((code) => code !== item.code) : [...multiCodes, item.code]);
                        return;
                      }
                      if (memoryKey !== undefined) remember(item.code);
                      onSelect(item.code);
                      close();
                    }}
                    accessibilityRole={multi === undefined ? "button" : "checkbox"}
                    accessibilityLabel={`${optionPrefix} ${item.label}`}
                    accessibilityState={multi === undefined ? { selected: on } : { checked: on }}
                  >
                    <Text style={[styles.rowText, on && styles.rowTextOn]} numberOfLines={1}>{item.label}</Text>
                    {on && <Icon name="check" color={colors.onNavy} size={18} />}
                  </Pressable>
                );
              }}
            />
            {multi !== undefined && (
              <Pressable style={styles.done} onPress={close} accessibilityRole="button" accessibilityLabel="Concluir">
                <Text style={styles.doneText}>Concluir</Text>
              </Pressable>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: control.height, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  searchError: { borderColor: colors.red },
  input: { flex: 1, fontSize: 16, color: colors.text, paddingVertical: 0 },
  field: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, minHeight: control.height, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  fieldMissing: { borderColor: colors.warning },
  fieldText: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.navy },
  fieldEmpty: { color: colors.textMuted, fontWeight: "400" },
  chevron: { fontSize: 14, color: colors.textMuted },
  backdrop: { flex: 1, backgroundColor: "rgba(18, 23, 42, 0.5)", justifyContent: "flex-end" },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: spacing.lg, borderTopRightRadius: spacing.lg, padding: spacing.lg, gap: spacing.md, maxHeight: "92%" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: control.height, marginBottom: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  rowText: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.navy },
  rowTextOn: { color: colors.onNavy },
  done: { minHeight: control.height, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.navy },
  doneText: { color: colors.onNavy, fontWeight: "700", fontSize: 15 },
  empty: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700", paddingVertical: spacing.xl },
});
