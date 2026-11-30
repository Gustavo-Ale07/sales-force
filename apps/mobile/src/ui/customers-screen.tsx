import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { DashboardIndicators, DashboardPort } from "../data/dashboard";
import type { CustomerFilters, CustomerLetter, CustomerListItem, CustomerPageRequest, CustomerRepository, CustomerSellerOption } from "../data/ports";
import { formatDocument, titleCase } from "../data/display-format";
import { canDiscardPending, describePendingBadge, hasNoSeller, isUnconfirmedCustomer } from "../data/pending-status";
import { colors, control, radius, spacing } from "../theme";
import { CustomerFiltersSheet, CustomerIndexSheet, FilterChips, countActiveFilters } from "./customer-filters";
import type { CustomerSharePort } from "../data/customer-share";
import { ShareIconButton } from "./customer-share";
import { PagedListView } from "./paged-list-view";

export function describeCustomerStatus(customer: Pick<CustomerListItem, "active" | "blocked"> & Pick<Partial<CustomerListItem>, "pending">): string | null {
  const pending = describePendingBadge(customer.pending);
  if (pending !== null) return pending;
  if (customer.blocked) return "Bloqueado";
  if (!customer.active) return "Inativo";
  return null;
}

function CustomerRow({ customer, onOpen, onDiscard, share, connectivity }: { customer: CustomerListItem; onOpen: (customer: CustomerListItem) => void; onDiscard?: (customer: CustomerListItem) => void; share?: CustomerSharePort; connectivity?: ConnectivityState }) {
  const status = describeCustomerStatus(customer);
  const noSeller = hasNoSeller(customer);
  const refusal = customer.pending?.state === "rejected" ? (customer.pending.rejectionReason ?? "Cadastro recusado.") : null;
  const discardable = onDiscard !== undefined && canDiscardPending(customer.pending);
  return (
    <View style={styles.rowWrap}>
    <View style={styles.rowLine}>
    <Pressable
      style={[styles.row, styles.rowGrow]}
      onPress={() => onOpen(customer)}
      accessibilityRole="button"
      accessibilityLabel={`${titleCase(customer.name)}${isUnconfirmedCustomer(customer) ? "" : `, código ${customer.code}`}${status !== null ? `, ${status}` : ""}${noSeller ? ", Sem vendedor" : ""}. Abrir ficha`}
    >
      <View style={styles.nameLine}>
        <Text style={styles.name} numberOfLines={2}>{titleCase(customer.name)}</Text>
        {status !== null && <Text style={[styles.status, customer.blocked && customer.pending === undefined && styles.statusBlocked]}>{status}</Text>}
      </View>
      {customer.tradeName !== null && customer.tradeName !== customer.name && <Text style={styles.meta} numberOfLines={1}>{titleCase(customer.tradeName)}</Text>}
      <Text style={styles.meta} numberOfLines={1}>{isUnconfirmedCustomer(customer) ? (customer.document !== null ? formatDocument(customer.document) : "") : `Código ${customer.code}${customer.document !== null ? ` · ${formatDocument(customer.document)}` : ""}`}</Text>
      {noSeller && <Text style={styles.noSeller}>Sem vendedor</Text>}
      {refusal !== null && <Text style={styles.refusal}>{refusal}</Text>}
      {customer.sellerName !== null && <Text style={styles.seller} numberOfLines={1}>{`Vendedor: ${customer.sellerName}`}</Text>}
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
  /** "Importar itens" / "Importar clientes" (spreadsheet, online). Absent = no buttons. */
  readonly onImport?: (kind: "order_items" | "customers") => void;
  /** Discards a refused (or seller-less) registration kept on this device, straight from its row. Absent = no button. */
  readonly onDiscardPending?: (customer: CustomerListItem) => void;
  /** The site's "Carteira de clientes" counters above the list, read online. Absent = no counters. */
  readonly dashboard?: DashboardPort;
  /** "Enviar para o cliente" (paper plane on each row), online. Absent = no icon. */
  readonly customerShare?: CustomerSharePort;
}

const noopOpen = () => undefined;

/**
 * Customer portfolio (scoped by the server), searchable and filterable offline from the device cache, with an
 * alphabetical index when the repository can compute it locally. Whether this is "the seller's own portfolio" depends
 * on the installation configuration the app does not know, so the title never claims it.
 */
export function CustomersScreen({ customers, onUnauthenticated, connectivity, onOpen = noopOpen, onCreate, onImport, onDiscardPending, dashboard, customerShare }: CustomersScreenProps) {
  const [portfolio, setPortfolio] = useState<DashboardIndicators["portfolio"]>([]);
  const online = connectivity !== "offline";
  useEffect(() => {
    if (!online || dashboard === undefined) return;
    let current = true;
    dashboard
      .load()
      .then((found) => current && setPortfolio(found.portfolio))
      .catch(() => undefined); // Informational: the list works without the counters.
    return () => {
      current = false;
    };
  }, [dashboard, online]);
  const offlineSuffix = connectivity === "offline" ? " · dados salvos neste aparelho" : "";
  const [filters, setFilters] = useState<CustomerFilters>({});
  const [startAt, setStartAt] = useState(0);
  const [search, setSearch] = useState("");
  const [letters, setLetters] = useState<readonly CustomerLetter[]>([]);
  const [sellers, setSellers] = useState<readonly CustomerSellerOption[]>([]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const filtersKey = JSON.stringify(filters);
  const activeFilters = countActiveFilters(filters);

  useEffect(() => {
    let current = true;
    void customers.sellers?.().then((found) => current && setSellers(found)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [customers]);

  useEffect(() => {
    if (customers.letters === undefined) return;
    let current = true;
    customers
      .letters({ search, filters })
      .then((found) => current && setLetters(found))
      .catch(() => current && setLetters([]));
    return () => {
      current = false;
    };
    // `filters` is tracked through its serialized key so an equal object does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, search, filtersKey]);

  const onSearchChange = useCallback((next: string) => {
    setSearch(next);
    setStartAt(0);
  }, []);
  const changeFilters = (next: CustomerFilters) => {
    setFilters(next);
    setStartAt(0);
  };
  const extra = useMemo(() => ({ filters, startAt }), [filters, startAt]);
  const letterTotal = letters.reduce((sum, entry) => sum + entry.count, 0);
  const canIndex = customers.letters !== undefined && letters.length > 0;

  const header = (
    <View style={styles.toolbar}>
      {onCreate !== undefined && (
        <Pressable style={styles.primaryAction} onPress={onCreate} accessibilityRole="button" accessibilityLabel="Novo cliente">
          <Text style={styles.primaryActionText}>Novo cliente</Text>
        </Pressable>
      )}
      <View style={styles.toolbarRow}>
        <Pressable
          style={[styles.tool, activeFilters > 0 && styles.toolOn]}
          onPress={() => setFiltersOpen(true)}
          accessibilityRole="button"
          accessibilityLabel={activeFilters > 0 ? `Filtros, ${activeFilters} ativo(s)` : "Filtros"}
        >
          <Text style={[styles.toolText, activeFilters > 0 && styles.toolTextOn]}>{activeFilters > 0 ? `Filtros (${activeFilters})` : "Filtros"}</Text>
        </Pressable>
        {canIndex && (
          <Pressable style={styles.tool} onPress={() => setIndexOpen(true)} accessibilityRole="button" accessibilityLabel="Índice alfabético">
            <Text style={styles.toolText}>A–Z</Text>
          </Pressable>
        )}
        {onImport !== undefined && online && (
          <>
            <Pressable style={styles.tool} onPress={() => onImport("order_items")} accessibilityRole="button" accessibilityLabel="Importar itens">
              <Text style={styles.toolText}>Importar itens</Text>
            </Pressable>
            <Pressable style={styles.tool} onPress={() => onImport("customers")} accessibilityRole="button" accessibilityLabel="Importar clientes">
              <Text style={styles.toolText}>Importar clientes</Text>
            </Pressable>
          </>
        )}
      </View>
      {portfolio.length > 0 && (
        <View style={styles.indicators} accessibilityRole="summary">
          {portfolio.map((item) => (
            <Text key={item.key} style={styles.indicator} accessibilityLabel={`${item.label}: ${item.value ?? "indisponível"}`}>{`${item.label}: ${item.value ?? "—"}`}</Text>
          ))}
        </View>
      )}
      <FilterChips filters={filters} sellers={sellers} onChange={changeFilters} />
      {startAt > 0 && (
        <Pressable style={styles.jump} onPress={() => setStartAt(0)} accessibilityRole="button" accessibilityLabel="Voltar ao início da lista">
          <Text style={styles.jumpText}>{`Começando em “${letters.find((entry) => entry.offset === startAt)?.letter ?? "…"}” · Voltar ao início`}</Text>
        </Pressable>
      )}
      <CustomerFiltersSheet
        visible={filtersOpen}
        filters={filters}
        sellers={sellers}
        onApply={(next) => {
          changeFilters(next);
          setFiltersOpen(false);
        }}
        onClose={() => setFiltersOpen(false)}
      />
      <CustomerIndexSheet
        visible={indexOpen}
        letters={letters}
        activeOffset={startAt}
        onPick={(entry) => {
          setStartAt(entry === null ? 0 : entry.offset);
          setIndexOpen(false);
        }}
        onClose={() => setIndexOpen(false)}
      />
    </View>
  );

  return (
    <PagedListView<CustomerListItem, CustomerPageRequest>
      load={(request) => customers.list(request)}
      extra={extra}
      onSearchChange={onSearchChange}
      header={header}
      keyOf={(customer) => String(customer.code)}
      renderItem={(customer) => <CustomerRow customer={customer} onOpen={onOpen} {...(customerShare !== undefined ? { share: customerShare } : {})} {...(connectivity !== undefined ? { connectivity } : {})} {...(onDiscardPending !== undefined ? { onDiscard: onDiscardPending } : {})} />}
      title="Clientes"
      describeCount={(total, searching) => {
        const shown = startAt > 0 && letterTotal > 0 ? letterTotal : total;
        const noun = searching || activeFilters > 0 ? (shown === 1 ? "resultado" : "resultados") : shown === 1 ? "cliente" : "clientes";
        return `${shown} ${noun}${offlineSuffix}`;
      }}
      searchLabel="Buscar cliente"
      searchPlaceholder="Buscar por nome, código ou documento"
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
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    marginBottom: spacing.xs + 2,
    gap: 1,
    minHeight: 56,
  },
  rowLine: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  rowGrow: { flex: 1 },
  rowWrap: { marginBottom: spacing.xs + 2 },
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
  indicators: { gap: 2 },
  indicator: { fontSize: 13, color: colors.textMuted, fontWeight: "600" },
  toolbarRow: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  tool: { minHeight: control.height, minWidth: 72, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  jump: { minHeight: 44, justifyContent: "center" },
  jumpText: { color: colors.navy, fontSize: 13, fontWeight: "700" },
  toolOn: { backgroundColor: colors.navy },
  primaryAction: { minHeight: 50, borderRadius: radius.md, backgroundColor: colors.red, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  primaryActionText: { color: colors.onNavy, fontWeight: "800", fontSize: 16 },
  toolText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  toolTextOn: { color: colors.onNavy },
});
