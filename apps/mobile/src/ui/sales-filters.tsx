import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { DraftStatus } from "@salesforce/mobile-db";
import type { CustomerListItem, CustomerRepository, ProductRepository } from "../data/ports";
import { EMPTY_SALES_FILTERS, brDateToIso, isoToBrDate, type SalesFilters, type SalesPeriod } from "../offline/sales";
import { STAGE_FILTER_OPTIONS } from "../offline/erp-stage";
import { saleBadge } from "../offline/sales-status";
import { colors, radius, spacing } from "../theme";
import { ChipRow, Options, Sheet, type FilterChip } from "./customer-filters";
import { CustomerPicker } from "./customer-picker";
import { Icon } from "./icons";
import { ProductMultiPicker } from "./product-multi-picker";

const PERIOD_LABEL: Record<SalesPeriod, string> = { all: "Todo o período", today: "Hoje", "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", custom: "Personalizado" };
const PERIOD_OPTIONS = (Object.keys(PERIOD_LABEL) as SalesPeriod[]).map((value) => ({ value, label: PERIOD_LABEL[value] }));

/** Only states an unsent order can really be in; "Enviados" has a single state, so it offers no status filter. */
const UNSENT_FILTER_STATUSES: readonly DraftStatus[] = ["pending_sync", "syncing", "sync_error", "conflict", "needs_review"];

export function countActiveSalesFilters(filters: SalesFilters): number {
  return (filters.statuses.length > 0 ? 1 : 0) + ((filters.stages?.length ?? 0) > 0 ? 1 : 0) + (filters.customer !== null ? 1 : 0) + (filters.period !== "all" ? 1 : 0) + ((filters.products?.length ?? 0) > 0 ? 1 : 0) + ((filters.sellers?.length ?? 0) > 0 ? 1 : 0);
}

function periodChipLabel(filters: SalesFilters): string {
  const prefix = filters.dateField === "updatedAt" ? "Atualizado: " : "";
  if (filters.period !== "custom") return `${prefix}${PERIOD_LABEL[filters.period]}`;
  const from = isoToBrDate(filters.customFrom);
  const to = isoToBrDate(filters.customTo);
  return prefix + (from !== "" && to !== "" ? `${from} a ${to}` : from !== "" ? `A partir de ${from}` : to !== "" ? `Até ${to}` : "Personalizado");
}

const MAX_PRODUCTS = 20;
const DATE_FIELD_OPTIONS = [
  { value: "createdAt" as const, label: "Criação" },
  { value: "updatedAt" as const, label: "Última atualização" },
];
const MATCH_OPTIONS = [
  { value: "any" as const, label: "Qualquer selecionado" },
  { value: "all" as const, label: "Todos selecionados" },
];

function cleared(filters: SalesFilters): SalesFilters {
  return { group: filters.group, ...EMPTY_SALES_FILTERS };
}

export function SalesFilterChips({ filters, onChange }: { filters: SalesFilters; onChange: (next: SalesFilters) => void }) {
  const chips: FilterChip[] = [];
  if (filters.customer !== null) chips.push({ key: "customer", label: filters.customer.name, remove: () => onChange({ ...filters, customer: null }) });
  if (filters.statuses.length > 0) {
    chips.push({ key: "status", label: filters.statuses.map((status) => saleBadge({ status, remoteId: null }).label).join(", "), remove: () => onChange({ ...filters, statuses: [] }) });
  }
  if ((filters.stages?.length ?? 0) > 0) {
    chips.push({ key: "stage", label: (filters.stages ?? []).map((code) => STAGE_FILTER_OPTIONS.find((option) => option.value === code)?.label ?? code).join(", "), remove: () => onChange({ ...filters, stages: [] }) });
  }
  if ((filters.sellers?.length ?? 0) > 0) {
    chips.push({ key: "sellers", label: (filters.sellers ?? []).map((seller) => seller.name).join(", "), remove: () => onChange({ ...filters, sellers: [] }) });
  }
  if ((filters.products?.length ?? 0) > 0) {
    const count = filters.products?.length ?? 0;
    chips.push({ key: "products", label: count === 1 ? "1 produto" : `${count} produtos`, remove: () => onChange({ ...filters, products: [] }) });
  }
  if (filters.period !== "all") chips.push({ key: "period", label: periodChipLabel(filters), remove: () => onChange({ ...filters, period: "all", customFrom: null, customTo: null }) });
  return <ChipRow chips={chips} onClear={() => onChange(cleared(filters))} />;
}

interface BodyProps {
  readonly filters: SalesFilters;
  readonly customers: CustomerRepository;
  readonly products: ProductRepository;
  readonly onUnauthenticated: () => void;
  readonly onApply: (next: SalesFilters) => void;
}

/** Mounted only while the sheet is open, so the draft always starts from the applied filters. */
function Body({ filters, customers, products, onUnauthenticated, onApply }: BodyProps) {
  const [draft, setDraft] = useState<SalesFilters>(filters);
  const [fromText, setFromText] = useState(isoToBrDate(filters.customFrom));
  const [toText, setToText] = useState(isoToBrDate(filters.customTo));
  const [picking, setPicking] = useState(false);
  const [pickingProducts, setPickingProducts] = useState(false);
  const group = draft.group;
  // Only a device that holds more than one seller's orders (a manager's) offers the seller filter (owner 2026-12-03).
  const [sellerOptions, setSellerOptions] = useState<readonly { code: number; name: string }[]>([]);
  useEffect(() => {
    let alive = true;
    void customers.sellers?.().then((found) => {
      if (alive) setSellerOptions(found.map((seller) => ({ code: seller.code, name: seller.name ?? `Vendedor ${seller.code}` })).sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
    }, () => undefined);
    return () => {
      alive = false;
    };
  }, [customers]);
  const pickedSellers = draft.sellers ?? [];
  const toggleSeller = (seller: { code: number; name: string }) =>
    setDraft({ ...draft, sellers: pickedSellers.some((picked) => picked.code === seller.code) ? pickedSellers.filter((picked) => picked.code !== seller.code) : [...pickedSellers, seller] });
  const statusOptions = [
    { value: "all", label: "Todos" },
    ...UNSENT_FILTER_STATUSES.map((status) => ({ value: status as string, label: saleBadge({ status, remoteId: null }).label })),
  ];
  const fromInvalid = draft.period === "custom" && fromText.trim() !== "" && brDateToIso(fromText) === null;
  const toInvalid = draft.period === "custom" && toText.trim() !== "" && brDateToIso(toText) === null;

  const apply = () => {
    if (fromInvalid || toInvalid) return;
    onApply({
      ...draft,
      customFrom: draft.period === "custom" ? brDateToIso(fromText) : null,
      customTo: draft.period === "custom" ? brDateToIso(toText) : null,
    });
  };

  return (
    <>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Cliente</Text>
          <Pressable style={styles.field} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Escolher cliente">
            <Text style={[styles.fieldText, draft.customer === null && styles.fieldPlaceholder]}>{draft.customer?.name ?? "Todos os clientes"}</Text>
          </Pressable>
          {draft.customer !== null && (
            <Pressable onPress={() => setDraft({ ...draft, customer: null })} accessibilityRole="button" accessibilityLabel="Remover cliente do filtro" style={styles.inline}>
              <Text style={styles.clearText}>Remover cliente</Text>
            </Pressable>
          )}
        </View>
        {sellerOptions.length > 1 && (
          <View style={styles.group}>
            <Text style={styles.groupTitle}>Vendedor</Text>
            {sellerOptions.map((seller) => {
              const on = pickedSellers.some((picked) => picked.code === seller.code);
              return (
                <Pressable key={seller.code} style={[styles.field, on && styles.fieldOn]} onPress={() => toggleSeller(seller)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={seller.name}>
                  <View style={styles.sellerRow}>
                    <Text style={[styles.fieldText, styles.sellerName]}>{seller.name}</Text>
                    {on ? <Icon name="check" color={colors.navy} size={18} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
        {group === "unsent" && (
          <Options
            label="Situação"
            options={statusOptions}
            value={draft.statuses.length === 0 ? "all" : (draft.statuses[0] as string)}
            onSelect={(value) => setDraft({ ...draft, statuses: value === "all" ? [] : [value as DraftStatus] })}
          />
        )}
        {group === "sent" && (
          <Options
            label="Situação no Sankhya"
            options={[{ value: "all", label: "Todas" }, ...STAGE_FILTER_OPTIONS.map((option) => ({ value: option.value as string, label: option.label }))]}
            value={(draft.stages ?? []).length === 0 ? "all" : (draft.stages ?? [])[0] as string}
            onSelect={(value) => setDraft({ ...draft, stages: value === "all" ? [] : [value] })}
          />
        )}
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Produtos</Text>
          <Pressable style={styles.field} onPress={() => setPickingProducts(true)} accessibilityRole="button" accessibilityLabel="Escolher produtos">
            <Text style={[styles.fieldText, (draft.products?.length ?? 0) === 0 && styles.fieldPlaceholder]}>
              {(draft.products?.length ?? 0) === 0 ? "Todos os produtos" : draft.products?.length === 1 ? "1 produto selecionado" : `${draft.products?.length} produtos selecionados`}
            </Text>
          </Pressable>
        </View>
        {(draft.products?.length ?? 0) > 1 && (
          <Options label="Correspondência dos produtos" options={MATCH_OPTIONS} value={draft.productMatch ?? "any"} onSelect={(productMatch) => setDraft({ ...draft, productMatch })} />
        )}
        <Options label="Período (data de criação neste aparelho)" options={PERIOD_OPTIONS} value={draft.period} onSelect={(period) => setDraft({ ...draft, period })} />
        {draft.period !== "all" && (
          <Options label="Período por" options={DATE_FIELD_OPTIONS} value={draft.dateField ?? "createdAt"} onSelect={(dateField) => setDraft({ ...draft, dateField })} />
        )}
        {draft.period === "custom" && (
          <View style={styles.dates}>
            <View style={styles.dateBox}>
              <TextInput style={[styles.input, fromInvalid && styles.inputInvalid]} value={fromText} onChangeText={setFromText} placeholder="De (DD/MM/AAAA)" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" accessibilityLabel="Data inicial" maxLength={10} />
              {fromInvalid && <Text style={styles.invalid}>Data inválida</Text>}
            </View>
            <View style={styles.dateBox}>
              <TextInput style={[styles.input, toInvalid && styles.inputInvalid]} value={toText} onChangeText={setToText} placeholder="Até (DD/MM/AAAA)" placeholderTextColor={colors.textMuted} keyboardType="numbers-and-punctuation" accessibilityLabel="Data final" maxLength={10} />
              {toInvalid && <Text style={styles.invalid}>Data inválida</Text>}
            </View>
          </View>
        )}
      </ScrollView>
      <View style={styles.actions}>
        <Pressable
          style={styles.secondary}
          onPress={() => {
            setDraft(cleared(draft));
            setFromText("");
            setToText("");
          }}
          accessibilityRole="button"
          accessibilityLabel="Limpar"
        >
          <Text style={styles.secondaryText}>Limpar</Text>
        </Pressable>
        <Pressable style={[styles.primary, (fromInvalid || toInvalid) && styles.primaryOff]} onPress={apply} accessibilityRole="button" accessibilityLabel="Aplicar">
          <Text style={styles.primaryText}>Aplicar</Text>
        </Pressable>
      </View>
      <Modal visible={pickingProducts} animationType="slide" onRequestClose={() => setPickingProducts(false)}>
        <View style={styles.picker}>
          <View style={styles.pickerHeader}>
            <Text style={styles.pickerTitle} accessibilityRole="header">Filtrar por produtos</Text>
            <Pressable onPress={() => setPickingProducts(false)} accessibilityRole="button" accessibilityLabel="Concluir seleção de produtos" style={styles.inline}>
              <Text style={styles.clearText}>Concluir</Text>
            </Pressable>
          </View>
          <ProductMultiPicker
            products={products}
            selected={draft.products ?? []}
            max={MAX_PRODUCTS}
            onChange={(next) => setDraft({ ...draft, products: next })}
            onUnauthenticated={onUnauthenticated}
          />
        </View>
      </Modal>
      <Modal visible={picking} animationType="slide" onRequestClose={() => setPicking(false)}>
        <View style={styles.picker}>
          <View style={styles.pickerHeader}>
            <Text style={styles.pickerTitle} accessibilityRole="header">Filtrar por cliente</Text>
            <Pressable onPress={() => setPicking(false)} accessibilityRole="button" accessibilityLabel="Fechar seleção de cliente" style={styles.inline}>
              <Text style={styles.clearText}>Fechar</Text>
            </Pressable>
          </View>
          <CustomerPicker
            customers={customers}
            allowUnavailable
            onUnauthenticated={onUnauthenticated}
            onSelect={(picked: CustomerListItem) => {
              setDraft({ ...draft, customer: { code: picked.code, name: picked.name } });
              setPicking(false);
            }}
          />
        </View>
      </Modal>
    </>
  );
}

export function SalesFiltersSheet({ visible, onClose, ...body }: BodyProps & { visible: boolean; onClose: () => void }) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Filtro">
      {visible && <Body {...body} />}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  scrollContent: { gap: spacing.lg },
  group: { gap: spacing.sm },
  groupTitle: { fontSize: 14, fontWeight: "700", color: colors.textMuted },
  field: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, justifyContent: "center", backgroundColor: colors.surface },
  fieldText: { fontSize: 15, color: colors.text, fontWeight: "600" },
  sellerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  sellerName: { flexShrink: 1 },
  fieldOn: { borderColor: colors.navy },
  fieldPlaceholder: { color: colors.textMuted, fontWeight: "400" },
  inline: { minHeight: 44, justifyContent: "center" },
  clearText: { color: colors.red, fontSize: 13, fontWeight: "700" },
  dates: { flexDirection: "row", gap: spacing.sm },
  dateBox: { flex: 1, gap: 2 },
  input: { minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, fontSize: 15, color: colors.text, backgroundColor: colors.surface },
  inputInvalid: { borderColor: colors.red },
  invalid: { fontSize: 12, color: colors.red },
  actions: { flexDirection: "row", gap: spacing.md },
  secondary: { flex: 1, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy },
  secondaryText: { color: colors.navy, fontWeight: "700", fontSize: 15 },
  primary: { flex: 2, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: radius.md, backgroundColor: colors.navy },
  primaryOff: { opacity: 0.5 },
  primaryText: { color: colors.onNavy, fontWeight: "700", fontSize: 15 },
  picker: { flex: 1, backgroundColor: colors.background, padding: spacing.lg, gap: spacing.md },
  pickerHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  pickerTitle: { fontSize: 18, fontWeight: "800", color: colors.text },
});
