import { canUseCommercial } from "@salesforce/contracts";
import { Alert, Button, Card, CardBody, CardHeader, KeyValue, KeyValueList, PageHeader, SkeletonLines, titleCase } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { OwnerDigestCard } from "../components/owner-view/owner-access";
import { ProfilePhotoControls } from "../components/profile-photo-controls";
import { QueryError } from "../components/query-error";
import { useSyncState } from "../components/sync-indicator";
import { formatLastSync, type SyncDotColor } from "../lib/sync-indicator";
import { RefreshDataDialog } from "../components/refresh-data-dialog";
import { useAppServices } from "../lib/app-context";
import { productVersionOf } from "../lib/app-version";
import { sessionQueryOptions } from "../lib/auth-client";
import { isOperationsRole } from "../lib/operations-role";

/**
 * "Perfil": read-only view of the signed-in account, from the session the server already returns
 * (`GET /auth/session`). Nothing here is editable: there is no endpoint to change the account, the password or the
 * seller link, and those are administered outside this screen (CFG-2 for the seller link).
 */
/** Text colour of the situation sentence (same states as the header arrows; darker tones for the white card). */
const SITUATION_TEXT: Record<SyncDotColor, string> = { green: "text-[#17693d]", yellow: "text-[#9a5b00]", red: "text-[#d10108]" };

/** "Sincronização" block (same colour table as the header dot) with the "sync now" button. */
function SyncBlock({ role }: { role: string }) {
  const { view, situation, online, dataAsOf, pendingCount, attentionCount, dialogOpen, setDialogOpen } = useSyncState(role);
  return (
    <Card>
      <CardHeader title="Sincronização" />
      <CardBody>
        {/* One line, as in the app: when all is well the time of the last sync is the line; a problem adds its sentence. */}
        {situation.color !== "green" ? <p className={`m-0 mb-1 text-sm font-semibold ${SITUATION_TEXT[situation.color]}`}>{situation.text}</p> : null}
        <p className="m-0 mb-2 text-sm">{dataAsOf === null ? formatLastSync(null) : `Última sincronização ${formatLastSync(dataAsOf)}`}</p>
        {pendingCount > 0 || attentionCount > 0 ? (
          <KeyValueList>
            {pendingCount > 0 ? <KeyValue label="Alterações pendentes">{pendingCount}</KeyValue> : null}
            {attentionCount > 0 ? <KeyValue label="Pedidos que precisam de atenção">{attentionCount}</KeyValue> : null}
          </KeyValueList>
        ) : null}
        <div className="mt-3">
          <Button type="button" variant="secondary" disabled={view.spinning || !online} onClick={() => setDialogOpen(true)}>
            {view.spinning ? "Sincronizando…" : "Sincronizar agora"}
          </Button>
        </div>
        <RefreshDataDialog open={dialogOpen} role={role} onClose={() => setDialogOpen(false)} />
      </CardBody>
    </Card>
  );
}

export function ProfilePage() {
  const { config, authClient } = useAppServices();
  const query = useQuery(sessionQueryOptions(authClient));

  if (query.isPending) {
    return (
      <>
        <PageHeader title="Perfil" />
        <div aria-busy="true">
          <SkeletonLines lines={5} label="Carregando perfil…" />
        </div>
      </>
    );
  }
  if (query.isError) {
    return (
      <>
        <PageHeader title="Perfil" />
        <Card>
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar o perfil" />
        </Card>
      </>
    );
  }
  const user = query.data;
  if (!user) {
    // The route guard sends anonymous visitors to the login; this only covers a session that ended while the page was open.
    return (
      <>
        <PageHeader title="Perfil" />
        <Alert tone="warning" title="Sessão encerrada">
          Entre novamente para ver o seu perfil.
        </Alert>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={titleCase(user.name)}
        description={user.roleLabel ?? user.role}
      />
      <Card>
        <CardBody>
          <ProfilePhotoControls user={user} />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Minha conta" />
        <CardBody>
          <KeyValueList>
            <KeyValue label="Usuário">{user.username}</KeyValue>
          </KeyValueList>
        </CardBody>
      </Card>

      {canUseCommercial(user.role) ? <OwnerDigestCard /> : null}

      {isOperationsRole(user.role) ? null : <SyncBlock role={user.role} />}
      <Card>
        <CardHeader title="Sobre" />
        <CardBody>
          <KeyValueList>
            <KeyValue label="Aplicativo">Force</KeyValue>
            <KeyValue label="Versão">{productVersionOf(config.releaseChannel)}</KeyValue>
            {config.authMode === "dev" ? <KeyValue label="Ambiente">DEV</KeyValue> : null}
          </KeyValueList>
        </CardBody>
      </Card>
    </>
  );
}
