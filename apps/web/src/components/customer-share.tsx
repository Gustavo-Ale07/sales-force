import type { ApiSchema } from "@salesforce/contracts/client";
import { Button, Dialog, DialogClose, DialogContent, Input, StatusBadge, cn, formatDateTime, titleCase, toast, type Tone } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, Copy, ExternalLink, Mail, MessageCircle, Repeat } from "lucide-react";
import { PaperPlaneIcon } from "./paper-plane-icon";
import { useState } from "react";
import { createCustomerShareLink, createCustomerUsualShareLink, revokeShareLink } from "../lib/api-mutations";
import { customerShareLinksQueryOptions, customerUsualItemsQueryOptions, queryKeys } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { describeApiError } from "../lib/error-message";
import { QueryError } from "./query-error";

type ShareLink = ApiSchema<"ShareLinkView">;
type ShareLinkState = ShareLink["state"];

/** SHARE-1: the only text that goes out with the link. */
export function shareMessage(link: string): string {
  return `Olá! Segue o link para fazer seu pedido na Plac: ${link}`;
}

export const SHARE_EMAIL_SUBJECT = "Seu pedido na Plac";

export function whatsappUrl(link: string): string {
  return `https://wa.me/?text=${encodeURIComponent(shareMessage(link))}`;
}

export function mailtoUrl(link: string): string {
  return `mailto:?subject=${encodeURIComponent(SHARE_EMAIL_SUBJECT)}&body=${encodeURIComponent(shareMessage(link))}`;
}

const stateView: Record<ShareLinkState, { label: string; tone: Tone }> = {
  generated: { label: "Gerado", tone: "info" },
  opened: { label: "Aberto", tone: "warning" },
  answered: { label: "Respondido", tone: "success" },
  expired: { label: "Expirado", tone: "neutral" },
  revoked: { label: "Revogado", tone: "danger" },
};

/** What the seller can still act on: only links that can still be used. */
const revocable = (state: ShareLinkState) => state === "generated" || state === "opened";

function linkDates(link: ShareLink): string {
  const parts = [`Criado ${formatDateTime(link.createdAt)}`];
  if (link.openedAt) parts.push(`Aberto ${formatDateTime(link.openedAt)}`);
  if (link.usedAt) parts.push(`Respondido ${formatDateTime(link.usedAt)}`);
  if (link.revokedAt) parts.push(`Revogado ${formatDateTime(link.revokedAt)}`);
  if (link.state === "generated" || link.state === "opened" || link.state === "expired") parts.push(`Expira ${formatDateTime(link.expiresAt)}`);
  return parts.join(" · ");
}

function fail(error: unknown, title: string) {
  const failure = describeApiError(error, title);
  toast({ title: failure.title, description: failure.description, tone: "danger" });
}

export interface CustomerShareControlProps {
  customerCode: number;
  customerName: string;
  /** `button`: "Link para o cliente montar" with label (start of the sale); `icon`: paper plane only (customer list). */
  variant: "button" | "icon";
  /** SHARE-1 "itens de sempre": also offers "Mandar itens de sempre" next to the button (customer record only). */
  usualItems?: boolean;
  className?: string;
}

/**
 * Generates the one-use order link and opens the share dialog. The token exists only in this component's memory while
 * the dialog is open: never in browser storage, never logged.
 */
export function CustomerShareControl({ customerCode, customerName, variant, usualItems = false, className }: CustomerShareControlProps) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<{ url: string } | null>(null);
  const [open, setOpen] = useState(false);
  const create = useMutation({
    mutationFn: (kind: "regular" | "usual") => (kind === "usual" ? createCustomerUsualShareLink(api, customerCode) : createCustomerShareLink(api, customerCode)),
    onSuccess: (response) => {
      setCreated({ url: `${window.location.origin}${response.path}` });
      setOpen(true);
      void queryClient.invalidateQueries({ queryKey: queryKeys.customerShareLinks(customerCode) });
    },
    onError: (error) => fail(error, "Não foi possível gerar o link"),
  });

  // The revoke confirmation takes the place of the dialog content (one modal, never two stacked).
  const [revoking, setRevoking] = useState<ShareLink | null>(null);
  const revoke = useMutation({
    mutationFn: (id: string) => revokeShareLink(api, id),
    onSuccess: async () => {
      setRevoking(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.customerShareLinks(customerCode) });
    },
    onError: (error) => {
      setRevoking(null);
      fail(error, "Não foi possível revogar o link");
    },
  });

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setCreated(null);
      setRevoking(null);
      create.reset();
    }
  };

  const generate = (kind: "regular" | "usual" = "regular") => {
    if (!create.isPending) create.mutate(kind);
  };

  // The usual-items button is shown only once the server says the customer has the history for it.
  const usualQuery = useQuery({ ...customerUsualItemsQueryOptions(api, customerCode), enabled: usualItems && variant === "button" });
  const showUsual = usualItems && variant === "button" && usualQuery.data?.available === true;
  const creatingUsual = create.isPending && create.variables === "usual";

  return (
    <>
      {variant === "button" ? (
        <>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={className}
            loading={create.isPending && !creatingUsual}
            disabled={create.isPending}
            leftIcon={<PaperPlaneIcon size={14} />}
            onClick={() => generate()}
          >
            Link para o cliente montar
          </Button>
          {showUsual ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className={className}
              loading={creatingUsual}
              disabled={create.isPending}
              leftIcon={<Repeat size={14} aria-hidden="true" />}
              onClick={() => generate("usual")}
            >
              Mandar itens de sempre
            </Button>
          ) : null}
        </>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("size-11 shrink-0 rounded-full border-0 bg-transparent p-0 text-[var(--sf-navy)] shadow-none hover:bg-surface-2", className)}
          loading={create.isPending}
          disabled={create.isPending}
          aria-label="Link para o cliente montar"
          title="Link para o cliente montar"
          onClick={(event) => {
            event.stopPropagation();
            generate("regular");
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {create.isPending ? null : <PaperPlaneIcon size={20} />}
        </Button>
      )}
      <Dialog open={open} onOpenChange={onOpenChange}>
        {open ? (
          <DialogContent
            title={revoking ? "Revogar o link?" : "Link para o cliente montar"}
            description={revoking ? `Criado ${formatDateTime(revoking.createdAt)}` : titleCase(customerName)}
            className="max-w-xl"
            // Portal events still bubble through the React tree: keep clicks/keys from activating the customer row.
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            footer={
              revoking ? (
                <>
                  <Button variant="secondary" disabled={revoke.isPending} onClick={() => setRevoking(null)}>
                    Manter
                  </Button>
                  <Button variant="danger" loading={revoke.isPending} disabled={revoke.isPending} onClick={() => revoke.mutate(revoking.id)}>
                    Revogar
                  </Button>
                </>
              ) : (
                <DialogClose asChild>
                  <Button variant="secondary">Fechar</Button>
                </DialogClose>
              )
            }
          >
            {revoking ? null : (
              <>
                {created ? <ShareActions url={created.url} /> : null}
                <ShareLinksList customerCode={customerCode} onRevoke={setRevoking} />
              </>
            )}
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

function ShareActions({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast({ title: "Link copiado", tone: "success" });
    } catch {
      toast({ title: "Não foi possível copiar o link", tone: "danger" });
    }
  };
  return (
    <section aria-label="Novo link" className="flex flex-col gap-2">
      <Input readOnly value={url} aria-label="Link do pedido" onFocus={(event) => event.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="primary" size="sm" leftIcon={copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} onClick={() => void copy()}>
          Copiar o link
        </Button>
        <Button asChild variant="secondary" size="sm">
          <a href={whatsappUrl(url)} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={14} aria-hidden="true" />
            WhatsApp
          </a>
        </Button>
        <Button asChild variant="secondary" size="sm">
          <a href={mailtoUrl(url)}>
            <Mail size={14} aria-hidden="true" />
            E-mail
          </a>
        </Button>
      </div>
    </section>
  );
}

function ShareLinksList({ customerCode, onRevoke }: { customerCode: number; onRevoke: (link: ShareLink) => void }) {
  const api = useApi();
  const query = useQuery(customerShareLinksQueryOptions(api, customerCode));
  const items = query.data?.items ?? [];

  return (
    <section aria-label="Links do cliente" className="mt-4 flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold text-fg">Links</h3>
      {query.isPending ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          Carregando…
        </p>
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
      ) : items.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">Nenhum link</p>
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {items.map((link) => {
            const view = stateView[link.state];
            return (
              <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="flex items-center gap-2">
                    <StatusBadge tone={view.tone}>{view.label}</StatusBadge>
                    {link.state === "answered" && link.orderId ? (
                      <Link to="/pedidos/$id" params={{ id: link.orderId }} className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">
                        <ExternalLink size={13} aria-hidden="true" />
                        Pedido
                      </Link>
                    ) : null}
                  </span>
                  <span className="text-xs text-fg-muted">{linkDates(link)}</span>
                </div>
                {revocable(link.state) ? (
                  <Button type="button" variant="secondary" size="sm" onClick={() => onRevoke(link)}>
                    Revogar
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
