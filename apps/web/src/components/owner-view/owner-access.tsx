import { Button, Card, CardBody, CardHeader, EmptyState, Input, LoadingPanel, Switch, titleCase } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { ownerAccessQueryOptions, ownerAccountsQueryOptions, ownerViewKeys } from "../../lib/owner-view";
import { ActionErrorPopup } from "../error-popup";
import { QueryError } from "../query-error";

const ROLES: Record<string, string> = { admin: "Administrador", manager: "Gerente", seller: "Vendedor" };

/** Parâmetros (administrator only): who sees the owner view. The list starts with nobody. */
export function OwnerAccessSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(ownerAccountsQueryOptions(api));
  /** What was typed and not saved yet, per person. */
  const [emails, setEmails] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: ({ accountId, granted, email }: { accountId: string; granted: boolean; email?: string }) =>
      callApi(() => api.PUT("/owner-view/accounts/{accountId}", { params: { path: { accountId } }, body: { granted, ...(email ? { email } : {}) } })),
    onSuccess: async (accounts) => {
      queryClient.setQueryData(ownerViewKeys.accounts, accounts);
      // The administrator may have changed their own grant.
      await queryClient.invalidateQueries({ queryKey: ownerViewKeys.access });
    },
  });
  if (query.isPending) return <LoadingPanel title="Carregando as pessoas…" lines={4} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar as pessoas" />
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title="Visão do dono" />
      <CardBody>
        {query.data.accounts.length === 0 ? (
          <EmptyState compact title="Nenhuma pessoa" />
        ) : (
          <ul className="m-0 list-none divide-y divide-line p-0">
            {query.data.accounts.map((person) => {
              const saving = save.isPending && save.variables.accountId === person.accountId;
              const email = emails[person.accountId] ?? person.email ?? "";
              const changed = person.granted && email.trim() !== "" && email.trim() !== (person.email ?? "");
              return (
                <li key={person.accountId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 flex-1 basis-32">
                    <span className="block text-sm font-semibold">{titleCase(person.name)}</span>
                    <span className="block text-xs text-fg-muted">{ROLES[person.role] ?? person.role}</span>
                  </span>
                  <form
                    className="order-last flex w-full min-w-0 gap-2 sm:order-none sm:w-80"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (changed) save.mutate({ accountId: person.accountId, granted: true, email: email.trim() });
                    }}
                  >
                    <Input
                      type="email"
                      aria-label={`E-mail de ${titleCase(person.name)}`}
                      placeholder="E-mail do resumo"
                      value={email}
                      onChange={(event) => setEmails((typed) => ({ ...typed, [person.accountId]: event.target.value }))}
                      className="min-w-0 flex-1"
                    />
                    {changed ? (
                      <Button type="submit" variant="secondary" loading={saving} disabled={save.isPending}>
                        Salvar
                      </Button>
                    ) : null}
                  </form>
                  <Switch
                    aria-label={`Visão do dono para ${titleCase(person.name)}`}
                    aria-busy={saving}
                    checked={saving ? save.variables.granted : person.granted}
                    disabled={save.isPending}
                    onCheckedChange={(granted) => save.mutate({ accountId: person.accountId, granted, email: email.trim() })}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </CardBody>
      <ActionErrorPopup error={save.error} title="Não foi possível mudar o acesso" onClose={() => save.reset()} />
    </Card>
  );
}

/** "Meu perfil": the 7h summary, only for who sees the owner view. */
export function OwnerDigestCard() {
  const api = useApi();
  const queryClient = useQueryClient();
  const access = useQuery(ownerAccessQueryOptions(api));
  const save = useMutation({
    mutationFn: (enabled: boolean) => callApi(() => api.PUT("/owner-view/digest", { body: { enabled } })),
    onSuccess: (next) => queryClient.setQueryData(ownerViewKeys.access, next),
  });
  if (access.data?.granted !== true) return null;
  return (
    <Card>
      <CardHeader title="Avisos" />
      <CardBody>
        <Switch
          label="Resumo do dia às 7h"
          aria-busy={save.isPending}
          checked={save.isPending ? save.variables : access.data.digestEnabled}
          disabled={save.isPending}
          onCheckedChange={(enabled) => save.mutate(enabled)}
        />
      </CardBody>
      <ActionErrorPopup error={save.error} title="Não foi possível mudar o aviso" onClose={() => save.reset()} />
    </Card>
  );
}
