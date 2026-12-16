import { useMemo, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { CustomerFilters, CustomerLetter, CustomerListItem, CustomerSellerOption } from "../data/ports";
import { EMPTY_FIELD_FILTER, type FieldDef, type FieldFilterState } from "./field-filter";
import { FieldFilterSections } from "./field-filter-sections";
import { colors, radius, spacing } from "../theme";
import { SearchSelectField } from "./search-field";
import { SelectField } from "./select-field";
import { useInsets } from "./use-insets";
import { DateField } from "./date-picker";
import type { CustomerPurchase, CustomerServerFilters, CustomerSituation } from "../data/server-filters";

const PRICE_TABLE_OPTIONS: ReadonlyArray<{ value: boolean | undefined; label: string }> = [
  { value: undefined, label: "Todos" },
  { value: true, label: "Com tabela de preço" },
  { value: false, label: "Sem tabela de preço" },
];

const SORT_OPTIONS: ReadonlyArray<{ value: "asc" | "desc"; label: string }> = [
  { value: "asc", label: "A-Z" },
  { value: "desc", label: "Z-A" },
];

/** Z-A counts as a filter (A-Z is the default order). */
export function countActiveFilters(filters: CustomerFilters): number {
  return ((filters.sellerCodes?.length ?? 0) > 0 ? 1 : 0) + (filters.hasPriceTable !== undefined ? 1 : 0) + (filters.sort === "desc" ? 1 : 0);
}

export interface FilterChip {
  readonly key: string;
  readonly label: string;
  readonly remove: () => void;
}

/** Removable chips plus "Limpar filtros"; renders nothing without a chip. Shared by the customer and catalog filters. */
export function ChipRow({ chips, onClear }: { chips: readonly FilterChip[]; onClear: () => void }) {
  if (chips.length === 0) return null;
  return (
    <View style={styles.chips}>
      {chips.map((chip) => (
        <Pressable key={chip.key} style={styles.chip} onPress={chip.remove} accessibilityRole="button" accessibilityLabel={`Remover filtro ${chip.label}`}>
          <Text style={styles.chipText}>{`${chip.label} ×`}</Text>
        </Pressable>
      ))}
      <Pressable style={styles.clear} onPress={onClear} accessibilityRole="button" accessibilityLabel="Limpar filtros">
        <Text style={styles.clearText}>Limpar filtros</Text>
      </Pressable>
    </View>
  );
}

/** One chip per active filter, each removable, plus "Limpar filtros". Nothing renders without an active filter. */
export function FilterChips({
  filters,
  sellers,
  onChange,
}: {
  filters: CustomerFilters;
  sellers: readonly CustomerSellerOption[];
  onChange: (next: CustomerFilters) => void;
}) {
  const chips: FilterChip[] = [];
  if ((filters.sellerCodes?.length ?? 0) > 0) {
    const names = (filters.sellerCodes ?? []).map((code) => sellers.find((option) => option.code === code)?.name ?? String(code));
    chips.push({ key: "seller", label: `Vendedor: ${names.join(", ")}`, remove: () => onChange({ ...filters, sellerCodes: undefined }) });
  }
  if (filters.hasPriceTable !== undefined) {
    chips.push({ key: "table", label: filters.hasPriceTable ? "Com tabela de preço" : "Sem tabela de preço", remove: () => onChange({ ...filters, hasPriceTable: undefined }) });
  }
  return <ChipRow chips={chips} onClear={() => onChange({})} />;
}

export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const insets = useInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={`Fechar ${title}`} />
      <View style={[styles.sheet, { paddingBottom: spacing.lg + insets.bottom }]}>
        <View style={styles.grabber} />
        <Text style={styles.sheetTitle} accessibilityRole="header">{title}</Text>
        {children}
      </View>
    </Modal>
  );
}

/** A short single choice in a filter: a select field (never a row of pills); see `SelectField`. */
export function Options<V>({ label, options, value, onSelect }: { label: string; options: ReadonlyArray<{ value: V; label: string }>; value: V; onSelect: (value: V) => void }) {
  return <SelectField label={label} options={options} value={value} onSelect={onSelect} />;
}

/** Field sort/filter of a list's Filtro (Clientes): the fields, their category values and the applied state. */
export interface FieldFilterSetup<Row> {
  readonly defs: readonly FieldDef<Row>[];
  readonly categories: Readonly<Record<string, readonly string[]>>;
  readonly state: FieldFilterState;
}

const PURCHASE_OPTIONS: ReadonlyArray<{ value: CustomerPurchase | undefined; label: string }> = [
  { value: undefined, label: "Todos" },
  { value: "bought", label: "Com compra no período" },
  { value: "not_bought", label: "Sem compra no período" },
  { value: "idle_6m", label: "Sem compra há mais de 6 meses" },
];

const SITUATIONS: readonly { readonly value: CustomerSituation; readonly label: string }[] = [
  { value: "overdue", label: "Com título vencido" },
  { value: "current", label: "Em dia" },
  { value: "no_seller", label: "Sem vendedor" },
];

/** The server-only filters (online): what is chosen and what may be chosen. */
export interface ServerFilterSetup {
  readonly state: CustomerServerFilters;
  readonly groups: readonly { readonly code: number; readonly name: string }[];
  readonly showsOverdue: boolean;
}

function ServerSections({ draft, setup, onChange }: { draft: CustomerServerFilters; setup: ServerFilterSetup; onChange: (next: CustomerServerFilters) => void }) {
  const situations = SITUATIONS.filter((option) => setup.showsOverdue || option.value === "no_seller");
  const periodic = draft.purchase === "bought" || draft.purchase === "not_bought";
  return (
    <>
      <View style={styles.group}>
        <Text style={styles.groupTitle}>Situação</Text>
        <SearchSelectField
          emptyLabel="Situação"
          searchLabel="Pesquisar situação"
          optionPrefix="Situação"
          options={situations.map((option, index) => ({ code: index + 1, label: option.label }))}
          selectedCode={null}
          onSelect={() => undefined}
          plainUpTo={6}
          multi={{
            selectedCodes: (draft.situations ?? []).map((value) => situations.findIndex((option) => option.value === value) + 1).filter((code) => code > 0),
            onChange: (codes) => onChange({ ...draft, situations: codes.map((code) => situations[code - 1]?.value).filter((value): value is CustomerSituation => value !== undefined) }),
          }}
        />
      </View>
      <Options label="Vendas" options={PURCHASE_OPTIONS} value={draft.purchase} onSelect={(purchase) => onChange({ ...draft, purchase })} />
      {periodic && (
        <View style={styles.actions}>
          <DateField label="De" accessibilityName="Período de compra, data inicial" value={draft.purchaseFrom ?? null} onChange={(purchaseFrom) => onChange({ ...draft, purchaseFrom, purchaseTo: draft.purchaseTo != null && draft.purchaseTo < purchaseFrom ? purchaseFrom : draft.purchaseTo })} />
          <DateField label="Até" accessibilityName="Período de compra, data final" value={draft.purchaseTo ?? null} min={draft.purchaseFrom ?? null} onChange={(purchaseTo) => onChange({ ...draft, purchaseTo })} />
        </View>
      )}
      {setup.groups.length > 0 && (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Grupo</Text>
          <SearchSelectField
            emptyLabel="Grupo"
            searchLabel="Pesquisar grupo"
            optionPrefix="Grupo"
            options={setup.groups.map((group) => ({ code: group.code, label: group.name }))}
            selectedCode={null}
            onSelect={() => undefined}
            plainUpTo={6}
            multi={{ selectedCodes: draft.groupCodes ?? [], onChange: (groupCodes) => onChange({ ...draft, groupCodes }) }}
          />
        </View>
      )}
    </>
  );
}

type FiltersBodyProps = {
  filters: CustomerFilters;
  sellers: readonly CustomerSellerOption[];
  onApply: (next: CustomerFilters, fields?: FieldFilterState, server?: CustomerServerFilters) => void;
  fieldFilter?: FieldFilterSetup<CustomerListItem>;
  /** Absent offline: the server filters are not shown. */
  serverFilter?: ServerFilterSetup;
};

/** Mounted only while the sheet is open, so the draft always starts from the applied filters. */
function FiltersBody({ filters, sellers, onApply, fieldFilter, serverFilter }: FiltersBodyProps) {
  const [server, setServer] = useState<CustomerServerFilters>(serverFilter?.state ?? {});
  const [draft, setDraft] = useState<CustomerFilters>(filters);
  const [fields, setFields] = useState<FieldFilterState>(fieldFilter?.state ?? EMPTY_FIELD_FILTER);
  const sellerOptions = useMemo(() => sellers.map((seller) => ({ code: seller.code, label: seller.name ?? `Vendedor ${seller.code}` })), [sellers]);
  return (
    <>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Options label="Ordenar" options={SORT_OPTIONS} value={draft.sort ?? "asc"} onSelect={(sort) => setDraft({ ...draft, sort: sort === "desc" ? "desc" : undefined })} />
        {sellers.length > 0 && (
          <View style={styles.group}>
            <Text style={styles.groupTitle}>Vendedor</Text>
            <SearchSelectField
              emptyLabel="Vendedor"
              searchLabel="Pesquisar vendedor"
              optionPrefix="Vendedor"
              options={sellerOptions}
              selectedCode={null}
              onSelect={() => undefined}
              plainUpTo={6}
              multi={{ selectedCodes: draft.sellerCodes ?? [], onChange: (codes) => setDraft({ ...draft, sellerCodes: codes.length === 0 ? undefined : codes }) }}
            />
          </View>
        )}
        <Options label="Tabela de preço" options={PRICE_TABLE_OPTIONS} value={draft.hasPriceTable} onSelect={(hasPriceTable) => setDraft({ ...draft, hasPriceTable })} />
        {serverFilter !== undefined && <ServerSections draft={server} setup={serverFilter} onChange={setServer} />}
        {fieldFilter !== undefined && <FieldFilterSections defs={fieldFilter.defs} categories={fieldFilter.categories} state={fields} onChange={setFields} />}
      </ScrollView>
      <View style={styles.actions}>
        <Pressable
          style={styles.secondary}
          onPress={() => {
            setDraft({});
            setFields(EMPTY_FIELD_FILTER);
            setServer({});
          }}
          accessibilityRole="button"
          accessibilityLabel="Limpar seleção"
        >
          <Text style={styles.secondaryText}>Limpar</Text>
        </Pressable>
        <Pressable style={styles.primary} onPress={() => onApply(draft, fieldFilter === undefined ? undefined : fields, serverFilter === undefined ? undefined : server)} accessibilityRole="button" accessibilityLabel="Aplicar filtros">
          <Text style={styles.primaryText}>Aplicar</Text>
        </Pressable>
      </View>
    </>
  );
}

/** Bottom sheet with only the filters the customer data really supports (status, seller, price table). */
export function CustomerFiltersSheet({ visible, onClose, ...body }: FiltersBodyProps & { visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Filtros">
      {visible && <FiltersBody {...body} />}
    </Sheet>
  );
}

const ALPHABET = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/** Alphabetical index as a grid of large touch targets; letters without customers are disabled. */
export function CustomerIndexSheet({
  visible,
  letters,
  activeOffset,
  onPick,
  onClose,
}: {
  visible: boolean;
  letters: readonly CustomerLetter[];
  activeOffset: number;
  onPick: (letter: CustomerLetter | null) => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Índice alfabético">
      <View style={styles.grid}>
        {ALPHABET.map((letter) => {
          const entry = letters.find((candidate) => candidate.letter === letter);
          const selected = entry !== undefined && entry.offset === activeOffset && activeOffset > 0;
          return (
            <Pressable
              key={letter}
              disabled={entry === undefined}
              style={[styles.letter, selected && styles.optionOn, entry === undefined && styles.letterOff]}
              onPress={() => onPick(entry ?? null)}
              accessibilityRole="button"
              accessibilityLabel={entry === undefined ? `Letra ${letter}, sem clientes` : `Letra ${letter}, ${entry.count} ${entry.count === 1 ? "cliente" : "clientes"}`}
              accessibilityState={{ disabled: entry === undefined, selected }}
            >
              <Text style={[styles.letterText, selected && styles.optionTextOn]}>{letter}</Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable style={styles.secondary} onPress={() => onPick(null)} accessibilityRole="button" accessibilityLabel="Voltar ao início">
        <Text style={styles.secondaryText}>Voltar ao início</Text>
      </Pressable>
      <Text style={styles.hint}>A lista passa a começar na letra escolhida.</Text>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: spacing.sm },
  chip: { backgroundColor: colors.navy, borderRadius: 16, paddingHorizontal: spacing.md, minHeight: 32, justifyContent: "center" },
  chipText: { color: colors.onNavy, fontSize: 13, fontWeight: "700" },
  clear: { minHeight: 44, justifyContent: "center", paddingHorizontal: spacing.xs },
  clearText: { color: colors.red, fontSize: 13, fontWeight: "700" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.md, maxHeight: "85%" },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border },
  sheetTitle: { fontSize: 18, fontWeight: "800", color: colors.text },
  scroll: { flexGrow: 0 },
  scrollContent: { gap: spacing.lg },
  group: { gap: spacing.sm },
  groupTitle: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  options: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  option: { borderWidth: 1, borderColor: colors.border, borderRadius: 20, paddingHorizontal: spacing.lg, minHeight: 44, justifyContent: "center", backgroundColor: colors.surface },
  optionOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  optionText: { fontSize: 14, fontWeight: "600", color: colors.text },
  optionTextOn: { color: colors.onNavy },
  actions: { flexDirection: "row", gap: spacing.md },
  secondary: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  secondaryText: { color: colors.navy, fontWeight: "700", fontSize: 15 },
  primary: { flex: 2, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.navy },
  primaryText: { color: colors.onNavy, fontWeight: "700", fontSize: 15 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  letter: { width: 48, height: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  letterOff: { opacity: 0.35 },
  letterText: { fontSize: 16, fontWeight: "700", color: colors.text },
  hint: { fontSize: 12, color: colors.textMuted },
});
