import { Alert, Button, Card, CardBody, DateText, EmptyState, LoadingPanel, PageHeader, StatusBadge, toast } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { FilterSheet } from "../components/filter-sheet";
import { QueryError } from "../components/query-error";
import { markNotificationsRead, notificationKeys, notificationsQueryOptions, type NotificationView } from "../lib/api-tasks";
import { useApi } from "../lib/app-context";
import { phase1Notifications } from "../lib/phase1";
import { describeApiError } from "../lib/error-message";

/** Where a notification leads. The server only creates notifications for records inside the recipient's scope (P-21). */
export function notificationTarget(item: Pick<NotificationView, "refType" | "refId">): { to: string; params?: Record<string, string> } {
  if (item.refType === "order") return { to: "/pedidos/$orderId", params: { orderId: item.refId } };
  // The owner view is the Início of who was granted it.
  if (item.refType === "owner_view") return { to: "/" };
  return { to: "/clientes" };
}

/** W-28: central de notificações. */
export function NotificacoesPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const query = useQuery(notificationsQueryOptions(api, unreadOnly));
  const mark = useMutation({
    mutationFn: (ids?: string[]) => markNotificationsRead(api, ids),
    onSuccess: async (_data, ids) => {
      if (ids === undefined) toast({ title: "Notificações marcadas como lidas", tone: "success" });
      await queryClient.invalidateQueries({ queryKey: notificationKeys.all });
    },
  });
  // Phase 1 registry: notifications of a type outside the phase (tarefa) are neither listed nor counted.
  const items = phase1Notifications(query.data?.items ?? []);
  const unreadIds = items.filter((item) => item.readAt === null).map((item) => item.id);
  const failure = mark.isError ? describeApiError(mark.error, "Não foi possível marcar como lida") : null;
  const open = (item: NotificationView) => {
    if (item.readAt === null) mark.mutate([item.id]);
    const target = notificationTarget(item);
    void navigate({ to: target.to as never, params: target.params as never });
  };
  return (
    <>
      <PageHeader
        title="Notificações"
        actions={
          <Button variant="secondary" disabled={mark.isPending || unreadIds.length === 0} onClick={() => mark.mutate(unreadIds.slice(0, 200))}>
            Marcar todas como lidas
          </Button>
        }
      />
      <div className="flex justify-end">
        <FilterSheet
          sections={[{ key: "read", label: "Notificações", mode: "single", options: [{ value: "all", label: "Todas" }, { value: "unread", label: "Não lidas" }] }]}
          value={{ read: [unreadOnly ? "unread" : "all"] }}
          count={unreadOnly ? 1 : 0}
          onApply={(next) => setUnreadOnly(next.read?.[0] === "unread")}
          buttonClassName="rounded-full px-4"
        />
      </div>
      {failure ? (
        <Alert tone="danger" title={failure.title}>
          {failure.description}
        </Alert>
      ) : null}
      {query.isPending ? (
        <LoadingPanel title="Carregando as notificações…" lines={4} />
      ) : query.isError ? (
        <Card>
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar as notificações" />
        </Card>
      ) : items.length === 0 ? (
        <EmptyState title="Nenhuma notificação." />
      ) : (
        <Card>
          <CardBody>
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 py-3">
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(item)}>
                    <span className={item.readAt === null ? "block font-semibold" : "block"}>{item.title}</span>
                    <span className="block text-sm text-fg-muted">{item.body}</span>
                    <span className="block text-xs text-fg-muted">
                      <DateText value={item.createdAt} withTime />
                    </span>
                  </button>
                  {item.readAt === null ? <StatusBadge tone="info">Nova</StatusBadge> : null}
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}
    </>
  );
}
