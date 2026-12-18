import { LoadingPanel, PageHeader } from "@salesforce/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useApi, useAppServices } from "../../lib/app-context";
import { sessionQueryOptions } from "../../lib/auth-client";
import { errorStatus } from "../../lib/http-error";
import { clockTime, longDate, ownerViewKeys, ownerViewQueryOptions } from "../../lib/owner-view";
import { ActionErrorPopup } from "../error-popup";
import { NoData } from "../management/no-data";
import {
  AttentionCard,
  CustomersCard,
  DependencyCard,
  DroppedCard,
  ForecastCard,
  GoalGapCard,
  GrowthCard,
  IncompleteCard,
  ProductionCard,
  ReceivablesCard,
} from "./owner-cards";
import { OwnerListDialog, type OwnerListKey } from "./owner-lists";

const TITLE = "Como estão as vendas hoje";

/** Início of a person an administrator granted the owner view. */
export function OwnerHome() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient));
  const query = useQuery(ownerViewQueryOptions(api));
  const [list, setList] = useState<OwnerListKey | null>(null);
  const [dismissedAt, setDismissedAt] = useState(0);
  const forbidden = query.isError && errorStatus(query.error) === 403;

  // The grant was removed while the screen was open: ask again and the usual Início comes back.
  useEffect(() => {
    if (forbidden) void queryClient.invalidateQueries({ queryKey: ownerViewKeys.access });
  }, [forbidden, queryClient]);

  const data = query.data;
  const retry = () => void query.refetch();
  const card = { onOpen: setList, onRetry: retry, retrying: query.isRefetching };
  const openMap = () => {
    if (session.data?.managementPanel === true) void navigate({ to: "/gestao", search: { aba: "regioes" } });
    else setList("states");
  };

  return (
    <>
      <PageHeader
        title={TITLE}
        description={data ? longDate(data.today) : undefined}
        actions={data?.syncedAt ? <span className="text-sm text-fg-muted">{`Atualizado às ${clockTime(data.syncedAt)}`}</span> : undefined}
      />
      {query.isPending ? (
        <LoadingPanel title="Carregando as vendas…" lines={6} />
      ) : data === undefined ? (
        <NoData title="Vendas" onRetry={retry} retrying={query.isRefetching} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
            <ForecastCard data={data.forecast} {...card} />
            <AttentionCard data={data.attention} month={data.today.slice(0, 7)} {...card} />
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <ReceivablesCard data={data.receivables} {...card} />
            <CustomersCard data={data.customers} {...card} />
            <ProductionCard data={data.production} {...card} />
            <GrowthCard data={data.growth} onMap={openMap} onRetry={retry} retrying={query.isRefetching} />
            <IncompleteCard data={data.incomplete} {...card} />
            <GoalGapCard data={data.goalGap} {...card} />
            {data.dropped === undefined ? null : <DroppedCard data={data.dropped} {...card} />}
            <DependencyCard data={data.dependency} {...card} />
          </div>
          <OwnerListDialog list={list} view={data} onClose={() => setList(null)} />
        </div>
      )}
      <ActionErrorPopup
        error={query.isError && !forbidden && query.errorUpdatedAt !== dismissedAt ? query.error : null}
        title="Não foi possível carregar as vendas"
        onClose={() => setDismissedAt(query.errorUpdatedAt)}
      />
    </>
  );
}
