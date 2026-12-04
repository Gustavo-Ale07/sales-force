import { useEffect, useMemo, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { DraftStatus } from "@salesforce/mobile-db";
import type { CustomerListItem, CustomerRepository, ProductRepository } from "../data/ports";
import { EMPTY_SALES_FILTERS, brDateToIso, isoToBrDate, type SalesFilters, type SalesGroupFilter, type SalesPeriod } from "../offline/sales";
import { STAGE_FILTER_OPTIONS } from "../offline/erp-stage";
import { saleBadge } from "../offline/sales-status";
import { colors, radius, spacing } from "../theme";
import { Options, Sheet } from "./customer-filters";
import { CustomerPicker } from "./customer-picker";
import { ProductMultiPicker } from "./product-multi-picker";
import { SearchSelectField } from "./search-field";
import { titleCase } from "../data/display-format";

const PERIOD_LABEL: Record<SalesPeriod, string> = { all: "Todo o período", today: "Hoje", "7d": "Últimos 7 dias", "30d": "Últimos 30 dias", custom: "Personalizado" };
const PERIOD_OPTIONS = (Object.keys(PERIOD_LABEL) as SalesPeriod[]).map((value) => ({ value, label: PERIOD_LABEL[value] }));

/** Only states an unsent order can really be in; "Enviados" has a single state, so it offers no status filter. */
const UNSENT_FILTER_STATUSES: readonly DraftStatus[] = ["pending_sync", "syncing", "sync_error", "conflict", "needs_review"];

export function countActiveSalesFilters(filters: SalesFilters): number {
  return (filters.group !== "all" ? 1 : 0) + (filters.statuses.length > 0 ? 1 : 0) + ((filters.stages?.length ?? 0) > 0 ? 1 : 0) + (filters.customer !== null ? 1 : 0) + (filters.period !== "all" ? 1 : 0) + ((filters.products?.length ?? 0) > 0 ? 1 : 0) + ((filters.sellers?.length ?? 0) > 0 ? 1 : 0);
}

const GROUP_OPTIONS: ReadonlyArray<{ value: SalesGroupFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "unsent", label: "Não enviados" },
  { value: "sent", label: "Enviados" },
];

const MAX_PRODUCTS = 20;
const DATE_FIELD_OPTIONS = [
  { value: "createdAt" as const, label: "Criação" },
  { value: "updatedAt" as const, label: "Última atualização" },
];
const MATCH_OPTIONS = [
  { value: "any" as const, label: "Qualquer selecionado" },
  { value: "all" as const, label: "Todos selecionados" },
];

function cleared(): SalesFilters {
  return { group: "all", ...EMPTY_SALES_FILTERS };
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
  const sellerChoices = useMemo(() => sellerOptions.map((seller) => ({ code: seller.code, label: seller.name })), [sellerOptions]);
  const pickSellers = (codes: number[]) =>
    setDraft({ ...draft, sellers: codes.map((code) => pickedSellers.find((picked) => picked.code === code) ?? sellerOptions.find((seller) => seller.code === code)).filter((seller): seller is { code: number; name: string } => seller !== undefined) });
  const pickGroup = (next: SalesGroupFilter) => setDraft((current) => (current.group === next ? current : { ...current, group: next, statuses: [], stages: [] }));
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
        <Options label="Pedidos" options={GROUP_OPTIONS} value={group} onSelect={pickGroup} />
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
        {sellerOptions.length > 1 && (
          <View style={styles.group}>
            <Text style={styles.groupTitle}>Vendedor</Text>
            <SearchSelectField
              emptyLabel="Vendedor"
              searchLabel="Pesquisar vendedor"
              optionPrefix="Vendedor"
              options={sellerChoices}
              selectedCode={null}
              onSelect={() => undefined}
              multi={{ selectedCodes: pickedSellers.map((seller) => seller.code), onChange: pickSellers }}
            />
          </View>
        )}
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Cliente</Text>
          <Pressable style={styles.field} onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Escolher cliente">
            <Text style={[styles.fieldText, draft.customer === null && styles.fieldPlaceholder]}>{draft.customer === null ? "Todos os clientes" : titleCase(draft.customer.name)}</Text>
          </Pressable>
          {draft.customer !== null && (
            <Pressable onPress={() => setDraft({ ...draft, customer: null })} accessibilityRole="button" accessibilityLabel="Remover cliente do filtro" style={styles.inline}>
              <Text style={styles.clearText}>Remover cliente</Text>
            </Pressable>
          )}
        </View>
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
            setDraft(cleared());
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
