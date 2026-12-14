import { Button, Dialog, DialogContent, Input, Skeleton, cn, titleCase } from "@salesforce/ui";
import { normalizeTrackingCode } from "@salesforce/domain";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  CalendarDays,
  Check,
  ClipboardCheck,
  Clock,
  FileText,
  Inbox,
  MessageCircle,
  Package,
  PackageOpen,
  Receipt,
  Truck,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DEFAULT_MARK_URL } from "../lib/brand";
import { errorStatus } from "../lib/http-error";
import { fetchTracking, formatHistoryTime, formatOrderDate, type TrackingStep, type TrackingView } from "../lib/public-tracking";

/**
 * Public order tracking `/acompanhar` and `/acompanhar/<code>`: no login, no server code, no cookies. Reads only the
 * fields of `TrackingView`; the code never reaches web storage, logs or the Referer header.
 */

const TAB_TITLE = "Acompanhar pedido";
const REFRESH_MS = 30_000;

/** Robots and referrer meta for these pages only; the code must not travel in a Referer nor be indexed. */
function usePrivatePageMeta() {
  useEffect(() => {
    const created: HTMLMetaElement[] = [];
    for (const [name, content] of [
      ["robots", "noindex, nofollow"],
      ["referrer", "no-referrer"],
    ] as const) {
      const meta = document.createElement("meta");
      meta.name = name;
      meta.content = content;
      document.head.append(meta);
      created.push(meta);
    }
    const previousTitle = document.title;
    document.title = TAB_TITLE;
    return () => {
      for (const meta of created) meta.remove();
      document.title = previousTitle;
    };
  }, []);
}

type Popup = { title: string; message: string; retry?: () => void } | null;

const NOT_FOUND_POPUP: NonNullable<Popup> = {
  title: "Pedido não encontrado",
  message: "Confira o código no e-mail ou fale com o seu representante.",
};
const RATE_LIMIT_POPUP: NonNullable<Popup> = { title: "Muitas tentativas", message: "Aguarde um minuto e tente de novo." };

/* ---------- shell ---------- */

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header data-surface="navy" className="relative bg-[var(--sf-navy)] text-white">
        <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 pb-7 pt-4">
          <img src={DEFAULT_MARK_URL} alt="" aria-hidden="true" referrerPolicy="no-referrer" className="size-11 shrink-0 rounded-full" />
        </div>
        <svg aria-hidden="true" viewBox="0 0 1440 24" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 block h-4 w-full">
          <path d="M0 24V14C300 -6 760 -4 1440 16V24Z" fill="var(--sf-red)" />
        </svg>
      </header>
      {children}
    </div>
  );
}

function ErrorPopup({ popup, onClose }: { popup: Popup; onClose: () => void }) {
  return (
    <Dialog open={popup !== null} onOpenChange={(open) => !open && onClose()}>
      {popup ? (
        <DialogContent
          title={popup.title}
          footer={
            <div className="flex gap-2">
              {popup.retry ? (
                <Button
                  variant="primary"
                  className="min-h-11 rounded-full px-5"
                  onClick={() => {
                    onClose();
                    popup.retry?.();
                  }}
                >
                  Tentar novamente
                </Button>
              ) : null}
              <Button variant={popup.retry ? "secondary" : "primary"} className="min-h-11 min-w-28 rounded-full" onClick={onClose}>
                Fechar
              </Button>
            </div>
          }
        >
          <p className="m-0 text-sm text-fg" role="alert">
            {popup.message}
          </p>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/* ---------- start screen ---------- */

function CodeForm({ initial, onSubmit, onInvalid }: { initial: string; onSubmit: (code: string) => void; onInvalid: () => void }) {
  const [text, setText] = useState(initial);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = normalizeTrackingCode(text);
    if (code === null) return onInvalid();
    onSubmit(code);
  };
  return (
    <main className="mx-auto flex w-full max-w-sm flex-col px-5 pb-10 pt-10">
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="tracking-code" className="text-sm font-semibold text-[#0b1436]">
            Código do pedido
          </label>
          <Input
            id="tracking-code"
            name="code"
            value={text}
            onChange={(event) => setText(event.target.value.toUpperCase())}
            placeholder="PLC-XXXXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={20}
            className="h-14 rounded-[10px] border-transparent bg-[#eef2f6] text-[19px] font-semibold tracking-[0.08em] hover:border-line-strong focus-visible:bg-white"
          />
        </div>
        <Button type="submit" variant="primary" size="lg" block className="h-14 rounded-[10px] bg-[#de0219] text-[18px] font-bold hover:bg-[#c90116]">
          Ver meu pedido
        </Button>
      </form>
    </main>
  );
}

export function TrackingHomePage() {
  usePrivatePageMeta();
  const navigate = useNavigate();
  const [popup, setPopup] = useState<Popup>(null);
  return (
    <Shell>
      <CodeForm
        initial=""
        onSubmit={(code) => void navigate({ to: "/acompanhar/$code", params: { code } })}
        onInvalid={() => setPopup(NOT_FOUND_POPUP)}
      />
      <ErrorPopup popup={popup} onClose={() => setPopup(null)} />
    </Shell>
  );
}

/* ---------- status screen ---------- */

export function TrackingPage() {
  const { code: raw } = useParams({ strict: false }) as { code: string };
  usePrivatePageMeta();
  const navigate = useNavigate();
  const code = normalizeTrackingCode(raw);
  const query = useQuery({
    queryKey: ["public-tracking", code],
    queryFn: () => fetchTracking(code as string),
    enabled: code !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: REFRESH_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  const [dismissed, setDismissed] = useState(false);

  const view = query.data;
  if (view) return <StatusView view={view} />;

  if (query.isPending && code !== null) return <LoadingScreen />;

  // No data: a bad/unknown code, a rate limit or a network failure send the person back to the start screen.
  const status = code === null ? 404 : errorStatus(query.error);
  const popup: Popup =
    status === 404 ? NOT_FOUND_POPUP : status === 429 ? RATE_LIMIT_POPUP : { title: "Sem conexão", message: "Verifique a internet e tente novamente.", retry: () => void query.refetch() };
  return (
    <Shell>
      <CodeForm
        initial={raw}
        onSubmit={(next) => (next === code ? void query.refetch() : void navigate({ to: "/acompanhar/$code", params: { code: next } }))}
        onInvalid={() => setDismissed(false)}
      />
      <ErrorPopup popup={dismissed ? null : popup} onClose={() => setDismissed(true)} />
    </Shell>
  );
}

function LoadingScreen() {
  return (
    <Shell>
      <div role="status" aria-busy="true" aria-label="Carregando" className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    </Shell>
  );
}

const STEP_ICONS: Record<TrackingStep["key"], LucideIcon> = {
  received: Inbox,
  review: ClipboardCheck,
  separation: PackageOpen,
  invoiced: Receipt,
};

const STATE_TEXT: Record<TrackingStep["state"], string> = { done: "Concluída", current: "Etapa atual", upcoming: "Pendente" };

function StatusView({ view }: { view: TrackingView }) {
  const current = view.steps.find((step) => step.state === "current");
  const CurrentIcon = view.inAnalysis ? Clock : current ? STEP_ICONS[current.key] : Inbox;
  const currentLabel = view.inAnalysis ? "Em análise" : (current?.label ?? view.steps.at(-1)?.label ?? "");
  const history = [...view.history].reverse();
  const whatsapp = view.seller?.whatsappUrl && /^https:\/\//i.test(view.seller.whatsappUrl) ? view.seller.whatsappUrl : null;

  return (
    <Shell>
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-5">
        <section aria-labelledby="tracking-title" className="flex flex-col gap-3">
          <div>
            <h1 id="tracking-title" className="m-0 text-2xl font-bold leading-tight text-[#0b1436]">
              Pedido {view.orderNumber}
            </h1>
            <p className="m-0 mt-1 text-base text-fg-muted">{titleCase(view.customerName)}</p>
          </div>
          <p
            data-testid="current-stage"
            className="m-0 inline-flex w-fit items-center gap-2 rounded-full bg-[var(--sf-navy)] px-4 py-2 text-base font-semibold text-white"
          >
            <CurrentIcon size={20} aria-hidden="true" />
            <span className="sr-only">Situação:</span>
            {currentLabel}
          </p>
        </section>

        <section aria-label="Etapas" className="rounded-xl border border-line bg-surface p-4">
          <ol data-layout="stepper" className="m-0 flex list-none flex-col p-0 md:flex-row">
            {view.steps.map((step, index) => (
              <StepItem key={step.key} step={step} last={index === view.steps.length - 1} analysis={view.inAnalysis && step.state === "current"} />
            ))}
          </ol>
        </section>

        <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
          <section aria-labelledby="history-title" className="rounded-xl border border-line bg-surface p-4">
            <h2 id="history-title" className="m-0 text-sm font-semibold uppercase tracking-wide text-fg-muted">
              Histórico
            </h2>
            <ul className="m-0 mt-3 flex list-none flex-col gap-2.5 p-0">
              {history.map((entry, index) => (
                <li key={`${entry.at}-${index}`} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="font-medium">{entry.label}</span>
                  <time dateTime={entry.at} className="whitespace-nowrap text-fg-muted">
                    {formatHistoryTime(entry.at)}
                  </time>
                </li>
              ))}
            </ul>
          </section>

          <div className="flex flex-col gap-5">
            <section aria-label="Dados do pedido" className="rounded-xl border border-line bg-surface p-4">
              <dl className="m-0 flex flex-col gap-3 text-sm">
                <Fact icon={CalendarDays} label="Data do pedido" value={formatOrderDate(view.orderDate)} />
                <Fact icon={Package} label="Itens" value={String(view.itemCount)} />
                {view.invoiceNumber !== null ? <Fact icon={FileText} label="Nota fiscal" value={String(view.invoiceNumber)} /> : null}
                {view.carrierName ? <Fact icon={Truck} label="Transportadora" value={titleCase(view.carrierName)} /> : null}
              </dl>
            </section>

            {view.seller ? (
              <section aria-label="Representante" className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4">
                <p className="m-0 flex items-center gap-2 text-base font-semibold">
                  <UserRound size={18} aria-hidden="true" className="shrink-0 text-fg-muted" />
                  <span className="sr-only">Representante</span>
                  {view.seller.name}
                </p>
                {whatsapp ? (
                  <a
                    href={whatsapp}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-[#de0219] px-5 text-sm font-bold text-white outline-none hover:bg-[#c90116] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <MessageCircle size={18} aria-hidden="true" />
                    Falar com {view.seller.name}
                  </a>
                ) : null}
              </section>
            ) : null}
          </div>
        </div>
      </main>
    </Shell>
  );
}

function Fact({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="flex items-center gap-2 text-fg-muted">
        <Icon size={16} aria-hidden="true" />
        {label}
      </dt>
      <dd className="m-0 font-semibold">{value}</dd>
    </div>
  );
}

function StepItem({ step, last, analysis }: { step: TrackingStep; last: boolean; analysis: boolean }) {
  const Icon = analysis ? Clock : STEP_ICONS[step.key];
  const done = step.state === "done";
  const current = step.state === "current";
  return (
    <li
      data-state={step.state}
      aria-current={current ? "step" : undefined}
      className="relative flex items-start gap-3 pb-6 last:pb-0 md:flex-1 md:flex-col md:gap-2 md:pb-0"
    >
      {!last ? (
        <span
          aria-hidden="true"
          className={cn(
            "absolute left-[17px] top-10 bottom-1 w-0.5 md:bottom-auto md:left-11 md:right-1 md:top-[17px] md:h-0.5 md:w-auto",
            done ? "bg-ok" : "bg-line-strong",
          )}
        />
      ) : null}
      <span
        aria-hidden="true"
        className={cn(
          "relative z-[1] flex size-9 shrink-0 items-center justify-center rounded-full",
          done && "bg-ok text-white",
          current && "bg-[var(--sf-navy)] text-white ring-4 ring-[var(--sf-navy)]/15",
          step.state === "upcoming" && "bg-surface-3 text-fg-muted",
        )}
      >
        {done ? <Check size={20} strokeWidth={3} /> : <Icon size={18} />}
      </span>
      <span className="flex min-h-9 flex-col justify-center md:min-h-0">
        <span className={cn("text-sm", current ? "font-bold text-[var(--sf-navy)]" : done ? "font-semibold text-fg" : "font-medium text-fg-muted")}>
          {analysis ? "Em análise" : step.label}
        </span>
        <span className="sr-only">{STATE_TEXT[step.state]}</span>
      </span>
    </li>
  );
}
