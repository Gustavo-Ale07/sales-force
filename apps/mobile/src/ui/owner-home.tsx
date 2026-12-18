import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import type { OwnerView } from "@salesforce/contracts";
import { ApiRequestError } from "../data/api";
import { clockTime, longDate, type OwnerViewPort } from "../data/owner-view";
import { colors, fontSize, spacing } from "../theme";
import { ChartDismissArea } from "./chart-tooltip";
import { Icon } from "./icons";
import { parts, useBackStep } from "./management-parts";
import { AttentionCard, CustomersCard, DependencyCard, DroppedCard, ForecastCard, GoalGapCard, GrowthCard, IncompleteCard,NoData, ProductionCard, ReceivablesCard } from "./owner-cards";
import { OwnerList, type OwnerListKey } from "./owner-list";
import { useErrorPopup } from "./use-error-popup";

export interface OwnerHomeProps {
  readonly ownerView: OwnerViewPort;
  readonly online: boolean;
  /** A panel is over the screen: Android Back is not this screen's. */
  readonly covered?: boolean;
  /** Opens the "Regiões" tab of Gestão. Absent (no panel): "Abrir o mapa" lists the states. */
  readonly onOpenMap?: () => void;
  readonly onUnauthenticated: () => void;
  /** The server refused: the grant was removed, so the access question is asked again. */
  readonly onForbidden: () => void;
}

const TITLE = "Como estão as vendas hoje";

/** Início of a person an administrator granted the owner view. Online only: going offline drops the figures from memory. */
export function OwnerHome(props: OwnerHomeProps) {
  if (!props.online) {
    return (
      <View style={styles.offline}>
        <Text style={styles.title} accessibilityRole="header">{TITLE}</Text>
        <Icon name="cloud" color={colors.textMuted} size={32} />
        <Text style={styles.offlineText}>Precisa de internet</Text>
      </View>
    );
  }
  return <Figures {...props} />;
}

function Figures({ ownerView, covered, onOpenMap, onUnauthenticated, onForbidden }: OwnerHomeProps) {
  const errors = useErrorPopup();
  const [data, setData] = useState<OwnerView | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState<OwnerListKey | null>(null);
  const retry = useCallback(() => {
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);
  const callbacks = useRef({ errors, onUnauthenticated, onForbidden });
  useEffect(() => {
    callbacks.current = { errors, onUnauthenticated, onForbidden };
  });

  useEffect(() => {
    let current = true;
    ownerView.view().then(
      (next) => {
        if (!current) return;
        setData(next);
        setLoading(false);
      },
      (failure: unknown) => {
        if (!current) return;
        setLoading(false);
        const status = failure instanceof ApiRequestError ? failure.status : null;
        if (status === 401) callbacks.current.onUnauthenticated();
        else if (status === 403) callbacks.current.onForbidden();
        else callbacks.current.errors.report(failure, { retry }, { title: "Não foi possível carregar as vendas" });
      },
    );
    return () => {
      current = false;
    };
  }, [ownerView, attempt, retry]);

  // Same as the site: coming back to the app reads the figures again.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") setAttempt((n) => n + 1);
    });
    return () => subscription?.remove();
  }, []);

  useBackStep(list === null || covered === true ? null : () => setList(null));

  if (data !== null && list !== null) return <OwnerList list={list} view={data} onBack={() => setList(null)} />;

  const card = { onOpen: setList, onRetry: retry };
  return (
    <ChartDismissArea style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Text style={styles.title} accessibilityRole="header">{TITLE}</Text>
          {data === null ? null : <Text style={parts.label}>{longDate(data.today)}</Text>}
          {data?.syncedAt ? <Text style={parts.label}>{`Atualizado às ${clockTime(data.syncedAt)}`}</Text> : null}
        </View>
        {loading && <ActivityIndicator color={colors.navy} accessibilityLabel="Carregando as vendas" />}
        {data === null ? (
          loading ? null : <NoData title="Vendas" onRetry={retry} />
        ) : (
          <>
            <ForecastCard data={data.forecast} {...card} />
            <AttentionCard data={data.attention} month={data.today.slice(0, 7)} {...card} />
            <ReceivablesCard data={data.receivables} {...card} />
            <CustomersCard data={data.customers} {...card} />
            <ProductionCard data={data.production} {...card} />
            <GrowthCard data={data.growth} onMap={onOpenMap ?? (() => setList("states"))} onRetry={retry} />
            <IncompleteCard data={data.incomplete} {...card} />
            <GoalGapCard data={data.goalGap} {...card} />
            {data.dropped === undefined ? null : <DroppedCard data={data.dropped} {...card} />}
            <DependencyCard data={data.dependency} {...card} />
          </>
        )}
      </ScrollView>
    </ChartDismissArea>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: spacing.lg, gap: spacing.md },
  title: { fontSize: fontSize.title, fontWeight: "800", color: colors.navy },
  offline: { padding: spacing.lg, alignItems: "center", gap: spacing.md },
  offlineText: { fontSize: fontSize.bodyLarge, fontWeight: "700", color: colors.text },
});
