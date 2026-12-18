import { Button, Card, CardBody, CardHeader, EmptyState, Input, LoadingPanel, Switch, titleCase } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { ownerAccessQueryOptions, ownerAccountsQueryOptions, ownerViewKeys } from "../../lib/owner-view";
import { ActionErrorPopup } from "../error-popup";
import { QueryError } from "../query-error";

const ROLES: Record<string, string> = { admin: "Administrador", manager: "Gerente", seller: "Vendedor" };

/** "a@x.com, b@y.com" (or one per line) to the list of addresses, lower case, without repeats. */
export function parseAddresses(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((part) => part.trim().toLowerCase()).filter((part) => part !== ""))];
}

const sameAddresses = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((address) => b.includes(address));

/** Parâmetros (who may release the owner view): who sees it, and who only receives the 7h summary by e-mail. */
export function OwnerAccessSettings() {
  return (
    <div className="flex flex-col gap-3">
      <OwnerPeople />
      <OwnerRecipients />
    </div>
  );
}

/** Who sees the owner view. The list starts with nobody. */
function OwnerPeople() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(ownerAccountsQueryOptions(api));
  /** What was typed and not saved yet, per person. */
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [others, setOthers] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: ({ accountId, granted, email, extraEmails }: { accountId: string; granted: boolean; email?: string; extraEmails?: string[] }) =>
      callApi(() =>
        api.PUT("/owner-view/accounts/{accountId}", {
          params: { path: { accountId } },
          body: { granted, ...(email ? { email } : {}), ...(extraEmails === undefined ? {} : { extraEmails }) },
        }),
      ),
    onSuccess: async (accounts, { accountId }) => {
      queryClient.setQueryData(ownerViewKeys.accounts, accounts);
      // What was typed is now what the server holds.
      setEmails(({ [accountId]: _typed, ...rest }) => rest);
      setOthers(({ [accountId]: _typed, ...rest }) => rest);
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
              const otherText = others[person.accountId] ?? person.extraEmails.join(", ");
              const emailChanged = email.trim() !== "" && email.trim() !== (person.email ?? "");
              const othersChanged = !sameAddresses(parseAddresses(otherText), person.extraEmails);
              const changed = person.granted && (emailChanged || othersChanged);
              return (
                <li key={person.accountId} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0 flex-1 basis-32">
                    <span className="block text-sm font-semibold">{titleCase(person.name)}</span>
                    <span className="block text-xs text-fg-muted">{ROLES[person.role] ?? person.role}</span>
                  </span>
                  <form
                    className="order-last flex w-full min-w-0 flex-col gap-2 sm:order-none sm:w-80"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (changed) {
                        save.mutate({ accountId: person.accountId, granted: true, email: email.trim(), ...(othersChanged ? { extraEmails: parseAddresses(otherText) } : {}) });
                      }
                    }}
                  >
                    <Input
                      type="email"
                      aria-label={`E-mail de ${titleCase(person.name)}`}
                      placeholder="E-mail do resumo"
                      value={email}
                      onChange={(event) => setEmails((typed) => ({ ...typed, [person.accountId]: event.target.value }))}
                      className="min-w-0"
                    />
                    {person.granted ? (
                      <Input
                        aria-label={`Outros e-mails de ${titleCase(person.name)}`}
                        placeholder="Outros e-mails, separados por vírgula"
                        value={otherText}
                        onChange={(event) => setOthers((typed) => ({ ...typed, [person.accountId]: event.target.value }))}
                        className="min-w-0"
                      />
                    ) : null}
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

/** Addresses with no account in the Force and no access to the screen that still get the 7h summary by e-mail. */
function OwnerRecipients() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery(ownerAccountsQueryOptions(api));
  const [typed, setTyped] = useState("");
  const save = useMutation({
    mutationFn: (emails: string[]) => callApi(() => api.PUT("/owner-view/recipients", { body: { emails } })),
    onSuccess: (accounts) => {
      queryClient.setQueryData(ownerViewKeys.accounts, accounts);
      setTyped("");
    },
  });
  if (!query.data) return null;
  const recipients = query.data.recipients;
  const adding = parseAddresses(typed);
  return (
    <Card>
      <CardHeader title="Só recebem o resumo por e-mail" />
      <CardBody className="flex flex-col gap-3">
        <form
          className="flex w-full gap-2 sm:w-96"
          onSubmit={(event) => {
            event.preventDefault();
            if (adding.length > 0) save.mutate([...new Set([...recipients, ...adding])]);
          }}
        >
          <Input type="email" multiple aria-label="E-mail que só recebe o resumo" placeholder="E-mail" value={typed} onChange={(event) => setTyped(event.target.value)} className="min-w-0 flex-1" />
          <Button type="submit" variant="secondary" loading={save.isPending} disabled={adding.length === 0 || save.isPending}>
            Adicionar
          </Button>
        </form>
        {recipients.length === 0 ? (
          <EmptyState compact title="Nenhum e-mail" />
        ) : (
          <ul aria-label="E-mails que só recebem o resumo" className="m-0 list-none divide-y divide-line p-0">
            {recipients.map((address) => (
              <li key={address} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0 truncate text-sm">{address}</span>
                <Button variant="ghost" size="sm" aria-label={`Remover ${address}`} disabled={save.isPending} onClick={() => save.mutate(recipients.filter((other) => other !== address))}>
                  <X size={14} aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <ActionErrorPopup error={save.error} title="Não foi possível salvar o e-mail" onClose={() => save.reset()} />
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
