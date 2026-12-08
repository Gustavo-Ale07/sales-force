import { useCallback, useState } from "react";
import { FlatList, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import type { MyPortfolio } from "@salesforce/contracts";
import type { PortfolioPort } from "../data/portfolio";
import { formatCount, titleCase } from "../data/display-format";
import { colors, control, fontSize, radius, spacing } from "../theme";
import { BackLink } from "./back-link";
import { Icon } from "./icons";
import { EmptyData, Kpi, KpiRow, PortfolioCard, RemoteView, Toggle, monthName, monthsText, parts } from "./management-parts";
import { useRemote } from "./use-remote";

type ListKey = "atRisk" | "stopped";
type Item = MyPortfolio["atRisk"][number];

/** "tel:" address of a phone as registered; null when there is no number to dial. */
export function dialUrl(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/[^\d+]/g, "");
  return /\d/.test(digits) ? `tel:${digits}` : null;
}

function CustomerLine({ item, onDialFailed }: { item: Item; onDialFailed: () => void }) {
  const name = titleCase(item.name);
  const url = dialUrl(item.phone);
  return (
    <View style={styles.row}>
      <View style={styles.rowText}>
        <Text style={parts.rowTitle} numberOfLines={1}>{name}</Text>
        <Text style={parts.label} numberOfLines={1}>{`${item.city === null ? "" : `${titleCase(item.city)} · `}há ${monthsText(item.months)}`}</Text>
      </View>
      {url !== null && (
        <Pressable style={styles.call} onPress={() => void Linking.openURL(url).catch(onDialFailed)} accessibilityRole="button" accessibilityLabel={`Ligar para ${name}`}>
          <Icon name="phone" color={colors.navy} size={20} />
        </Pressable>
      )}
    </View>
  );
}

function Content({ data }: { data: MyPortfolio }) {
  const [list, setList] = useState<ListKey>("atRisk");
  const [dialFailed, setDialFailed] = useState(false);
  const month = `em ${monthName(data.month)}`;
  return (
    <FlatList
      data={data[list]}
      keyExtractor={(item) => String(item.customerCode)}
      contentContainerStyle={styles.content}
      ListHeaderComponent={
        <View style={parts.stack}>
          <PortfolioCard title="Meus clientes" counts={data.counts} />
          <KpiRow>
            <Kpi label="Novos" value={formatCount(data.newCustomers)} detail={month} />
            <Kpi label="Reativados" value={formatCount(data.reactivated)} detail={month} />
          </KpiRow>
          {dialFailed && (
            <View style={parts.notice} accessibilityRole="alert">
              <Text style={parts.noticeText}>Não foi possível abrir o telefone.</Text>
            </View>
          )}
          <Toggle
            value={list}
            onChange={setList}
            options={[
              { key: "atRisk", label: "Em risco", count: data.counts.atRisk },
              { key: "stopped", label: "Parados", count: data.counts.stopped },
            ]}
          />
        </View>
      }
      ListEmptyComponent={<Text style={styles.none}>Nenhum cliente</Text>}
      renderItem={({ item }) => <CustomerLine item={item} onDialFailed={() => setDialFailed(true)} />}
    />
  );
}

/**
 * "Carteira" (seller only), over the Clientes tab. Online only; what was read lives in this component's state and is gone when
 * it closes. The shell mounts it only for a seller.
 */
export function PortfolioScreen({ portfolio, onBack, onUnauthenticated }: { portfolio: PortfolioPort; onBack: () => void; onUnauthenticated: () => void }) {
  const load = useCallback(() => portfolio.mine(), [portfolio]);
  const remote = useRemote(load, onUnauthenticated);
  return (
    <View style={styles.screen}>
      <BackLink label="Clientes" accessibilityLabel="Voltar para Clientes" onPress={onBack} />
      <Text style={styles.title} accessibilityRole="header">Carteira</Text>
      <View style={styles.body}>
        <RemoteView remote={remote}>{(data) => (data.syncedAt === null ? <EmptyData /> : <Content data={data} />)}</RemoteView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy, paddingHorizontal: spacing.lg },
  body: { flex: 1, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  content: { paddingBottom: spacing.lg },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 60, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border },
  rowText: { flex: 1, minWidth: 0 },
  call: { width: control.height, height: control.height, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", backgroundColor: colors.background },
  none: { textAlign: "center", color: colors.textMuted, fontSize: fontSize.body, paddingVertical: spacing.xl },
});
