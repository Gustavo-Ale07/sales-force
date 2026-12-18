import { canUseCommercial } from "@salesforce/contracts";
import type { ApiSchema } from "@salesforce/contracts/client";
import { Button, Card, DateText,LoadingPanel, Money, PageHeader, StatGrid, StatTile } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Clock, Percent, Plus, Target, TrendingUp, Users } from "lucide-react";
import type { ReactNode } from "react";
import { OwnerHome } from "../components/owner-view/owner-home";
import { QueryError } from "../components/query-error";
import { goalsQueryOptions, ordersQueryOptions } from "../lib/api-queries";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { formatCount } from "../lib/labels";
import { ownerAccessQueryOptions } from "../lib/owner-view";
import { showsHomeSection, showsSummaryTile } from "../lib/phase1";
import { monthName } from "../lib/management";
import { monthLabel } from "./metas";

type Positivation = ApiSchema<"PositivationFigure">;

const NONE = "—";

function percentText(percent: string | null): string {
  return percent === null ? NONE : `${percent.replace(".", ",")}%`;
}

function positivationText(figure: Positivation | null): string {
  return figure === null ? NONE : `${formatCount(figure.positivated)} de ${formatCount(figure.total)} (${percentText(figure.percent)})`;
}

function MoneyOrNone({ value }: { value: string | null }) {
  return value === null ? <span>{NONE}</span> : <Money value={value} />;
}

/** One clickable tile: the whole card is the link, a focus ring stands in for hover on keyboard navigation. */
function TileLink({ to, search, children }: { to: string; search?: Record<string, unknown>; children: ReactNode }) {
  return (
    <Link
      to={to as never}
      search={search as never}
      className="block rounded-lg no-underline outline-none transition-[translate,box-shadow] duration-[var(--sf-dur-fast)] ease-spring hover:-translate-y-px hover:shadow-card focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0"
    >
      {children}
    </Link>
  );
}

/** Orders waiting to be delivered to Sankhya, and orders whose delivery failed: totals of the orders list, nothing is counted here. */
function useOrderCounts() {
  const api = useApi();
  const pending = useQuery(ordersQueryOptions(api, { status: "queued", pageSize: 1 }));
  const failed = useQuery(ordersQueryOptions(api, { stage: "send_error", pageSize: 1 }));
  return { pending, failed };
}

function CountValue({ query }: { query: { isPending: boolean; isError: boolean; data?: { total: number } } }) {
  if (query.isPending) return <span aria-busy="true">…</span>;
  if (query.isError || query.data === undefined) return <span>{NONE}</span>;
  return <span>{formatCount(query.data.total)}</span>;
}

/**
 * Início of Phase 1 (same content as the app): greeting, the quick action and the "Resumo do mês" (goal, realized,
 * reached, positivation, pending orders and orders with error). Everything else is outside the phase (`lib/phase1.ts`).
 */
export function DashboardPage() {
  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient));
  // ROLE-1: the technical profile has no commercial area (and, in Phase 1, no integration page): the header only, no text, no commercial request.
  if (session.data && !canUseCommercial(session.data.role)) {
    return <PageHeader title="Início" description={`Olá, ${session.data.name}`} />;
  }
  return <HomeByAccess role={session.data?.role} />;
}

/** Who was granted the owner view gets it as the Início; for everyone else (or if the answer fails) the Início is unchanged. */
function HomeByAccess({ role }: { role: string | undefined }) {
  const api = useApi();
  const access = useQuery({ ...ownerAccessQueryOptions(api), enabled: role !== undefined });
  if (role !== undefined && access.isPending) return <LoadingPanel title="Carregando…" lines={3} />;
  return access.data?.granted === true ? <OwnerHome /> : <CommercialHome />;
}

function CommercialHome() {
  const api = useApi();
  const { authClient } = useAppServices();
  const goals = useQuery(goalsQueryOptions(api));
  const session = useQuery(sessionQueryOptions(authClient));
  const counts = useOrderCounts();
  const roleText = session.data ? (session.data.roleLabel ?? session.data.role) : "";

  return (
    <>
      <PageHeader
        title="Início"
        description={
          <span className="flex flex-col gap-0.5">
            {session.data ? <span>{`Olá, ${session.data.name}`}</span> : null}
            {session.data && !session.data.name.toLocaleLowerCase("pt-BR").includes(roleText.toLocaleLowerCase("pt-BR")) ? <span>{roleText}</span> : null}
          </span>
        }
        actions={
          showsHomeSection("quickActions") ? (
            <Button asChild variant="primary" leftIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}>
              <Link to="/pedidos/novo">Novo pedido</Link>
            </Button>
          ) : undefined
        }
      />

      {showsHomeSection("monthSummary") ? (
        <section aria-label="Resumo do mês" className="flex flex-col gap-3">
          <h2 className="m-0 text-base font-semibold text-fg">
            Resumo do mês{goals.data ? <span className="font-normal text-fg-muted">{` · ${monthLabel(goals.data.month)}`}</span> : null}
          </h2>
          {goals.isPending ? (
            <LoadingPanel title="Carregando o resumo do mês…" lines={4} />
          ) : goals.isError ? (
            <Card>
              <QueryError error={goals.error} onRetry={() => void goals.refetch()} retrying={goals.isRefetching} title="Não foi possível carregar o resumo do mês" />
            </Card>
          ) : (
            <>
              <StatGrid variant="tiles" className="sm:grid-cols-3">
                {showsSummaryTile("goal") ? (
                  <TileLink to="/metas">
                    <StatTile label="Meta do mês" icon={<Target size={16} aria-hidden="true" />} tone="accent" value={<MoneyOrNone value={goals.data.total.revenue.target} />} />
                  </TileLink>
                ) : null}
                {showsSummaryTile("realized") ? (
                  <TileLink to="/metas">
                    <StatTile label="Faturado no mês (sem IPI)" icon={<TrendingUp size={16} aria-hidden="true" />} tone="success" value={<MoneyOrNone value={goals.data.total.revenue.realized} />} />
                  </TileLink>
                ) : null}
                {showsSummaryTile("realized") && goals.data.salesParts ? (
                  <TileLink to="/metas">
                    <StatTile
                      label={`Vendido em ${monthName(goals.data.month)}`}
                      value={<MoneyOrNone value={goals.data.salesParts.sold} />}
                      className="py-3 [&>div:nth-of-type(2)]:!text-base sm:[&>div:nth-of-type(2)]:!text-lg"
                    />
                  </TileLink>
                ) : null}
                {showsSummaryTile("reached") ? (
                  <TileLink to="/metas">
                    <StatTile label="Atingido" icon={<Percent size={16} aria-hidden="true" />} tone="info" value={percentText(goals.data.total.revenue.percent)} />
                  </TileLink>
                ) : null}
                {showsSummaryTile("positivation") ? (
                  <TileLink to="/metas">
                    <StatTile label="Positivação" icon={<Users size={16} aria-hidden="true" />} tone="neutral" value={positivationText(goals.data.total.positivation)} />
                  </TileLink>
                ) : null}
                {showsSummaryTile("pendingOrders") ? (
                  <TileLink to="/pedidos" search={{ status: "queued" }}>
                    <StatTile label="Pedidos pendentes" icon={<Clock size={16} aria-hidden="true" />} tone="warning" value={<CountValue query={counts.pending} />} />
                  </TileLink>
                ) : null}
                {showsSummaryTile("failedOrders") ? (
                  <TileLink to="/pedidos" search={{ stage: "send_error" }}>
                    <StatTile label="Pedidos com erro" icon={<AlertTriangle size={16} aria-hidden="true" />} tone="danger" value={<CountValue query={counts.failed} />} />
                  </TileLink>
                ) : null}
              </StatGrid>
              {goals.data.goalsSyncedAt !== null || goals.data.salesSyncedAt !== null ? (
                <p className="m-0 text-xs text-fg-muted">
                  {goals.data.goalsSyncedAt !== null ? (
                    <>
                      Metas atualizadas em <DateText value={goals.data.goalsSyncedAt} withTime />
                    </>
                  ) : null}
                  {goals.data.goalsSyncedAt !== null && goals.data.salesSyncedAt !== null ? " · " : null}
                  {goals.data.salesSyncedAt !== null ? (
                    <>
                      Vendas em <DateText value={goals.data.salesSyncedAt} withTime />
                    </>
                  ) : null}
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </>
  );
}
