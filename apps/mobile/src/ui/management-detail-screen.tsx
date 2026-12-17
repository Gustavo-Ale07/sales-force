import { useCallback, useEffect, useMemo, useState } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { ManagementDetail, ManagementDetailCard, ManagementDetailItem, ManagementDetailQuery } from "@salesforce/contracts";
import { formatCount, titleCase } from "../data/display-format";
import type { ManagementPort } from "../data/management";
import { foldText } from "../data/seller-search";
import { colors, dataColors, fontSize, spacing } from "../theme";
import { BackLink } from "./back-link";
import { FIT_ONE_LINE } from "./fit-text";
import { rankedInsight } from "./management-insight";
import { ListCard, RemoteView, Row, monthName, monthOptionLabel, parts, previousMonth, signedMoneyText, variationText } from "./management-parts";
import { SearchBox } from "./search-field";
import { useRemote } from "./use-remote";

/** The one thing read from the device's orders, to know which rows can be opened (structural: this file imports no storage). */
export interface HeldOrders {
  list(): Promise<readonly { readonly localId: string; readonly remoteId: string | null }[]>;
}

/** A touched document: its device copy when there is one. */
export interface OpenedOrder {
  readonly orderId: string;
  readonly sellerName: string | null;
  readonly localId?: string;
}

/** One opened card: its name on screen and what is asked to the server. */
export interface ManagementDetailRequest {
  readonly title: string;
  readonly query: ManagementDetailQuery;
}

function partTitle(card: ManagementDetailCard, month: string): string {
  if (card === "invoiced") return `Faturado em ${monthName(month)} (sem IPI)`;
  if (card === "openOrders") return "Pedidos na empresa";
  return `Saldo anterior (pedidos até ${monthName(previousMonth(month))})`;
}

/** "2026-11-05" -> "05/11/2026"; "2026-11" -> "11/2026" (string slicing, no time zone). */
function dateText(date: string): string {
  const [year = "", month = "", day] = date.split("-");
  return day === undefined ? `${month}/${year}` : `${day}/${month}/${year}`;
}

function itemTitle(item: ManagementDetailItem): string {
  if (item.kind === "product") return item.label ?? "—";
  if (item.kind === "month") return item.date === null ? "—" : monthOptionLabel(item.date.slice(0, 7));
  return item.customerName !== null ? titleCase(item.customerName) : (item.sellerName ?? "—");
}

function describeItem(item: ManagementDetailItem) {
  const title = itemTitle(item);
  const subtitle =
    item.kind === "month"
      ? ""
      : [
          item.number === null ? null : `Nº ${item.number}`,
          item.date === null ? null : dateText(item.date),
          item.customerName === null ? null : item.sellerName,
        ]
          .filter((part) => part !== null)
          .join(" · ");
  const value = signedMoneyText(item.value);
  return { item, title, subtitle, value, text: foldText(`${title} ${subtitle} ${value} ${item.customerCode ?? ""} ${item.sellerName ?? ""}`) };
}

interface ContentProps {
  readonly detail: ManagementDetail;
  readonly localOrders?: HeldOrders;
  readonly onPart: (card: ManagementDetailCard, title: string) => void;
  /** Absent = only orders held by the device can be opened. */
  readonly onOrder: (order: OpenedOrder) => void;
  readonly online: boolean;
  readonly title: string;
}

function Content({ detail, localOrders, onPart, onOrder, online, title }: ContentProps) {
  const [search, setSearch] = useState("");
  // Server order id -> local copy: only an order this device holds can be opened (as in the Vendas list).
  const [local, setLocal] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (localOrders === undefined || !detail.items.some((item) => item.orderId !== null)) return undefined;
    let alive = true;
    void localOrders.list().then(
      (drafts) => {
        if (alive) setLocal(new Map(drafts.flatMap((draft) => (draft.remoteId === null ? [] : [[draft.remoteId, draft.localId] as const]))));
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [localOrders, detail]);

  const rows = useMemo(() => detail.items.map(describeItem), [detail]);
  const wanted = foldText(search.trim());
  const shown = useMemo(() => (wanted === "" ? rows : rows.filter((row) => row.text.includes(wanted))), [rows, wanted]);

  const amount = (value: string) => (detail.unit === "count" ? formatCount(Number(value)) : signedMoneyText(value));
  // Number only draws the bars; values are shown from the server's strings.
  const max = Math.max(0, ...detail.bySeller.map((seller) => Number(seller.value)));
  const monthSales = detail.card === "monthSales";
  // "Performance": the total is a percent, the items are the six months (money) behind the average.
  const percent = detail.unit === "percent";

  const header = (
    <View style={styles.header}>
      <View style={[parts.card, styles.total]}>
        <Text style={parts.label} accessibilityRole="header">{title}</Text>
        <Text style={styles.totalValue} testID="management-detail-total" {...FIT_ONE_LINE}>{percent ? variationText(detail.total === "" ? null : detail.total) : amount(detail.total)}</Text>
      </View>
      {detail.average != null && (
        <ListCard>
          <Row title="Média de 6 meses" value={signedMoneyText(detail.average)} />
        </ListCard>
      )}
      {detail.parts.length > 0 && (
        <ListCard>
          {detail.parts.map((part) => {
            const name = partTitle(part.card, detail.month);
            return (
              <Row
                key={part.card}
                title={`${part.sign === -1 ? "− " : part.card === "openOrders" ? "+ " : ""}${name}`}
                value={amount(part.value)}
                onPress={() => onPart(part.card, name)}
                accessibilityLabel={`Detalhar ${name}`}
              />
            );
          })}
        </ListCard>
      )}
      {!percent && detail.bySeller.length > 0 && (
        <ListCard title="Representantes">
          {detail.bySeller.map((seller, index) => (
            <Row
              key={seller.sellerCode ?? seller.name}
              title={seller.name}
              value={amount(seller.value)}
              insight={rankedInsight(seller.name, detail.bySeller.map((item) => item.value), index, { label: detail.unit === "count" ? "Clientes" : "Valor", value: amount(seller.value) })}
              bar={{ percent: max > 0 ? Math.min(100, Math.max(0, (Number(seller.value) / max) * 100)) : 0, color: dataColors.navy }}
            />
          ))}
        </ListCard>
      )}
      {!monthSales && !percent && detail.items.length > 0 && <SearchBox value={search} onChange={setSearch} label="Pesquisar" />}
    </View>
  );

  return (
    <FlatList
      data={shown}
      keyExtractor={(row) => row.item.key}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={20}
      windowSize={9}
      ListHeaderComponent={header}
      ListEmptyComponent={monthSales ? null : <Text style={parts.empty}>{detail.items.length === 0 ? "Nada no período" : "Nenhum"}</Text>}
      renderItem={({ item: row }) => {
        const { orderId, sellerName } = row.item;
        const localId = orderId === null ? undefined : local.get(orderId);
        const open =
          orderId === null || (localId === undefined && !online)
            ? undefined
            : () => onOrder({ orderId, sellerName, ...(localId === undefined ? {} : { localId }) });
        return (
          <View style={styles.item}>
            <Row
              title={row.title}
              subtitle={row.subtitle}
              value={row.value}
              {...(open === undefined ? {} : { onPress: open, accessibilityLabel: `Abrir pedido de ${row.title}` })}
            />
          </View>
        );
      }}
    />
  );
}

/** The one detail screen behind every number card. Online only; what was read lives here and is gone when it closes. */
export function ManagementDetailScreen({
  management,
  request,
  localOrders,
  onBack,
  onOpen,
  onOrder,
  online = false,
  onUnauthenticated,
}: {
  management: ManagementPort;
  request: ManagementDetailRequest;
  localOrders?: HeldOrders;
  onBack: () => void;
  onOpen: (request: ManagementDetailRequest) => void;
  onOrder: (order: OpenedOrder) => void;
  /** The server can be asked for an order the device does not hold. */
  online?: boolean;
  onUnauthenticated: () => void;
}) {
  const load = useCallback(() => management.detail(request.query), [management, request]);
  const remote = useRemote(load, onUnauthenticated);
  return (
    <View style={styles.screen}>
      <View style={styles.back}>
        <BackLink label="Voltar" accessibilityLabel="Voltar do detalhe" onPress={onBack} />
      </View>
      {(remote.loading || remote.error !== null) && (
        <View style={styles.content}>
          <Text style={parts.title} accessibilityRole="header">{request.title}</Text>
        </View>
      )}
      <View style={[styles.screen, (remote.loading || remote.error !== null) && styles.content]}>
        <RemoteView remote={remote}>
          {(detail) => (
            <Content
              detail={detail}
              title={request.title}
              {...(localOrders === undefined ? {} : { localOrders })}
              onPart={(card, title) => onOpen({ title, query: { ...request.query, card } })}
              onOrder={onOrder}
              online={online}
            />
          )}
        </RemoteView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  back: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  header: { gap: spacing.md, paddingBottom: spacing.md },
  total: { padding: spacing.lg, gap: spacing.xs },
  totalValue: { fontSize: fontSize.title, fontWeight: "800", color: colors.text },
  item: { backgroundColor: colors.surface },
});
