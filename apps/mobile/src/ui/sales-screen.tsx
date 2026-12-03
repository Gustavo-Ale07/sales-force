import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { CustomerRepository, OrderRepository, ProductRepository, PageRequest } from "../data/ports";
import { formatBrl } from "../lib/money";
import type { LocalOrdersPort } from "../offline/local-orders";
import { EMPTY_SALES_FILTERS, type SalesFilters, type SalesGroupFilter, type SalesRow, type SalesSummary } from "../offline/sales";
import { erpNumberOfDraft, isQuotationDraft, orderIdentity } from "../offline/order-number";
import { saleActions, saleBadge } from "../offline/sales-status";
import { colors, control, radius, spacing } from "../theme";
import { Icon } from "./icons";
import type { OrderPdfPort } from "../offline/order-pdf";
import { PagedListView } from "./paged-list-view";
import { CustomerOrderSeal, SaleBadgeView, describeSaleValue } from "./sale-parts";
import { SaleDetailScreen } from "./sale-detail-screen";
import { SalesFiltersSheet, countActiveSalesFilters } from "./sales-filters";
import { FilterButton } from "./filter-sheet";
import { formatDateTime } from "./sync-status";

/** One line under the customer: order number (or none yet), item count and the local creation date. */
/**
 * A sale the seller edits straight from the list: "Salvo no aparelho" and "Precisa de correção" open the wizard at the Summary.
 * Every other state (waiting, sent, error, conflict, price review) opens its detail, which explains it and offers the way out.
 */
export function isEditableSale(draft: SalesRow["draft"]): boolean {
  const label = saleBadge(draft).label;
  return (label === "Salvo no aparelho" || label === "Precisa de correção") && saleActions(draft).continue;
}

export function describeSaleMeta(draft: SalesRow["draft"]): string {
  const number = orderIdentity(erpNumberOfDraft(draft), isQuotationDraft(draft));
  return `${number} · ${draft.itemCount} ${draft.itemCount === 1 ? "item" : "itens"} · ${formatDateTime(draft.createdAt)}`;
}

const SaleRowView = memo(function SaleRowView({ row, onOpen, sellerName }: { row: SalesRow; onOpen: (localId: string, editable: boolean) => void; sellerName?: string | null }) {
  const { draft, value } = row;
  const editable = isEditableSale(draft);
  const saved = saleBadge(draft).label === "Salvo no aparelho";
  return (
    <Pressable
      style={[styles.row, saved && styles.rowSaved]}
      onPress={() => onOpen(draft.localId, editable)}
      // Long press always opens the detail (delete, duplicate, PDF) of a sale that a tap sends straight to editing.
      onLongPress={() => onOpen(draft.localId, false)}
      accessibilityRole="button"
      accessibilityLabel={`Venda de ${draft.customerName}, ${saleBadge(draft).label}. ${editable ? "Editar" : "Abrir detalhe"}`}
    >
      <View style={styles.rowTop}>
        <Text style={styles.customer} numberOfLines={1}>{draft.customerName}</Text>
        <Text style={styles.value}>{describeSaleValue(value)}</Text>
      </View>
      <Text style={styles.meta} numberOfLines={1}>{describeSaleMeta(draft)}</Text>
      {sellerName ? <Text style={styles.meta} numberOfLines={1}>Vendedor: {sellerName}</Text> : null}
      <View style={styles.rowBottom}>
        <SaleBadgeView status={draft.status} remoteId={draft.remoteId} lastError={draft.lastError} sendState={draft.sendState} sendCode={draft.sendCode} erpStage={draft.erpStage} />
        <CustomerOrderSeal draft={draft} />
        {value.partial && value.amount !== null && <Text style={styles.partial}>Valor parcial</Text>}
        {editable && <Text style={styles.edit}>Editar</Text>}
      </View>
      {draft.erpStage?.releaseLevel?.text ? <Text style={styles.meta}>{draft.erpStage.releaseLevel.text}</Text> : null}
    </Pressable>
  );
});

export interface SalesScreenProps {
  readonly localOrders: LocalOrdersPort;
  readonly customers: CustomerRepository;
  readonly products: ProductRepository;
  readonly syncStatus: SyncStatus;
  /** Online read of a sent order, for the read-only discount approval card (M-14). */
  readonly orders?: Pick<OrderRepository, "get">;
  /** Share-sheet PDF of an order; without it the action is hidden. */
  readonly orderPdf?: OrderPdfPort;
  readonly connectivity: ConnectivityState;
  readonly onUnauthenticated: () => void;
  readonly onNewSale: () => void;
  readonly onContinue: (localId: string) => void;
  readonly onDuplicate: (localId: string) => void;
  /** "Editar" on a sent order (EDIT-1), by the server order id. */
  readonly onEdit?: (orderId: string) => void;
  readonly onSyncNow: () => void;
  /** Changes whenever the seller taps the "Minhas vendas" segment: an open detail closes and the list shows again. */
  readonly resetSignal?: number;
  /** Changes when an order's number or stage was refreshed behind the list: the list reloads. */
  readonly refreshSignal?: number;
  /** Opens the read-only detail of this order once per `nonce` ("Ver pedido" after confirming). */
  readonly openRequest?: { readonly localId: string; readonly nonce: number } | null;
  /** Tells the shell whether a sale's detail is open (Android Back closes it first). */
  readonly onDetailChange?: (open: boolean) => void;
}

type SalesRequest = PageRequest & { readonly filters: SalesFilters; readonly tick: string };

const GROUPS: ReadonlyArray<{ key: SalesGroupFilter; label: string }> = [
  { key: "all", label: "Todos" },
  { key: "unsent", label: "Não enviados" },
  { key: "sent", label: "Enviados" },
];

function describeSummary(summary: SalesSummary | null, group: SalesGroupFilter): string {
  if (summary === null) return "";
  const count = group === "all" ? summary.counts.unsent + summary.counts.sent : group === "unsent" ? summary.counts.unsent : summary.counts.sent;
  const parts = [`${count} ${count === 1 ? "venda" : "vendas"}`];
  if (summary.amount !== null) {
    parts.push(`${formatBrl(summary.amount) ?? summary.amount}${summary.partial ? " (parcial)" : ""}`);
  }
  return parts.join(" · ");
}

/**
 * Central de Vendas: the seller's orders on this device, split into "Não enviados" (not yet accepted by the Force
 * backend) and "Enviados" (accepted by the Force backend — NOT the ERP). Everything is read from the local database,
 * so the whole screen works offline.
 */
export function SalesScreen({ localOrders, customers, products, orders, orderPdf, syncStatus, connectivity, onUnauthenticated, onNewSale, onContinue, onDuplicate, onEdit, onSyncNow, resetSignal = 0, refreshSignal = 0, openRequest = null, onDetailChange }: SalesScreenProps) {
  const [filters, setFilters] = useState<SalesFilters>({ group: "all", ...EMPTY_SALES_FILTERS });
  const [search, setSearch] = useState("");
  const [summary, setSummary] = useState<SalesSummary | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [opened, setOpened] = useState<{ id: string; signal: number } | null>(null);
  const openId = opened !== null && opened.signal === resetSignal ? opened.id : null;
  const setOpenId = useCallback((id: string | null) => setOpened(id === null ? null : { id, signal: resetSignal }), [resetSignal]);
  useEffect(() => {
    onDetailChange?.(openId !== null);
  }, [openId, onDetailChange]);
  const handledRequest = useRef<number | null>(null);
  useEffect(() => {
    if (openRequest === null || handledRequest.current === openRequest.nonce) return;
    handledRequest.current = openRequest.nonce;
    setOpenId(openRequest.localId);
  }, [openRequest, setOpenId]);
  const [changes, setChanges] = useState(0);
  const filtersKey = JSON.stringify(filters);
  // A manager's device holds the whole team's orders (owner 2026-12-03): the seller's name shows under each order, only when there is more than one seller.
  const [sellerNames, setSellerNames] = useState<ReadonlyMap<number, string>>(new Map());
  useEffect(() => {
    let alive = true;
    void customers.sellers?.().then((found) => {
      if (alive) setSellerNames(found.length > 1 ? new Map(found.map((seller) => [seller.code, seller.name ?? `Vendedor ${seller.code}`])) : new Map());
    }, () => undefined);
    return () => {
      alive = false;
    };
  }, [customers, changes]);
  // Any sync movement or local action refreshes the list and the counters without polling.
  const tick = `${changes}:${refreshSignal}:${syncStatus.phase}:${syncStatus.pending}:${syncStatus.needsAttention}:${syncStatus.lastSyncedAt ?? ""}:${syncStatus.dataRevision ?? 0}`;
  const active = countActiveSalesFilters(filters);

  useEffect(() => {
    let current = true;
    localOrders
      .summarizeSales(filters, search)
      .then((found) => current && setSummary(found))
      .catch(() => current && setSummary(null));
    return () => {
      current = false;
    };
    // `filters` is tracked through its serialized key so an equal object does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localOrders, filtersKey, search, tick]);

  const load = useCallback((request: SalesRequest) => localOrders.listSales(request.filters, request), [localOrders]);
  const extra = useMemo(() => ({ filters, tick }), [filters, tick]);
  const openSale = useCallback(
    (id: string, editable: boolean) => {
      if (editable) onContinue(id);
      else setOpenId(id);
    },
    [onContinue, setOpenId],
  );
  const changed = useCallback(() => setChanges((n) => n + 1), []);

  const selectGroup = (group: SalesGroupFilter) => setFilters((current) => (current.group === group ? current : { ...current, group, statuses: [], stages: [] }));

  const header = (
    <View style={styles.toolbar}>
      <View style={styles.tabs} accessibilityRole="tablist">
        {GROUPS.map(({ key, label }) => {
          const count = summary === null ? undefined : key === "all" ? summary.counts.unsent + summary.counts.sent : summary.counts[key];
          const selected = filters.group === key;
          return (
            <Pressable
              key={key}
              style={[styles.tab, selected && styles.tabOn]}
              onPress={() => selectGroup(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
            >
              <Text style={[styles.tabText, selected && styles.tabTextOn]}>{count === undefined ? label : `${label} (${count})`}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.summary} numberOfLines={1}>{describeSummary(summary, filters.group)}</Text>
      <SalesFiltersSheet
        visible={filtersOpen}
        filters={filters}
        customers={customers}
        products={products}
        onUnauthenticated={onUnauthenticated}
        onApply={(next) => {
          setFilters(next);
          setFiltersOpen(false);
        }}
        onClose={() => setFiltersOpen(false)}
      />
    </View>
  );

  const unsent = filters.group === "unsent";
  return (
    <View style={styles.flex}>
      <View style={styles.cta}>
        <Pressable style={styles.ctaButton} onPress={onNewSale} accessibilityRole="button" accessibilityLabel="Novo pedido">
          <Icon name="plus" color={colors.onNavy} size={20} />
          <Text style={styles.ctaText}>Novo pedido</Text>
        </Pressable>
      </View>
      <View style={[styles.flex, openId !== null && styles.hidden]}>
        <PagedListView<SalesRow, SalesRequest>
          load={load}
          extra={extra}
          searchAside={<FilterButton count={active} onPress={() => setFiltersOpen(true)} />}
          onSearchChange={setSearch}
          header={header}
          hideCount
          keyOf={(row) => row.draft.localId}
          renderItem={(row) => <SaleRowView row={row} onOpen={openSale} sellerName={row.draft.sellerCode == null ? null : (sellerNames.get(row.draft.sellerCode) ?? null)} />}
          searchLabel="Buscar venda"
          searchPlaceholder="Buscar"
          emptyText={filters.group === "all" ? "Nenhuma venda." : unsent ? "Nenhuma venda pendente." : "Nenhuma venda enviada ainda."}
          {...(active > 0 ? { filteredEmptyText: "Nenhuma venda encontrada com esses filtros." } : {})}
          noResultText={(text) => `Nenhuma venda encontrada para “${text}”.`}
          noResultHint="Confira o nome do cliente, o código ou o número do pedido."
          onUnauthenticated={onUnauthenticated}
        />
      </View>
      {openId !== null && (
        <SaleDetailScreen
          localId={openId}
          localOrders={localOrders}
          connectivity={connectivity}
          {...(orders !== undefined ? { orders } : {})}
          customers={customers}
          {...(orderPdf !== undefined ? { orderPdf } : {})}
          onBack={() => setOpenId(null)}
          onChanged={changed}
          onContinue={onContinue}
          onDuplicate={onDuplicate}
          {...(onEdit !== undefined ? { onEdit } : {})}
          onSyncNow={onSyncNow}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: "none" },
  cta: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  ctaButton: { minHeight: control.heightLarge, borderRadius: radius.md, backgroundColor: colors.red, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: spacing.sm },
  ctaText: { color: colors.onNavy, fontSize: 16, fontWeight: "800" },
  toolbar: { gap: spacing.sm },
  tabs: { flexDirection: "row", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, overflow: "hidden" },
  tab: { flex: 1, minHeight: control.height, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  tabOn: { backgroundColor: colors.navy },
  tabText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  tabTextOn: { color: colors.onNavy },
  toolbarRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  tool: { minHeight: control.height, paddingHorizontal: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  toolBadge: { minWidth: 18, height: 18, borderRadius: 9, backgroundColor: colors.red, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  toolBadgeText: { color: colors.onNavy, fontSize: 11, fontWeight: "800" },
  toolOn: { backgroundColor: colors.navy },
  toolText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  toolTextOn: { color: colors.onNavy },
  summary: { flex: 1, fontSize: 13, color: colors.textMuted },
  row: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.lg, gap: spacing.xs, marginBottom: spacing.md, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  rowSaved: { borderColor: colors.navy, borderWidth: 2 },
  edit: { marginLeft: "auto", color: colors.red, fontSize: 14, fontWeight: "800" },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: spacing.sm },
  customer: { flex: 1, fontSize: 16, fontWeight: "700", color: colors.text },
  value: { fontSize: 15, fontWeight: "700", color: colors.navy },
  meta: { fontSize: 13, color: colors.textMuted },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  partial: { fontSize: 12, color: colors.warning },
  attention: { fontSize: 13, color: colors.text },
});
