import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { SyncStatus } from "@salesforce/mobile-db";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { CustomerRepository, OrderRepository, ProductRepository, PageRequest } from "../data/ports";
import type { LocalOrdersPort } from "../offline/local-orders";
import { DEFAULT_SALES_FILTERS, type SalesFilters, type SalesRow } from "../offline/sales";
import type { DocumentTopRules } from "@salesforce/domain";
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
import { useOptionalAppModal } from "./app-modal";
import { countSalesServerFilters, type ServerFiltersPort } from "../data/server-filters";
import { describeProblem } from "../data/error-catalog";
import { formatDateTime } from "./sync-status";
import { ORDER_LIST_REFRESH_MS, useForeground, useInterval, type LiveOrdersPort } from "../offline/live-orders";
import { formatCount, titleCase } from "../data/display-format";
import { FIT_ONE_LINE } from "./fit-text";
import { OverlayPanel, Underlay } from "./overlay-layer";

/** One line under the customer: order number (or none yet), item count and the local creation date. */
/**
 * A sale the seller edits straight from the list: "Salvo no aparelho" and "Precisa de correção" open the wizard at the Summary.
 * Every other state (waiting, sent, error, conflict, price review) opens its detail, which explains it and offers the way out.
 */
export function isEditableSale(draft: SalesRow["draft"], seller = false): boolean {
  const label = saleBadge(draft).label;
  return (label === "Salvo no aparelho" || label === "Precisa de correção") && saleActions(draft, { seller }).continue;
}

export function describeSaleMeta(draft: SalesRow["draft"], tops?: DocumentTopRules | null): string {
  const number = orderIdentity(erpNumberOfDraft(draft), isQuotationDraft(draft, tops));
  const invoice = draft.erpStage?.invoiceNumber ?? null;
  return `${number}${invoice === null ? "" : ` · Nota ${invoice}`} · ${formatCount(draft.itemCount)} ${draft.itemCount === 1 ? "item" : "itens"} · ${formatDateTime(draft.createdAt)}`;
}

export const SaleRowView = memo(function SaleRowView({ row, onOpen, sellerName, tops, seller }: { row: SalesRow; onOpen: (localId: string, editable: boolean) => void; sellerName?: string | null; tops?: DocumentTopRules | null; seller?: boolean }) {
  const { draft, value } = row;
  const editable = isEditableSale(draft, seller === true);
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
        <Text style={styles.customer} numberOfLines={1}>{titleCase(draft.customerName)}</Text>
        <Text style={styles.value} {...FIT_ONE_LINE}>{describeSaleValue(value)}</Text>
        <Pressable
          style={styles.menuButton}
          onPress={() => onOpen(draft.localId, false)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Mais ações"
        >
          <Icon name="moreVertical" color={colors.navy} size={20} />
        </Pressable>
      </View>
      <Text style={styles.meta} numberOfLines={1}>{describeSaleMeta(draft, tops)}</Text>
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
  readonly enforceDiscountLimit?: boolean;
  readonly customers: CustomerRepository;
  readonly products: ProductRepository;
  readonly syncStatus: SyncStatus;
  /** Online read of a sent order, for the read-only discount approval card (M-14). */
  readonly orders?: Pick<OrderRepository, "get"> & Partial<Pick<OrderRepository, "getEntryConfiguration">>;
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
  /** RT-1: re-reads the orders from the server while the list or an order's detail is open (list every 30 s, detail every 15 s). Absent = no polling. */
  readonly live?: LiveOrdersPort;
  /** `false` while the editor / new order is on top: the open detail and the list stop following. Default true. */
  readonly active?: boolean;
  /** Empresa and Ordem de carga, answered by the server: offered only with internet. */
  readonly serverFilters?: ServerFiltersPort;
}

type SalesRequest = PageRequest & { readonly filters: SalesFilters; readonly serverIds?: (() => Promise<ReadonlySet<string>>) | null };

/**
 * Central de Vendas: the seller's orders on this device, split into "Não enviados" (not yet accepted by the Force
 * backend) and "Enviados" (accepted by the Force backend — NOT the ERP). Everything is read from the local database,
 * so the whole screen works offline.
 */
export function SalesScreen({ localOrders, customers, products, orders, orderPdf, syncStatus, connectivity, onUnauthenticated, onNewSale, onContinue, onDuplicate, onEdit, onSyncNow, resetSignal = 0, refreshSignal = 0, openRequest = null, onDetailChange, live, active = true, enforceDiscountLimit = true, serverFilters }: SalesScreenProps) {
  const foreground = useForeground();
  const [filters, setFilters] = useState<SalesFilters>({ group: "all", ...DEFAULT_SALES_FILTERS });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [operations, setOperations] = useState<readonly { code: number; name: string }[]>([]);
  useEffect(() => {
    if (!filtersOpen) return;
    let alive = true;
    void localOrders.topOptions?.().then((found) => alive && setOperations(found), () => undefined);
    return () => {
      alive = false;
    };
  }, [filtersOpen, localOrders]);
  const serverAvailable = connectivity !== "offline" && serverFilters !== undefined;
  const [companies, setCompanies] = useState<readonly { code: number; name: string }[]>([]);
  const modal = useOptionalAppModal();
  useEffect(() => {
    if (!filtersOpen || !serverAvailable) return;
    let alive = true;
    void serverFilters.orderOptions().then((found) => alive && setCompanies(found.companies), () => undefined);
    return () => {
      alive = false;
    };
  }, [filtersOpen, serverAvailable, serverFilters]);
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
  // The quote operations (kept on the device, so the list names each sale right offline too).
  const [tops, setTops] = useState<DocumentTopRules | null>(null);
  useEffect(() => {
    let alive = true;
    void orders?.getEntryConfiguration?.().then((config) => {
      if (alive) setTops(config.sales.orderTops);
    }, () => undefined);
    return () => {
      alive = false;
    };
  }, [orders, syncStatus.dataRevision]);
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
  // Any sync movement or local action re-reads the list quietly (rows, scroll, search and filters stay; no spinner).
  const tick = `${changes}:${refreshSignal}:${syncStatus.phase}:${syncStatus.pending}:${syncStatus.needsAttention}:${syncStatus.lastSyncedAt ?? ""}:${syncStatus.dataRevision ?? 0}`;
  // Offline a chosen Empresa / Ordem de carga is not applied (it never hides what the device has).
  const appliedServer = serverAvailable && countSalesServerFilters(filters.server ?? {}) > 0 ? (filters.server ?? null) : null;
  const activeFilters = countActiveSalesFilters(serverAvailable ? filters : { ...filters, server: {} });
  const dataRevision = syncStatus.dataRevision ?? 0;

  // RT-1: while the list is what the seller sees (foreground, online, not under the editor) the server's orders are read every 30 s.
  // One read at a time (the engine is single-flight), none offline, none while a detail is open (the detail follows its own order).
  useInterval(
    async () => {
      await live?.refreshOrders();
    },
    ORDER_LIST_REFRESH_MS,
    live !== undefined && active && foreground && connectivity !== "offline" && openId === null,
  );

  // The matching server ids are read once per chosen filter, not on every page or quiet re-read.
  const serverIds = useMemo(() => {
    let found: Promise<ReadonlySet<string>> | null = null;
    if (appliedServer === null || serverFilters === undefined) return null;
    return () =>
      (found ??= serverFilters.orderIds(appliedServer).catch((error: unknown) => {
        found = null;
        const problem = describeProblem(error);
        modal?.show({ variant: "error", title: problem.title, message: problem.message, details: problem.details, buttons: [{ label: "Fechar", role: "primary" }] });
        throw error;
      }));
  }, [appliedServer, serverFilters, modal]);
  const load = useCallback(
    async (request: SalesRequest) => localOrders.listSales(request.serverIds == null ? request.filters : { ...request.filters, serverIds: await request.serverIds() }, request),
    [localOrders],
  );
  const extra = useMemo(() => ({ filters, serverIds }), [filters, serverIds]);
  const openSale = useCallback(
    (id: string, editable: boolean) => {
      if (editable) onContinue(id);
      else setOpenId(id);
    },
    [onContinue, setOpenId],
  );
  const changed = useCallback(() => setChanges((n) => n + 1), []);

  const header = (
    <View style={styles.toolbar}>
      <SalesFiltersSheet
        visible={filtersOpen}
        filters={filters}
        customers={customers}
        products={products}
        operations={operations}
        {...(serverAvailable ? { companies } : {})}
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
      <Underlay covered={openId !== null}>
      <View style={styles.cta}>
        <Pressable style={styles.ctaButton} onPress={onNewSale} accessibilityRole="button" accessibilityLabel="Novo pedido">
          <Icon name="plus" color={colors.onNavy} size={20} />
          <Text style={styles.ctaText}>Novo pedido</Text>
        </Pressable>
      </View>
      <View style={styles.flex}>
        <PagedListView<SalesRow, SalesRequest>
          load={load}
          extra={extra}
          quietKey={tick}
          searchAside={<FilterButton count={activeFilters}onPress={() => setFiltersOpen(true)} />}
          header={header}
          hideCount
          keyOf={(row) => row.draft.localId}
          renderItem={(row) => <SaleRowView row={row} onOpen={openSale} seller={enforceDiscountLimit} tops={tops} sellerName={row.draft.sellerCode == null ? null : (sellerNames.get(row.draft.sellerCode) ?? null)} />}
          searchLabel="Buscar venda"
          searchPlaceholder="Buscar"
          emptyText={filters.group === "all" ? "Nenhuma venda." : unsent ? "Nenhuma venda pendente." : "Nenhuma venda enviada ainda."}
          {...(activeFilters - (unsent || filters.group === "sent" ? 1 : 0) > 0 ? { filteredEmptyText: "Nenhuma venda encontrada com esses filtros." } : {})}
          noResultText={(text) => `Nenhuma venda encontrada para “${text}”.`}
          noResultHint="Confira o nome do cliente, o código ou o número do pedido."
          onUnauthenticated={onUnauthenticated}
        />
      </View>
      </Underlay>
      {openId !== null && (
        <OverlayPanel>
        <SaleDetailScreen
          localId={openId}
          localOrders={localOrders}
          enforceDiscountLimit={enforceDiscountLimit}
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
          {...(live !== undefined ? { live } : {})}
          active={active}
          revision={dataRevision}
        />
        </OverlayPanel>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cta: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  ctaButton: { minHeight: control.heightLarge, borderRadius: radius.md, backgroundColor: colors.red, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: spacing.sm },
  ctaText: { color: colors.onNavy, fontSize: 16, fontWeight: "800" },
  toolbar: { gap: spacing.sm },
  row: { backgroundColor: colors.surface, borderRadius: radius.md, padding: spacing.lg, gap: spacing.xs, marginBottom: spacing.md, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  rowSaved: { borderColor: colors.navy, borderWidth: 2 },
  edit: { marginLeft: "auto", color: colors.red, fontSize: 14, fontWeight: "800" },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.sm },
  menuButton: { minWidth: 32, minHeight: 32, alignItems: "center", justifyContent: "center", marginRight: -spacing.xs },
  customer: { flex: 1, fontSize: 16, fontWeight: "700", color: colors.text },
  value: { flexShrink: 1, fontSize: 15, fontWeight: "700", color: colors.navy },
  meta: { fontSize: 13, color: colors.textMuted },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  partial: { fontSize: 12, color: colors.warning },
  attention: { fontSize: 13, color: colors.text },
});
