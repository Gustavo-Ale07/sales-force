import { useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ManagementFigures, ManagementMonth, ManagementSellerRow } from "@salesforce/contracts";
import type { ManagementArea, ManagementFilter, ManagementPort } from "../data/management";
import { colors, control, dataColors, fontSize, radius, spacing } from "../theme";
import { FilterButton, MultiFilterSheet, type FilterSelection } from "./filter-sheet";
import { FIT_ONE_LINE } from "./fit-text";
import { moneyText, percentText } from "./goals-screen";
import { Icon } from "./icons";
import { ManagementCommissionTab } from "./management-commission-tab";
import { ManagementCustomersTab } from "./management-customers-tab";
import { ManagementDetailScreen, type HeldOrders, type ManagementDetailRequest, type OpenedOrder } from "./management-detail-screen";
import type { ManagementLookup } from "./management-lookup-field";
import { ManagementOutlookCards } from "./management-outlook";
import { ManagementProductsTab, type ProductsChoice } from "./management-products-tab";
import { ManagementSimulatorTab } from "./management-simulator-tab";
import { goalAttainmentPercent } from "@salesforce/domain";
import { TipTarget, ChartDismissArea, type ChartInsight, type TooltipRow } from "./chart-tooltip";
import { sellerSalesInsight } from "./management-insight";
import { EmptyData, Kpi, KpiRow, OpenCardContext, RemoteView, barWidth, monthName, monthOptionLabel, parts, previousMonth, signedMoneyText, useBackStep, type CardTarget } from "./management-parts";
import { ManagementRegionsTab } from "./management-regions-tab";
import { attainedColor } from "./management-screen-colors";
import { BoundedList, ListPositionContext, useScreenScroll } from "./management-scroll";
import { ManagementSellersTab } from "./management-sellers-tab";
import { OrderReadonlyScreen, type OrderReader } from "./order-readonly-screen";
import { OverlayPanel, Underlay } from "./overlay-layer";
import { SearchSelectField } from "./search-field";
import { useRemote } from "./use-remote";

export interface ManagementScreenProps {
  readonly management: ManagementPort;
  readonly onUnauthenticated: () => void;
  /** Online read of an order the device does not hold (read-only view). */
  readonly orders?: OrderReader;
  /** Device copies of the orders; with `renderOrder`, a held order opens with the app's own order detail. */
  readonly localOrders?: HeldOrders;
  readonly renderOrder?: (localId: string, onBack: () => void) => ReactNode;
  /** Customer and product search of "Produtos" and "Simulador". */
  readonly lookup?: ManagementLookup;
  /** Server id of an order to open the simulator with (asked from the order's commission block). */
  readonly simulateOrderId?: string | null;
  readonly onSimulateConsumed?: () => void;
  /** Opens on "Regiões" (the map asked for by the owner view). */
  readonly openRegions?: boolean;
  readonly onRegionsConsumed?: () => void;
}

/** "2026-11-30" -> "30/11" (string slicing: a calendar date never goes through a time zone). */
export function dayMonth(date: string): string {
  return `${date.slice(8, 10)}/${date.slice(5, 7)}`;
}

const TABS = [
  ["month", "Mês"],
  ["customers", "Clientes"],
  ["sellers", "Representantes"],
  ["regions", "Regiões"],
  ["commission", "Comissão"],
  ["products", "Produtos"],
  ["simulator", "Simulador"],
] as const;
type Tab = (typeof TABS)[number][0];

const LEGEND = [
  ["Faturado", dataColors.navy],
  ["Na empresa", dataColors.navyLight],
  ["Falta", dataColors.track],
] as const;

function MonthCard({ month, total }: { month: string; total: ManagementFigures }) {
  const openCard = useContext(OpenCardContext);
  const invoiced = barWidth(total.invoicedPercent);
  const open = Math.min(barWidth(total.openPercent), 100 - invoiced);
  const barLabel =
    total.invoicedPercent === null
      ? undefined
      : `Do objetivo: ${percentText(total.invoicedPercent)} faturado, ${percentText(total.openPercent)} em pedidos na empresa, falta ${percentText(total.missingPercent)}`;
  const share = (value: string | null): TooltipRow[] => {
    const percent = value === null ? null : goalAttainmentPercent(value, total.goal);
    return percent === null ? [] : [{ label: "% do objetivo", value: percentText(percent) }];
  };
  // One box per part: its value and its % of the goal. Faturado and Na empresa open the card that makes them up; Falta has none.
  const partInsight = (title: string, value: string | null, card?: "invoiced" | "openOrders"): ChartInsight => ({
    title,
    rows: [{ label: "Valor", value: moneyText(value) }, ...share(value)],
    ...(card === undefined ? {} : { onDetail: () => openCard({ card, title: card === "invoiced" ? `Faturado em ${monthName(month)} (sem IPI)` : "Pedidos na empresa" }) }),
  });
  const segments = [
    { key: "invoiced", title: "Faturado", value: total.invoiced, width: invoiced, color: dataColors.navy, card: "invoiced" as const },
    { key: "open", title: "Na empresa", value: total.openOrders, width: open, color: dataColors.navyLight, card: "openOrders" as const },
  ].filter((segment) => segment.width > 0);
  return (
    <Pressable
      style={[parts.card, styles.monthCard]}
      onPress={() => openCard({ card: "invoiced", title: `Faturado em ${monthName(month)} (sem IPI)` })}
      accessibilityRole="button"
      accessibilityLabel={`Detalhar Faturado em ${monthName(month)} (sem IPI)`}
    >
      <View style={styles.monthHead}>
        <View style={styles.monthValues}>
          <Text style={parts.label}>{`Faturado em ${monthName(month)} (sem IPI)`}</Text>
          <Text style={styles.monthValue} {...FIT_ONE_LINE}>{moneyText(total.invoiced)}</Text>
          <Text style={parts.label}>{`Objetivo ${moneyText(total.goal)}`}</Text>
        </View>
        <Text style={styles.percent}>{percentText(total.invoicedPercent)}</Text>
      </View>
      <View style={styles.splitBar} accessible={false} accessibilityLabel={barLabel}>
        {segments.map((segment) => (
          <TipTarget key={segment.key} insight={partInsight(segment.title, segment.value, segment.card)} label={`Parte ${segment.title}`} hitSlop={16} style={{ width: `${segment.width}%` }} testID={`management-split-${segment.key}`}>
            {(on) => <View style={[styles.splitPart, { backgroundColor: segment.color }, on && styles.splitPartOn]} />}
          </TipTarget>
        ))}
        <TipTarget insight={partInsight("Falta", total.missing)} label="Parte Falta" hitSlop={16} style={styles.splitRest} testID="management-split-missing">
          {(on) => <View style={[styles.splitPart, on && styles.splitPartOn]} />}
        </TipTarget>
      </View>
      <View style={parts.legend}>
        {LEGEND.map(([text, color]) => (
          <View key={text} style={parts.legendItem}>
            <View style={[parts.swatch, { backgroundColor: color }]} />
            <Text style={parts.label}>{text}</Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
}

function SellerRow({ row, rows, index }: { row: ManagementSellerRow; rows: readonly ManagementSellerRow[]; index: number }) {
  const openCard = useContext(OpenCardContext);
  const insight = sellerSalesInsight(rows, index, () => openCard({ card: "monthSales", title: `Vendas de ${row.name}`, seller: row.sellerCode }));
  const percent = row.figures.attainedPercent;
  const reached = percent !== null && Number(percent) >= 100;
  return (
    <View style={styles.rep} testID={`management-seller-${row.sellerCode}`}>
      <View style={parts.line}>
        <Text style={styles.repName} numberOfLines={1}>{row.name}</Text>
        <Text style={parts.rowValue}>{percentText(percent)}</Text>
      </View>
      {(row.region !== null || reached) && (
        <View style={parts.line}>
          <Text style={styles.repRegion} numberOfLines={1}>{row.region ?? ""}</Text>
          {reached && (
            <View accessible accessibilityRole="image" accessibilityLabel="Objetivo batido">
              <Icon name="reached" color={dataColors.good} size={14} />
            </View>
          )}
        </View>
      )}
      {insight === undefined ? null : (
        <TipTarget insight={insight} label={`Barra de ${row.name}`} style={styles.repTrack}>
          {(open) => (
            <View style={[parts.track, open && parts.trackOn]}>
              <View testID={`management-bar-${row.sellerCode}`} style={[parts.trackFill, { width: `${barWidth(percent)}%`, backgroundColor: attainedColor(percent) }]} />
            </View>
          )}
        </TipTarget>
      )}
    </View>
  );
}

function MonthTab({ data, outlook }: { data: ManagementMonth; outlook: ReactNode }) {
  return (
    <View style={parts.stack}>
      <MonthCard month={data.month} total={data.total} />
      {outlook}
      <KpiRow>
        <Kpi label="Faturado na semana" value={moneyText(data.total.week)} target={{ card: "invoicedWeek" }} />
        <Kpi label="Pedidos na empresa" value={moneyText(data.total.openOrders)} detail={`em ${dayMonth(data.referenceDate)}`} target={{ card: "openOrders" }} />
      </KpiRow>
      <KpiRow>
        <Kpi label="Saldo anterior" value={signedMoneyText(data.total.previousBalance)} detail={`pedidos até ${monthName(previousMonth(data.month))}`} target={{ card: "previousBalance" }} />
        <Kpi
          target={{ card: "monthSales" }}
          label={`Vendas de ${monthName(data.month)} (sem IPI)`}
          value={moneyText(data.total.monthSales)}
          detail={data.total.attainedPercent === null ? "—" : `${percentText(data.total.attainedPercent)} do objetivo`}
        />
      </KpiRow>
      <View style={[parts.card, parts.list]}>
        <View style={parts.listHead}>
          <Text style={parts.title} accessibilityRole="header">Representantes</Text>
          <Text style={parts.column}>Atingido</Text>
        </View>
        <BoundedList testID="management-list-scroll-month">
          {data.sellers.map((row, index) => (
            <SellerRow key={row.sellerCode} row={row} rows={data.sellers} index={index} />
          ))}
        </BoundedList>
      </View>
    </View>
  );
}

/**
 * "Gestão" (manager only): the month and summaries of the site's other tabs. Online only; what was read lives in component
 * state and is gone when the tab is left. The shell mounts it only while the tab is on screen and only for an account with
 * the panel. The month read feeds the selectors, "Mês", "Representantes" and the simulator's representatives; the other tabs
 * read when opened.
 */
export function ManagementScreen({ management, onUnauthenticated, orders, localOrders, renderOrder, lookup, simulateOrderId, onSimulateConsumed, openRegions, onRegionsConsumed }: ManagementScreenProps) {
  const [filter, setFilter] = useState<ManagementFilter>({});
  const [seed, setSeed] = useState<string | undefined>(simulateOrderId ?? undefined);
  const [tab, setTab] = useState<Tab>(seed !== undefined ? "simulator" : openRegions === true ? "regions" : "month");
  useEffect(() => {
    if (openRegions === true) onRegionsConsumed?.();
  }, [openRegions, onRegionsConsumed]);
  const [productsChoice, setProductsChoice] = useState<ProductsChoice>({ period: "month" });
  // The request is taken once: the next visit to the panel starts on "Mês".
  useEffect(() => {
    if (simulateOrderId != null) onSimulateConsumed?.();
  }, [simulateOrderId, onSimulateConsumed]);
  const [area, setArea] = useState<ManagementArea>({});
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { attach, position, onScroll, onContentSizeChange } = useScreenScroll();
  const load = useCallback(() => management.month(filter), [management, filter]);
  const remote = useRemote(load, onUnauthenticated);

  // Opened card details (a "Vendas do mês" line stacks another) and the order opened from one of them.
  const [details, setDetails] = useState<readonly ManagementDetailRequest[]>([]);
  const [order, setOrder] = useState<OpenedOrder | null>(null);
  const closeDetail = useCallback(() => setDetails((current) => current.slice(0, -1)), []);
  const openDetail = useCallback((request: ManagementDetailRequest) => setDetails((current) => [...current, request]), []);
  const closeOrder = useCallback(() => setOrder(null), []);
  useBackStep(details.length === 0 ? null : closeDetail);
  useBackStep(order === null ? null : closeOrder);
  const shownMonth = filter.month ?? remote.last?.month;
  const openCard = useCallback(
    ({ title, ...target }: CardTarget & { readonly title: string }) =>
      // "Produtos" has its own filters: group and supervisor of the other tabs do not apply to its cards.
      openDetail({ title, query: { ...(target.card.startsWith("abc") ? {} : filter), ...(shownMonth === undefined ? {} : { month: shownMonth }), ...target } }),
    [filter, shownMonth, openDetail],
  );

  const header = remote.last;
  const selected = filter.month ?? header?.month;
  const months = header === null ? [] : header.availableMonths.includes(header.month) ? header.availableMonths : [header.month, ...header.availableMonths];
  const sections = [
    { key: "group", title: "Grupo", mode: "single" as const, options: (header?.groupOptions ?? []).map((item) => ({ value: item.code, label: item.name })) },
    { key: "supervisor", title: "Supervisor", mode: "single" as const, options: (header?.supervisorOptions ?? []).map((item) => ({ value: item.code, label: item.name })) },
  ].filter((section) => section.options.length > 0);
  const selection: FilterSelection = {
    ...(filter.group === undefined ? {} : { group: [filter.group] }),
    ...(filter.supervisor === undefined ? {} : { supervisor: [filter.supervisor] }),
  };

  return (
    <OpenCardContext.Provider value={openCard}>
    <ListPositionContext.Provider value={position}>
    <View style={styles.flex}>
    <Underlay covered={details.length > 0}>
    <ChartDismissArea style={styles.flex}>
    <ScrollView
      ref={attach}
      testID="management-screen-scroll"
      contentContainerStyle={styles.content}
      scrollEventThrottle={16}
      onScroll={onScroll}
      onContentSizeChange={onContentSizeChange}
    >
      <Text style={styles.title} accessibilityRole="header">Gestão</Text>
      {selected !== undefined && tab !== "simulator" && (
        <View style={styles.selectors}>
          <View style={styles.month}>
            <SearchSelectField
              emptyLabel="Mês"
              searchLabel="Pesquisar mês"
              optionPrefix="Mês"
              options={months.map((key, index) => ({ code: index, label: monthOptionLabel(key) }))}
              selectedCode={months.includes(selected) ? months.indexOf(selected) : null}
              plainUpTo={months.length}
              onSelect={(index) => {
                const next = months[index];
                if (next !== undefined && next !== selected) setFilter((current) => ({ ...current, month: next }));
              }}
            />
          </View>
          {tab !== "products" && sections.length > 0 && <FilterButton count={Object.keys(selection).length} onPress={() => setFiltersOpen(true)} />}
        </View>
      )}
      <MultiFilterSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        selection={selection}
        sections={() => sections}
        onApply={(next) => {
          setFiltersOpen(false);
          const group = next.group?.[0];
          const supervisor = next.supervisor?.[0];
          setFilter((current) => ({
            ...(current.month === undefined ? {} : { month: current.month }),
            ...(group === undefined ? {} : { group }),
            ...(supervisor === undefined ? {} : { supervisor }),
          }));
        }}
      />
      {header !== null && header.syncedAt !== null && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
          {TABS.map(([key, label]) => {
            const on = key === tab;
            return (
              <Pressable
                key={key}
                style={[styles.tab, on && styles.tabOn]}
                onPress={() => {
                  setTab(key);
                  setArea({});
                  setSeed(undefined);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`Aba ${label}`}
              >
                <Text style={[styles.tabText, on && styles.tabTextOn]}>{label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}
      <RemoteView remote={remote}>
        {(data) =>
          data.syncedAt === null ? (
            <EmptyData />
          ) : tab === "month" ? (
            <MonthTab
              data={data}
              outlook={<ManagementOutlookCards management={management} filter={filter} month={data.month} onUnauthenticated={onUnauthenticated} />}
            />
          ) : tab === "sellers" ? (
            <ManagementSellersTab management={management} data={data} onUnauthenticated={onUnauthenticated} />
          ) : tab === "customers" ? (
            <ManagementCustomersTab management={management} filter={filter} onUnauthenticated={onUnauthenticated} />
          ) : tab === "regions" ? (
            <ManagementRegionsTab management={management} filter={filter} area={area} onArea={setArea} onUnauthenticated={onUnauthenticated} />
          ) : tab === "products" ? (
            <ManagementProductsTab
              management={management}
              month={filter.month ?? data.month}
              choice={productsChoice}
              onChoice={setProductsChoice}
              {...(lookup === undefined ? {} : { customers: lookup.customers })}
              onUnauthenticated={onUnauthenticated}
            />
          ) : tab === "simulator" ? (
            <ManagementSimulatorTab
              management={management}
              sellers={data.sellers}
              {...(lookup === undefined ? {} : { products: lookup.products })}
              {...(seed === undefined ? {} : { orderId: seed })}
              onUnauthenticated={onUnauthenticated}
            />
          ) : (
            <ManagementCommissionTab management={management} filter={filter} onUnauthenticated={onUnauthenticated} />
          )
        }
      </RemoteView>
    </ScrollView>
    </ChartDismissArea>
    </Underlay>
    {details.map((request, index) => (
      <OverlayPanel key={index} covered={index < details.length - 1 || order !== null}>
        <ManagementDetailScreen
          management={management}
          request={request}
          {...(localOrders === undefined || renderOrder === undefined ? {} : { localOrders })}
          onBack={closeDetail}
          onOpen={openDetail}
          onOrder={setOrder}
          online={orders !== undefined}
          onUnauthenticated={onUnauthenticated}
        />
      </OverlayPanel>
    ))}
    {order !== null && (
      <OverlayPanel>
        {order.localId !== undefined && renderOrder !== undefined ? (
          renderOrder(order.localId, closeOrder)
        ) : orders !== undefined ? (
          <OrderReadonlyScreen orderId={order.orderId} sellerName={order.sellerName} orders={orders} backLabel="Gestão" onBack={closeOrder} onUnauthenticated={onUnauthenticated} />
        ) : null}
      </OverlayPanel>
    )}
    </View>
    </ListPositionContext.Provider>
    </OpenCardContext.Provider>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  selectors: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  month: { flex: 1, minWidth: 0 },
  tabs: { gap: spacing.xs },
  tab: { minHeight: control.height, justifyContent: "center", paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  tabOn: { backgroundColor: colors.navy, borderColor: colors.navy },
  tabText: { color: colors.navy, fontWeight: "700", fontSize: 13 },
  tabTextOn: { color: colors.onNavy },
  monthCard: { padding: spacing.lg, gap: 14 },
  monthHead: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md },
  monthValues: { flex: 1, minWidth: 0, gap: 2 },
  monthValue: { fontSize: 20, lineHeight: 28, fontWeight: "700", color: colors.text },
  percent: { fontSize: 36, lineHeight: 44, fontWeight: "700", color: colors.text },
  splitBar: { flexDirection: "row", height: 12, borderRadius: radius.pill, overflow: "hidden", gap: 2 },
  splitPartOn: { borderWidth: 2, borderColor: colors.navyStrong },
  splitPart: { height: "100%" },
  splitRest: { flex: 1, backgroundColor: dataColors.track },
  rep: { paddingHorizontal: spacing.lg, paddingTop: 9, paddingBottom: spacing.md, gap: 2, borderTopWidth: 1, borderTopColor: colors.border },
  repName: { flex: 1, minWidth: 0, fontSize: fontSize.body, fontWeight: "700", color: colors.text },
  repRegion: { flex: 1, minWidth: 0, fontSize: 13, lineHeight: 18, color: colors.textMuted },
  repTrack: { marginTop: 6 },
});
