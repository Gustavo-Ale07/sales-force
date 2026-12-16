import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CUSTOMER_CARDS, cardCounts, cardMatches, customerCategories, customerFields, loadAllCustomers, type CustomerActivity, type CustomerActivityPort, type CustomerCardKey } from "./customer-cards";
import { EMPTY_FIELD_FILTER, applyFieldFilters, countFieldFilters, type FieldFilterState } from "./field-filter";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { DashboardPort } from "../data/dashboard";
import { showsImportKind } from "../phase1";
import { Icon } from "./icons";
import type { CustomerFilters, CustomerListItem, CustomerPageRequest, CustomerRepository, CustomerSellerOption } from "../data/ports";
import { formatCount, formatDocument, titleCase } from "../data/display-format";
import { canDiscardPending, describePendingBadge, hasNoSeller, isUnconfirmedCustomer } from "../data/pending-status";
import { colors, control, radius, spacing } from "../theme";
import { CustomerFiltersSheet, Sheet, countActiveFilters } from "./customer-filters";
import { FilterButton } from "./filter-sheet";
import { useOptionalAppModal } from "./app-modal";
import { countCustomerServerFilters, type CustomerServerFilters, type ServerFiltersPort } from "../data/server-filters";
import { describeProblem } from "../data/error-catalog";
import type { CustomerSharePort } from "../data/customer-share";
import { ShareIconButton } from "./customer-share";
import { PagedListView } from "./paged-list-view";
import { SELLER_CHANGE_MAX } from "../data/seller-change";

export function describeCustomerStatus(customer: Pick<CustomerListItem, "active" | "blocked"> & Pick<Partial<CustomerListItem>, "pending">): string | null {
  const pending = describePendingBadge(customer.pending);
  if (pending !== null) return pending;
  if (customer.blocked) return "Bloqueado";
  if (!customer.active) return "Inativo";
  return null;
}

const plain = (value: string): string => value.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Trade name equal to the legal name (ignoring case, accents and spacing): one line only. */
export function sameName(a: string, b: string): boolean {
  return plain(a) === plain(b);
}

function CustomerRow({ customer, onOpen, onDiscard, share, connectivity, showSeller, marked }: { customer: CustomerListItem; onOpen: (customer: CustomerListItem) => void; onDiscard?: (customer: CustomerListItem) => void; share?: CustomerSharePort; connectivity?: ConnectivityState; showSeller: boolean; marked?: boolean }) {
  const status = describeCustomerStatus(customer);
  const noSeller = hasNoSeller(customer);
  const refusal = customer.pending?.state === "rejected" ? (customer.pending.rejectionReason ?? "Cadastro recusado.") : null;
  const discardable = onDiscard !== undefined && canDiscardPending(customer.pending);
  return (
    <View style={styles.rowWrap}>
    <View style={styles.rowLine}>
    <Pressable
      style={[styles.row, styles.rowGrow, marked === true && styles.rowMarked]}
      onPress={() => onOpen(customer)}
      accessibilityRole="button"
      {...(marked === undefined ? {} : { accessibilityState: { selected: marked } })}
      accessibilityLabel={`${titleCase(customer.name)}${isUnconfirmedCustomer(customer) ? "" : `, código ${customer.code}`}${status !== null ? `, ${status}` : ""}${noSeller ? ", Sem vendedor" : ""}${marked === undefined ? ". Abrir ficha" : ""}`}
    >
      <View style={styles.nameLine}>
        <Text style={styles.name} numberOfLines={2}>{titleCase(customer.name)}</Text>
        {status !== null && <Text style={[styles.status, customer.blocked && customer.pending === undefined && styles.statusBlocked]}>{status}</Text>}
      </View>
      {customer.tradeName !== null && !sameName(customer.tradeName, customer.name) && <Text style={styles.meta} numberOfLines={1}>{titleCase(customer.tradeName)}</Text>}
      <Text style={styles.meta} numberOfLines={1}>{isUnconfirmedCustomer(customer) ? (customer.document !== null ? formatDocument(customer.document) : "") : `${customer.code}${customer.document !== null ? ` · ${formatDocument(customer.document)}` : ""}`}</Text>
      {noSeller && <Text style={styles.noSeller}>Sem vendedor</Text>}
      {refusal !== null && <Text style={styles.refusal}>{refusal}</Text>}
      {showSeller && customer.sellerName !== null && <Text style={styles.seller} numberOfLines={1}>{`Vendedor: ${customer.sellerName}`}</Text>}
    </Pressable>
    {share !== undefined && !isUnconfirmedCustomer(customer) && !noSeller && <ShareIconButton customerCode={customer.code} port={share} {...(connectivity === undefined ? {} : { connectivity })} />}
    </View>
    {discardable && (
      <Pressable style={styles.discard} onPress={() => onDiscard(customer)} accessibilityRole="button" accessibilityLabel={`Descartar ${titleCase(customer.name)}`}>
        <Text style={styles.discardText}>Descartar</Text>
      </Pressable>
    )}
    </View>
  );
}

export interface CustomersScreenProps {
  readonly customers: CustomerRepository;
  readonly onUnauthenticated: () => void;
  readonly connectivity?: ConnectivityState;
  /** Opens the customer sheet (ficha). */
  readonly onOpen?: (customer: CustomerListItem) => void;
  /** "Novo cliente": offered only while customer creation is released on this installation. Absent = no button. */
  readonly onCreate?: () => void;
  /** "Importar planilha" / "Importar clientes" (spreadsheet, online). Absent = no buttons. */
  readonly onImport?: (kind: "order_items" | "customers") => void;
  /** Discards a refused (or seller-less) registration kept on this device, straight from its row. Absent = no button. */
  readonly onDiscardPending?: (customer: CustomerListItem) => void;
  /** The site's "Carteira de clientes" counters above the list, read online. Absent = no counters. */
  readonly dashboard?: DashboardPort;
  /** "Enviar para o cliente" (paper plane on each row), online. Absent = no icon. */
  readonly customerShare?: CustomerSharePort;
  /** The "Vendedor" line on each card: only for who sees the team (manager, administrator). */
  readonly showSeller?: boolean;
  /** Seller only: opens "Carteira". Absent = no entry. */
  readonly onOpenPortfolio?: () => void;
  /** Manager / administrator: "Selecionar" in the menu, then "Trocar vendedor" for the marked customers (at most `SELLER_CHANGE_MAX`). Online only. */
  readonly onChangeSeller?: (customers: readonly { readonly code: number; readonly name: string }[]) => void;
  /** Last sale per customer, from the orders on the device: turns on the cards above the list. Absent = no cards. */
  readonly activity?: CustomerActivityPort;
  /** Injectable clock (São Paulo days are taken from it). */
  readonly clock?: () => Date;
  /** Situação, Vendas and Grupo, answered by the server: offered only with internet. */
  readonly serverFilters?: ServerFiltersPort;
}

const noopOpen = () => undefined;
const systemClock = () => new Date();

type CustomerListRequest = CustomerPageRequest & { readonly card?: CustomerCardKey | null; readonly fields?: FieldFilterState; readonly activity?: CustomerActivity; readonly serverCodes?: (() => Promise<ReadonlySet<number>>) | null };

/**
 * Customer portfolio (scoped by the server), searchable and filterable offline from the device cache, with an
 * alphabetical index when the repository can compute it locally. Whether this is "the seller's own portfolio" depends
 * on the installation configuration the app does not know, so the title never claims it.
 */
export function CustomersScreen({ customers, onUnauthenticated, connectivity, onOpen = noopOpen, onCreate, onImport, onDiscardPending, customerShare, showSeller = false, onChangeSeller, onOpenPortfolio, activity: activityPort, clock = systemClock, serverFilters }: CustomersScreenProps) {
  const online = connectivity !== "offline";
  const offlineSuffix = connectivity === "offline" ? " · dados salvos neste aparelho" : "";
  const [filters, setFilters] = useState<CustomerFilters>({});
  const [sellers, setSellers] = useState<readonly CustomerSellerOption[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [card, setCard] = useState<CustomerCardKey | null>(null);
  const [fields, setFields] = useState<FieldFilterState>(EMPTY_FIELD_FILTER);
  const [activity, setActivity] = useState<CustomerActivity>(new Map());
  const [everyone, setEveryone] = useState<readonly CustomerListItem[]>([]);
  const [server, setServer] = useState<CustomerServerFilters>({});
  const [serverOptions, setServerOptions] = useState<{ readonly groups: readonly { code: number; name: string }[]; readonly showsOverdue: boolean }>({ groups: [], showsOverdue: false });
  const modal = useOptionalAppModal();
  const serverAvailable = online && serverFilters !== undefined;
  // Offline a chosen server filter is not applied (it never hides what the device has).
  const appliedServer = serverAvailable && countCustomerServerFilters(server) > 0 ? server : null;
  const activeFilters = countActiveFilters(filters) + countFieldFilters(fields) + (appliedServer === null ? 0 : countCustomerServerFilters(appliedServer));
  useEffect(() => {
    if (!filtersOpen || !serverAvailable) return;
    let current = true;
    void serverFilters.customerOptions().then((found) => current && setServerOptions(found), () => undefined);
    return () => {
      current = false;
    };
  }, [filtersOpen, serverAvailable, serverFilters]);
  // The matching codes are read once per chosen filter, not on every page.
  const serverCodes = useMemo(() => {
    let found: Promise<ReadonlySet<number>> | null = null;
    if (appliedServer === null || serverFilters === undefined) return null;
    return () =>
      (found ??= serverFilters.customerCodes(appliedServer).catch((error: unknown) => {
        found = null;
        const problem = describeProblem(error);
        modal?.show({ variant: "error", title: problem.title, message: problem.message, details: problem.details, buttons: [{ label: "Fechar", role: "primary" }] });
        throw error;
      }));
  }, [appliedServer, serverFilters, modal]);
  const defs = useMemo(() => customerFields(activity), [activity]);
  const categories = useMemo(() => customerCategories(everyone, defs), [everyone, defs]);
  const counts = useMemo(() => cardCounts(everyone, activity, clock()), [everyone, activity, clock]);
  useEffect(() => {
    if (activityPort === undefined) return;
    let current = true;
    void Promise.all([activityPort.load(), loadAllCustomers(customers, "", undefined)]).then(
      ([loaded, all]) => {
        if (!current) return;
        setActivity(loaded);
        setEveryone(all);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [activityPort, customers]);
  const importKinds = (["order_items", "customers"] as const).filter(showsImportKind);
  const canSelect = onChangeSeller !== undefined && online;
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlyMap<number, string>>(new Map());
  const toggle = (customer: CustomerListItem) =>
    setSelected((current) => {
      const next = new Map(current);
      if (next.has(customer.code)) next.delete(customer.code);
      else if (next.size < SELLER_CHANGE_MAX) next.set(customer.code, customer.name);
      return next;
    });
  const canImport = onImport !== undefined && online && importKinds.length > 0;
  const hasMenu = canImport || canSelect;

  useEffect(() => {
    let current = true;
    void customers.sellers?.().then((found) => current && setSellers(found)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [customers]);

  const extra = useMemo(() => ({ filters, startAt: 0, card, fields, activity, serverCodes }), [filters, card, fields, activity, serverCodes]);
  // Cards and field filters run on the device over the whole list (not columns of the cache query); without them the repository pages as before.
  const load = useCallback(
    async (request: CustomerListRequest) => {
      const deviceSide = request.serverCodes != null || request.card != null || (request.fields !== undefined && countFieldFilters(request.fields) > 0);
      if (!deviceSide) return customers.list(request);
      const last = request.activity ?? new Map<number, string>();
      const codes = request.serverCodes == null ? null : await request.serverCodes();
      const listed = await loadAllCustomers(customers, request.search, request.filters);
      const all = codes === null ? listed : listed.filter((customer) => codes.has(customer.code));
      const now = clock();
      const byCard = request.card == null ? all : all.filter((customer) => cardMatches(request.card as CustomerCardKey, last.get(customer.code), now));
      const shaped = request.fields === undefined ? byCard : applyFieldFilters(byCard, customerFields(last), request.fields);
      const from = (request.page - 1) * request.pageSize;
      return { items: shaped.slice(from, from + request.pageSize), page: request.page, pageSize: request.pageSize, total: shaped.length };
    },
    [customers, clock],
  );

  const header = (
    <View style={styles.toolbar}>
      {activityPort !== undefined && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>
          {CUSTOMER_CARDS.map(({ key, label }) => (
            <Pressable
              key={key}
              style={[styles.card, card === key && styles.cardOn]}
              onPress={() => setCard(card === key ? null : key)}
              accessibilityRole="button"
              accessibilityState={{ selected: card === key }}
              accessibilityLabel={`${label}: ${counts[key]}`}
            >
              <Text style={[styles.cardCount, card === key && styles.cardTextOn]}>{formatCount(counts[key])}</Text>
              <Text style={[styles.cardLabel, card === key && styles.cardTextOn]} numberOfLines={2}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}
      <CustomerFiltersSheet
        visible={filtersOpen}
        filters={filters}
        sellers={sellers}
        fieldFilter={{ defs, categories, state: fields }}
        {...(serverAvailable ? { serverFilter: { state: server, groups: serverOptions.groups, showsOverdue: serverOptions.showsOverdue } } : {})}
        onApply={(next, nextFields, nextServer) => {
          setFilters(next);
          if (nextServer !== undefined) setServer(nextServer);
          if (nextFields !== undefined) setFields(nextFields);
          setFiltersOpen(false);
        }}
        onClose={() => setFiltersOpen(false)}
      />
      <Sheet visible={menuOpen} onClose={() => setMenuOpen(false)} title="Mais ações">
        {importKinds.includes("order_items") && (
          <Pressable
            style={styles.menuItem}
            onPress={() => {
              setMenuOpen(false);
              onImport?.("order_items");
            }}
            accessibilityRole="button"
            accessibilityLabel="Importar planilha"
          >
            <Text style={styles.menuItemText}>Importar planilha</Text>
          </Pressable>
        )}
        {canSelect && (
          <Pressable
            style={styles.menuItem}
            onPress={() => {
              setMenuOpen(false);
              setSelecting(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Selecionar"
          >
            <Text style={styles.menuItemText}>Selecionar</Text>
          </Pressable>
        )}
      </Sheet>
      {onOpenPortfolio !== undefined && (
        <Pressable style={styles.portfolio} onPress={onOpenPortfolio} accessibilityRole="button" accessibilityLabel="Carteira">
          <Icon name="management" color={colors.navy} size={20} />
          <Text style={styles.portfolioText}>Carteira</Text>
          <Icon name="arrow" color={colors.navy} size={18} />
        </Pressable>
      )}
      {selecting && (
        <View style={styles.actions}>
          <Pressable
            style={[styles.primaryAction, selected.size === 0 && styles.disabledAction]}
            disabled={selected.size === 0}
            onPress={() => onChangeSeller?.([...selected].map(([code, name]) => ({ code, name })))}
            accessibilityRole="button"
            accessibilityLabel="Trocar vendedor"
            accessibilityState={{ disabled: selected.size === 0 }}
          >
            <Text style={styles.primaryActionText}>{`Trocar vendedor (${selected.size})`}</Text>
          </Pressable>
          <Pressable
            style={styles.menuItem}
            onPress={() => {
              setSelecting(false);
              setSelected(new Map());
            }}
            accessibilityRole="button"
            accessibilityLabel="Cancelar seleção"
          >
            <Text style={styles.menuItemText}>Cancelar</Text>
          </Pressable>
        </View>
      )}
    </View>
  );

  const titleActions =
    onCreate !== undefined || hasMenu ? (
      <View style={styles.actions}>
        {onCreate !== undefined && (
          <Pressable style={styles.createPill} onPress={onCreate} accessibilityRole="button" accessibilityLabel="Novo cliente">
            <Icon name="plus" color={colors.onNavy} size={18} />
            <Text style={styles.createText} numberOfLines={1}>Novo cliente</Text>
          </Pressable>
        )}
        {hasMenu && (
          <Pressable style={styles.menuButton} onPress={() => setMenuOpen(true)} accessibilityRole="button" accessibilityLabel="Mais ações">
            <Icon name="more" color={colors.navy} size={24} />
          </Pressable>
        )}
      </View>
    ) : undefined;

  return (
    <PagedListView<CustomerListItem, CustomerListRequest>
      load={load}
      extra={extra}
      searchAside={<FilterButton count={activeFilters} onPress={() => setFiltersOpen(true)} />}
      {...(titleActions !== undefined ? { titleAction: titleActions } : {})}
      header={header}
      keyOf={(customer) => String(customer.code)}
      extraData={selected}
      renderItem={(customer) => <CustomerRow customer={customer} onOpen={selecting ? toggle : onOpen} showSeller={showSeller} {...(selecting ? { marked: selected.has(customer.code) } : {})}{...(customerShare !== undefined ? { share: customerShare } : {})} {...(connectivity !== undefined ? { connectivity } : {})} {...(onDiscardPending !== undefined ? { onDiscard: onDiscardPending } : {})} />}
      title="Clientes"
      describeCount={(total) => `${formatCount(total)} ${total === 1 ? "cliente" : "clientes"}${offlineSuffix}`}
      searchLabel="Buscar cliente"
      searchPlaceholder="Buscar"
      loadingText="Carregando clientes..."
      emptyText="Nenhum cliente disponível"
      {...(activeFilters > 0 ? { filteredEmptyText: "Nenhum cliente com estes filtros." } : {})}
      noResultText={(text) => (activeFilters > 0 ? `Nenhum cliente encontrado para “${text}” com estes filtros.` : `Nenhum cliente encontrado para “${text}”.`)}
      onUnauthenticated={onUnauthenticated}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: 2,
    minHeight: 56,
  },
  rowLine: { flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: colors.surface, borderRadius: radius.md, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  rowGrow: { flex: 1 },
  rowMarked: { borderWidth: 2, borderColor: colors.navy },
  rowWrap: { marginBottom: spacing.md },
  refusal: { fontSize: 12, fontWeight: "700", color: colors.red },
  discard: { minHeight: 44, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.red, borderRadius: radius.md, marginTop: spacing.xs, backgroundColor: colors.surface },
  discardText: { color: colors.red, fontWeight: "700", fontSize: 14 },
  nameLine: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: spacing.sm },
  name: { flex: 1, fontSize: 16, fontWeight: "700", color: colors.text },
  meta: { fontSize: 13, color: colors.textMuted },
  noSeller: { fontSize: 12, fontWeight: "700", color: colors.warning },
  seller: { fontSize: 12, color: colors.textMuted, opacity: 0.85 },
  status: { fontSize: 12, fontWeight: "700", color: colors.warning },
  statusBlocked: { color: colors.red },
  toolbar: { gap: spacing.sm },
  cards: { gap: spacing.sm },
  card: { width: 132, minHeight: 72, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, padding: spacing.sm, justifyContent: "space-between" },
  cardOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  cardCount: { fontSize: 20, fontWeight: "800", color: colors.navy },
  cardLabel: { fontSize: 12, fontWeight: "600", color: colors.textMuted },
  cardTextOn: { color: colors.onNavy },
  portfolio: { minHeight: control.height, flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  portfolioText: { flex: 1, color: colors.navy, fontWeight: "700", fontSize: 14 },
  actions: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flexShrink: 0 },
  createPill: { height: control.height, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: spacing.xs, paddingHorizontal: spacing.lg, borderRadius: radius.pill, backgroundColor: colors.red },
  createText: { color: colors.onNavy, fontWeight: "800", fontSize: 14 },
  menuButton: { width: control.height, height: control.height, alignItems: "center", justifyContent: "center" },
  menuItem: { minHeight: control.heightLarge, justifyContent: "center", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, paddingHorizontal: spacing.lg },
  menuItemText: { color: colors.navy, fontWeight: "700", fontSize: 15 },
  primaryAction: { minHeight: control.height, borderRadius: radius.md, backgroundColor: colors.red, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  disabledAction: { opacity: 0.5 },
  primaryActionText: { color: colors.onNavy, fontWeight: "800", fontSize: 15 },
});
