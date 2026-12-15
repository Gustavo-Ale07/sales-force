import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ConnectivityState } from "../connectivity/connectivity";
import type { CustomerRepository, ProductFilters, ProductListItem, ProductPageRequest, ProductRepository } from "../data/ports";
import { formatCount } from "../data/display-format";
import { colors, control, radius, spacing } from "../theme";
import { PagedListView } from "./paged-list-view";
import type { PricesOrigin } from "../data/prices-origin";
import type { ProductGroupTree } from "../data/group-cascade";
import { EMPTY_GROUP_TREE, ProductFiltersSheet, countActiveProductFilters, type PricingCustomer } from "./product-filters";
import { FilterButton } from "./filter-sheet";
import { ProductDetailSheet } from "./product-detail-sheet";
import { ProductCard, ProductRow, type ProductOrderActions, type ProductViewMode } from "./product-views";

export interface ProductBrowserProps {
  readonly products: ProductRepository;
  readonly onUnauthenticated: () => void;
  readonly connectivity?: ConnectivityState | undefined;
  /** Selection mode (Novo pedido): add button, quantity stepper and "already in the cart" state. Absent = consultation. */
  readonly actions?: ProductOrderActions | undefined;
  /** Screen title ("Catálogo"); omitted inside an order, where the order header already gives the context. */
  readonly title?: string | undefined;
  /** Order customer (selection mode): reloads the catalog of this customer's price table when it changes. */
  readonly customerCode?: number | undefined;
  /** Consultation (Catálogo): lets the Filtro pick the customer whose price table is shown, like the site. */
  readonly customers?: CustomerRepository | undefined;
}

/**
 * The one product browser: search, group/price filters, Grid/Lista toggle and the truthful count. Used by the
 * Catálogo tab (consultation) and by the product step of Novo pedido (selection), so both share the same rules.
 */
export function ProductBrowser({ products, onUnauthenticated, connectivity, actions, title, customerCode: orderCustomerCode, customers }: ProductBrowserProps) {
  const [pricingCustomer, setPricingCustomer] = useState<PricingCustomer | null>(null);
  const customerCode = orderCustomerCode ?? pricingCustomer?.code;
  const offlineSuffix = connectivity === "offline" ? " · dados salvos neste aparelho" : "";
  const [mode, setMode] = useState<ProductViewMode>("grid");
  const [filters, setFilters] = useState<ProductFilters>({});
  const [detail, setDetail] = useState<ProductListItem | null>(null);
  const [groups, setGroups] = useState<ProductGroupTree>(EMPTY_GROUP_TREE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [origin, setOrigin] = useState<PricesOrigin | null>(null);
  const active = countActiveProductFilters(filters) + (orderCustomerCode === undefined && pricingCustomer !== null ? 1 : 0);
  const canFilter = products.groupTree !== undefined;

  useEffect(() => {
    let current = true;
    void products.groupTree?.().then((found) => current && setGroups(found)).catch(() => undefined);
    return () => {
      current = false;
    };
  }, [products]);

  // Where the list prices come from; follows the order customer (his table).
  useEffect(() => {
    let current = true;
    void products.pricesOrigin?.(customerCode).then((found) => current && setOrigin(found)).catch(() => current && setOrigin(null));
    return () => {
      current = false;
    };
  }, [products, customerCode]);

  const extra = useMemo(() => ({ ...(countActiveProductFilters(filters) > 0 ? { filters } : {}), ...(customerCode === undefined ? {} : { customerCode }) }), [filters, customerCode]);
  const onSearchChange = useCallback(() => undefined, []);

  const header = (
    <View style={styles.toolbar}>
      <View style={styles.toolbarRow}>
        <View style={styles.toggle} accessibilityRole="radiogroup" accessibilityLabel="Visualização">
          {(["grid", "list"] as const).map((option) => (
            <Pressable
              key={option}
              style={[styles.toggleItem, mode === option && styles.toggleItemOn]}
              onPress={() => setMode(option)}
              accessibilityRole="radio"
              accessibilityState={{ checked: mode === option }}
              accessibilityLabel={option === "grid" ? "Grade" : "Lista"}
            >
              <Text style={[styles.toggleText, mode === option && styles.toggleTextOn]}>{option === "grid" ? "Grade" : "Lista"}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <ProductFiltersSheet
        visible={filtersOpen}
        filters={filters}
        tree={groups}
        {...(customers !== undefined && orderCustomerCode === undefined ? { pricing: { customers, onUnauthenticated, selected: pricingCustomer } } : {})}
        onApply={(next, customer) => {
          setFilters(next);
          if (customers !== undefined && orderCustomerCode === undefined) setPricingCustomer(customer);
          setFiltersOpen(false);
        }}
        onClose={() => setFiltersOpen(false)}
      />
    </View>
  );

  const renderItem = (product: ProductListItem) => {
    const quantity = actions?.quantityOf(product.code);
    return mode === "grid" ? (
      <View style={styles.cell}>
        <ProductCard product={product} quantity={quantity} actions={actions} onOpen={setDetail} />
      </View>
    ) : (
      <ProductRow product={product} quantity={quantity} actions={actions} onOpen={setDetail} />
    );
  };

  return (
    <>
    <PagedListView<ProductListItem, ProductPageRequest>
      load={(request) => products.list(request)}
      extra={extra}
      {...(canFilter ? { searchAside: <FilterButton count={active} onPress={() => setFiltersOpen(true)} /> } : {})}
      onSearchChange={onSearchChange}
      header={header}
      keyOf={(product) => String(product.code)}
      renderItem={renderItem}
      columns={mode === "grid" ? 2 : 1}
      {...(title !== undefined
        ? {
            title,
            describeCount: (total: number, searching: boolean) => {
              const noun = searching || active > 0 ? (total === 1 ? "resultado" : "resultados") : total === 1 ? "produto" : "produtos";
              return `${formatCount(total)} ${noun}${offlineSuffix}`;
            },
          }
        : {})}
      searchLabel="Buscar produto por descrição ou código"
      searchPlaceholder="Buscar"
      loadingText="Carregando catálogo..."
      emptyText="Nenhum produto disponível"
      {...(active > 0 ? { filteredEmptyText: "Nenhum produto com estes filtros." } : {})}
      noResultText={(text) => (active > 0 ? `Nenhum produto encontrado para “${text}” com estes filtros.` : `Nenhum produto encontrado para “${text}”.`)}
      noResultHint="Confira a descrição ou o código."
      onUnauthenticated={onUnauthenticated}
    />
    <ProductDetailSheet product={detail} origin={origin} onClose={() => setDetail(null)} />
    </>
  );
}

const styles = StyleSheet.create({
  toolbar: { gap: spacing.sm },
  toolbarRow: { flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "space-between" },
  tool: { minHeight: control.height, minWidth: 72, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  toolOn: { backgroundColor: colors.navy },
  toolText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  toolTextOn: { color: colors.onNavy },
  toggle: { flexDirection: "row", borderRadius: radius.md, borderWidth: 1, borderColor: colors.navy, overflow: "hidden" },
  toggleItem: { minHeight: 44, minWidth: 72, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  toggleItemOn: { backgroundColor: colors.navy },
  toggleText: { color: colors.navy, fontWeight: "700", fontSize: 14 },
  toggleTextOn: { color: colors.onNavy },
  cell: { flex: 1, maxWidth: "50%" },
});
