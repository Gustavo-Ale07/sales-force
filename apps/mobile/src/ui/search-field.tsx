import { useMemo, useState, type ReactNode } from "react";
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { TextInput } from "./text-input";
import { filterOptions, type SearchOption } from "../data/option-search";
import { useLastChoice } from "../data/last-choice";
import { foldText } from "../data/seller-search";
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
const EMPTY_CODES: readonly number[] = [];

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
  // Multi: the codes marked when the sheet opened go first (a snapshot, so rows never jump under the finger while ticking).
  const [onTop, setOnTop] = useState<ReadonlySet<number>>(() => new Set());
  const isMulti = multi !== undefined;
  const multiCodes = multi?.selectedCodes ?? EMPTY_CODES;
  const multiSet = useMemo(() => new Set(multiCodes), [multiCodes]);
  // Folded names computed once per list (thousands of sellers): typing only runs `includes` over them.
  const folded = useMemo(() => (!isMulti ? null : options.map((option) => foldText(option.label))), [isMulti, options]);
  const shown = useMemo(() => {
    if (plain) return options;
    if (folded === null) return filterOptions(options, query, memoryKey === undefined ? null : last);
    const words = foldText(query).split(" ").filter((word) => word !== "");
    const hits: SearchOption[] = [];
    const marked: SearchOption[] = [];
    options.forEach((option, index) => {
      const name = folded[index] as string;
      if (!words.every((word) => name.includes(word) || String(option.code).includes(word))) return;
      (onTop.has(option.code) ? marked : hits).push(option);
    });
    return marked.length === 0 ? hits : [...marked, ...hits];
  }, [plain, options, query, last, memoryKey, folded, onTop]);
  const chosen =
    multi !== undefined
      ? multiCodes.length === 0
        ? null
        : multiCodes.length === 1
          ? (options.find((option) => option.code === multiCodes[0])?.label ?? "1 selecionado")
          : `${multiCodes.length} selecionados`
      : selectedCode === null
        ? null
        : (options.find((option) => option.code === selectedCode)?.label ?? fallbackLabel ?? String(selectedCode));
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const openSheet = () => {
    if (multi !== undefined) setOnTop(new Set(multiCodes));
    setOpen(true);
  };
  return (
    <>
      {trigger !== undefined ? (
        trigger(openSheet)
      ) : (
        <Pressable
          style={[styles.field, missing && styles.fieldMissing]}
          onPress={openSheet}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel={emptyLabel}
          accessibilityValue={chosen === null ? {} : { text: chosen }}
        >
          <Text style={[styles.fieldText, chosen === null && styles.fieldEmpty]} numberOfLines={1}>{chosen ?? emptyLabel}</Text>
          <Icon name="chevronDown" color={colors.textMuted} size={20} />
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
              extraData={multi === undefined ? selectedCode : multiSet}
              ListEmptyComponent={<Text style={styles.empty}>Nenhum resultado encontrado.</Text>}
              renderItem={({ item }) => {
                const on = multi === undefined ? item.code === selectedCode : multiSet.has(item.code);
                return (
                  <Pressable
                    style={[styles.row, on && styles.rowOn, item.disabled === true && styles.rowDisabled]}
                    disabled={item.disabled === true}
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
                    accessibilityLabel={`${optionPrefix} ${item.label}${item.hint === undefined ? "" : `, ${item.hint}`}`}
                    accessibilityState={multi === undefined ? { selected: on, disabled: item.disabled === true } : { checked: on }}
                  >
                    <Text style={[styles.rowText, on && styles.rowTextOn, item.disabled === true && styles.rowTextDisabled]} numberOfLines={1}>{item.label}</Text>
                    {item.hint !== undefined && <Text style={[styles.rowHint, on && styles.rowTextOn]} numberOfLines={1}>{item.hint}</Text>}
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
  backdrop: { flex: 1, backgroundColor: "rgba(18, 23, 42, 0.5)", justifyContent: "flex-end" },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: spacing.lg, borderTopRightRadius: spacing.lg, padding: spacing.lg, gap: spacing.md, maxHeight: "92%" },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: control.height, marginBottom: spacing.xs, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  rowOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  rowText: { flex: 1, fontSize: 15, fontWeight: "600", color: colors.navy },
  rowTextOn: { color: colors.onNavy },
  rowDisabled: { backgroundColor: colors.background },
  rowTextDisabled: { color: colors.textMuted },
  rowHint: { marginLeft: spacing.sm, fontSize: 13, color: colors.textMuted },
  done: { minHeight: control.height, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.navy },
  doneText: { color: colors.onNavy, fontWeight: "700", fontSize: 15 },
  empty: { textAlign: "center", color: colors.text, fontSize: 16, fontWeight: "700", paddingVertical: spacing.xl },
});
