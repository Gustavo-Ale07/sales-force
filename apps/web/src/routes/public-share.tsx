import { MinimumOrderDialog } from "../components/minimum-order-dialog";
import { Button, Dialog, DialogContent, Skeleton, Textarea, cn, formatMoney, titleCase } from "@salesforce/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { CircleCheck, ImageOff, Link2Off, Minus, Plus, Search, ShoppingCart, ThumbsUp, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FilterSheet, type FilterSheetSection, type FilterSheetValues } from "../components/filter-sheet";
import { DEFAULT_MARK_URL } from "../lib/brand";
import { buildGroupModel } from "../lib/group-filter";
import { errorStatus } from "../lib/http-error";
import { isRemovalText, stepQuantity } from "../lib/quantity-stepper";
import { usePublicShareImage } from "../lib/public-share-image";
import {
  SHARE_NOTES_MAX_LENGTH,
  fetchSharePage,
  initialShareCart,
  issueItemIndex,
  matchesSearch,
  sendShareOrder,
  shareImageUrl,
  toShareItems,
  viewCart,
  type Cart,
  type CartLine,
  type ShareIssue,
  type SharePage,
  type ShareProduct,
} from "../lib/public-share";
import type { ApiRequestError } from "../lib/api";

/**
 * Public customer page `/p/<token>` (SHARE-1): no login, no server code, no cookies. The interface does not explain
 * anything: labels, icons and states only. The cart lives in memory only (never in web storage).
 */

const PRICE_FORMAT = { minFractionDigits: 2, maxFractionDigits: 6 } as const;

/** Robots and referrer meta for this page only; the token must not travel in a Referer nor be indexed. */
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
    document.title = "Pedido";
    return () => {
      for (const meta of created) meta.remove();
      document.title = previousTitle;
    };
  }, []);
}

type Popup = { title: string; message: string; items?: { name: string; message: string }[] } | null;

const GENERIC_POPUP: NonNullable<Popup> = { title: "Não foi possível concluir", message: "Tente novamente em instantes." };

export function PublicSharePage() {
  const { token } = useParams({ strict: false }) as { token: string };
  usePrivatePageMeta();
  const page = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => fetchSharePage(token),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const [sent, setSent] = useState(false);
  const [invalid, setInvalid] = useState(false);

  if (sent) return <SentScreen />;
  if (invalid || errorStatus(page.error) === 404) return <InvalidScreen />;
  if (page.isPending) return <LoadingScreen />;
  if (page.isError) return <LoadError status={errorStatus(page.error)} onRetry={() => void page.refetch()} retrying={page.isFetching} />;
  return <ShareContent token={token} page={page.data} onSent={() => setSent(true)} onInvalid={() => setInvalid(true)} />;
}

/* ---------- states ---------- */

function Shell({ children, bare }: { children: React.ReactNode; bare?: boolean }) {
  return <div className={cn("min-h-dvh bg-bg text-fg", bare && "flex flex-col")}>{children}</div>;
}

function Mark({ className }: { className?: string }) {
  return <img src={DEFAULT_MARK_URL} alt="" aria-hidden="true" referrerPolicy="no-referrer" className={cn("size-10 shrink-0 rounded-full", className)} />;
}

function InvalidScreen() {
  return (
    <Shell bare>
      <main className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-20 text-center" role="status">
        <Mark className="size-14" />
        <span aria-hidden="true" className="mt-4 flex size-14 items-center justify-center rounded-full bg-surface-3 text-fg-muted">
          <Link2Off size={26} />
        </span>
        <h1 className="m-0 text-xl font-semibold">Link inválido</h1>
      </main>
    </Shell>
  );
}

function SentScreen() {
  return (
    <Shell bare>
      <main className="flex min-h-dvh flex-1 flex-col items-center justify-center gap-4 px-6 text-center" role="status">
        <CircleCheck size={88} strokeWidth={1.5} className="text-ok" aria-hidden="true" />
        <h1 className="m-0 text-2xl font-semibold">Pedido enviado</h1>
      </main>
    </Shell>
  );
}

function LoadingScreen() {
  return (
    <Shell>
      <div role="status" aria-busy="true" aria-label="Carregando">
        <div data-surface="navy" className="bg-[var(--sf-navy)] px-4 py-3">
          <div className="mx-auto flex max-w-6xl items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-28" />
            </div>
          </div>
        </div>
        <div className="mx-auto max-w-6xl px-3 py-3">
          <Skeleton className="h-11 w-full rounded-full" />
          <div className="mt-3 flex gap-2 overflow-hidden">
            {[0, 1, 2, 3].map((n) => (
              <Skeleton key={n} className="h-11 w-24 shrink-0 rounded-full" />
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {Array.from({ length: 8 }, (_, n) => (
              <Skeleton key={n} className="h-72 rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    </Shell>
  );
}

function LoadError({ status, onRetry, retrying }: { status: number | undefined; onRetry: () => void; retrying: boolean }) {
  const [popup, setPopup] = useState(status === 429);
  return (
    <Shell bare>
      <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 py-20 text-center" role="alert">
        <Mark className="size-14" />
        <p className="m-0 text-lg font-semibold">Não foi possível carregar</p>
        <Button variant="primary" className="min-h-11 rounded-full px-6" onClick={onRetry} loading={retrying}>
          Tentar de novo
        </Button>
      </main>
      <ErrorPopup popup={popup ? GENERIC_POPUP : null} onClose={() => setPopup(false)} />
    </Shell>
  );
}

function ErrorPopup({ popup, onClose }: { popup: Popup; onClose: () => void }) {
  return (
    <Dialog open={popup !== null} onOpenChange={(open) => !open && onClose()}>
      {popup ? (
        <DialogContent
          title={popup.title}
          footer={
            <Button variant="primary" className="min-h-11 min-w-28 rounded-full" onClick={onClose}>
              Fechar
            </Button>
          }
        >
          <p className="m-0 text-sm text-fg" role="alert">
            {popup.message}
          </p>
          {popup.items?.length ? (
            <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
              {popup.items.map((item, index) => (
                <li key={index} className="rounded-lg border border-danger bg-danger-bg px-3 py-2 text-sm">
                  <span className="block font-semibold">{item.name}</span>
                  <span className="block text-fg-muted">{item.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

/* ---------- content ---------- */

function ShareContent({ token, page, onSent, onInvalid }: { token: string; page: SharePage; onSent: () => void; onInvalid: () => void }) {
  // "Itens de sempre": the link may open with a cart already filled (memory only); the customer edits it freely.
  const [cart, setCart] = useState<Cart>(() => initialShareCart(page));
  const prefilled = useMemo(() => initialShareCart(page).size > 0, [page]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterSheetValues>({ group: [], subgroup: [] });
  const [reviewing, setReviewing] = useState(false);
  const [notes, setNotes] = useState("");
  const [popup, setPopup] = useState<Popup>(null);
  const [badCodes, setBadCodes] = useState<ReadonlySet<number>>(new Set());

  const products = useMemo(() => new Map(page.items.map((item) => [item.code, item])), [page.items]);
  const view = useMemo(() => viewCart(cart, products), [cart, products]);

  const groupModel = useMemo(() => buildGroupModel(page.groups, page.items), [page.groups, page.items]);
  const filterSections = useMemo<FilterSheetSection[]>(
    () => [
      { key: "group", label: "Grupo", mode: "search", options: groupModel.groups },
      { key: "subgroup", label: "Subgrupo", mode: "search", options: (draft) => groupModel.subgroups(draft.group ?? []) },
    ],
    [groupModel],
  );
  const selection = useMemo(() => ({ group: filter.group ?? [], subgroup: filter.subgroup ?? [] }), [filter]);

  const shown = useMemo(
    () => page.items.filter((item) => groupModel.matches(selection, item.groupCode) && matchesSearch(item, search)),
    [page.items, groupModel, selection, search],
  );

  const setQuantity = useCallback((code: number, text: string | null) => {
    setBadCodes((current) => (current.has(code) ? new Set([...current].filter((c) => c !== code)) : current));
    setCart((current) => {
      const next = new Map(current);
      if (text === null) next.delete(code);
      else next.set(code, text);
      return next;
    });
  }, []);

  const [minimumQuestion, setMinimumQuestion] = useState<string | null>(null);
  const submit = useMutation({
    mutationFn: (accepted: boolean) => sendShareOrder(token, toShareItems(view), notes, accepted),
    onSuccess: () => {
      setCart(new Map());
      onSent();
    },
    onError: (error: ApiRequestError) => {
      if (error.status === 404) return onInvalid();
      if (error.status === 400 && error.issues.length > 0) {
        const minimum = (error.issues as ShareIssue[]).find((issue) => issue.code === "minimum_order" || issue.code === "minimum_order_warning");
        if (minimum?.code === "minimum_order_warning") return setMinimumQuestion(minimum.message ?? "");
        if (minimum) return setPopup({ title: "Pedido mínimo", message: minimum.message ?? "" });
        const sentLines = view.lines.filter((line) => line.quantity !== null);
        const bad = new Set<number>();
        const items: { name: string; message: string }[] = [];
        for (const issue of error.issues as ShareIssue[]) {
          const index = issueItemIndex(issue.path);
          const line = index === null ? undefined : sentLines[index];
          if (!line) continue;
          bad.add(line.product.code);
          items.push({ name: line.product.description, message: issue.message ?? "Item inválido." });
        }
        setBadCodes(bad);
        if (items.length > 0) return setPopup({ title: "Revise os itens", message: "Corrija os itens destacados.", items });
      }
      if (error.status === 0) return setPopup({ title: "Sem conexão", message: "Verifique a internet e tente novamente." });
      setPopup(GENERIC_POPUP);
    },
  });

  const cartCount = view.lines.length;
  const canSend = view.invalidCount === 0 && view.validCount > 0 && !submit.isPending;
  const total = view.ipi.grandTotalEstimated;

  return (
    <Shell>
      <header data-surface="navy" className="bg-[var(--sf-navy)] text-white">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Mark className="size-11" />
          <div className="min-w-0">
            <h1 className="m-0 line-clamp-2 text-base font-semibold leading-tight">{titleCase(page.customerName)}</h1>
            <p className="m-0 mt-0.5 flex items-center gap-1.5 truncate text-sm text-white/80">
              <UserRound size={14} aria-hidden="true" className="shrink-0" />
              <span className="sr-only">Representante</span>
              <span className="truncate">{page.sellerName}</span>
            </p>
          </div>
        </div>
        <div className="h-[3px] bg-[var(--sf-red)]" aria-hidden="true" />
      </header>

      <div className="sticky top-0 z-20 border-b border-line bg-surface">
        <div className="mx-auto max-w-6xl px-3 pt-2.5">
          <div className="flex items-center gap-2 pb-2.5">
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">Buscar produto</span>
            <Search size={18} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-fg-muted" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar"
              autoComplete="off"
              className="h-11 w-full rounded-full border border-line-strong bg-surface pl-10 pr-4 text-base outline-none placeholder:text-fg-faint focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          {groupModel.groups.length > 0 ? <FilterSheet sections={filterSections} value={filter} onApply={setFilter} buttonClassName="rounded-full px-4" /> : null}
          </div>
        </div>
      </div>

      <main className={cn("mx-auto max-w-6xl px-3 pt-3", cartCount > 0 ? "pb-28" : "pb-8")}>
        {shown.length === 0 ? (
          <p className="m-0 py-16 text-center text-sm text-fg-muted" role="status">
            Nenhum produto
          </p>
        ) : (
          <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((product) => (
              <li key={product.code} className="min-w-0">
                <ProductCard token={token} product={product} text={cart.get(product.code)} onChange={setQuantity} />
              </li>
            ))}
          </ul>
        )}
      </main>

      {cartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-overlay">
          <div className="mx-auto flex max-w-6xl items-center gap-3 px-3 py-2.5">
            <div className="min-w-0 flex-1" aria-live="polite">
              <p className="m-0 flex items-center gap-1.5 text-sm text-fg-muted">
                <ShoppingCart size={16} aria-hidden="true" />
                <span className="sr-only">Itens</span>
                <span className="font-semibold text-fg" data-testid="cart-count">
                  {cartCount}
                </span>
              </p>
              <p className="m-0 whitespace-nowrap text-base font-bold leading-tight sm:text-lg" data-testid="cart-total">
                {formatMoney(total)}
              </p>
            </div>
            <Button variant={prefilled ? "secondary" : "primary"} className="min-h-11 rounded-full px-5" onClick={() => setReviewing(true)}>
              Revisar pedido
            </Button>
            {prefilled ? (
              <Button
                variant="primary"
                className="min-h-11 rounded-full px-5"
                disabled={!canSend}
                loading={submit.isPending}
                leftIcon={<ThumbsUp size={18} aria-hidden="true" />}
                onClick={() => submit.mutate(false)}
              >
                Gostei, pode enviar
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <MinimumOrderDialog
        message={minimumQuestion}
        onCancel={() => setMinimumQuestion(null)}
        onConfirm={() => {
          setMinimumQuestion(null);
          submit.mutate(true);
        }}
      />
      <Dialog open={reviewing} onOpenChange={setReviewing}>
        <DialogContent
          title="Pedido"
          className="left-0 top-0 h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 rounded-none"
          footer={
            <div className="flex w-full flex-col gap-3">
              <Totals view={view} />
              <Button
                variant="primary"
                size="lg"
                block
                className="min-h-12 rounded-full"
                disabled={!canSend}
                loading={submit.isPending}
                onClick={() => submit.mutate(false)}
              >
                Enviar pedido
              </Button>
            </div>
          }
        >
          {cartCount === 0 ? (
            <p className="m-0 py-10 text-center text-sm text-fg-muted" role="status">
              Nenhum item
            </p>
          ) : (
            <div className="mx-auto flex max-w-2xl flex-col gap-4">
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {view.lines.map((line) => (
                  <li key={line.product.code}>
                    <ReviewLine token={token} line={line} bad={badCodes.has(line.product.code)} onChange={setQuantity} disabled={submit.isPending} />
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="share-notes" className="text-sm font-semibold">
                  Observações
                </label>
                <Textarea
                  id="share-notes"
                  value={notes}
                  maxLength={SHARE_NOTES_MAX_LENGTH}
                  rows={3}
                  disabled={submit.isPending}
                  onChange={(event) => setNotes(event.target.value)}
                  className="text-base font-normal"
                />
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <ErrorPopup popup={popup} onClose={() => setPopup(null)} />
    </Shell>
  );
}

function Photo({ token, product, className }: { token: string; product: ShareProduct; className?: string }) {
  // The photo is downloaded once it is near the screen and then kept (see usePublicShareImage): closing a sheet or
  // scrolling never makes the browser ask for it again, and a failed download is retried instead of latching.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [near, setNear] = useState(typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (near || box === null) return;
    const observer = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && setNear(true), { rootMargin: "600px" });
    observer.observe(box);
    return () => observer.disconnect();
  }, [box, near]);
  const image = usePublicShareImage(product.hasImage && near ? shareImageUrl(token, product.code) : null);
  if (image.status === "ready") {
    return (
      <div ref={setBox} className={cn("flex items-center justify-center bg-white", className)}>
        <img src={image.url} alt="" decoding="async" referrerPolicy="no-referrer" className="size-full object-contain" />
      </div>
    );
  }
  return (
    <div ref={setBox} className={cn("flex items-center justify-center bg-surface-2 text-fg-faint", className)} aria-hidden="true">
      {!product.hasImage || image.status === "failed" ? <ImageOff size={28} strokeWidth={1.5} /> : null}
    </div>
  );
}

function ProductCard({ token, product, text, onChange }: { token: string; product: ShareProduct; text: string | undefined; onChange: (code: number, text: string | null) => void }) {
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface" aria-label={product.description}>
      <Photo token={token} product={product} className="aspect-square w-full" />
      <div className="flex flex-1 flex-col gap-1 p-2.5">
        <h2 className="m-0 line-clamp-3 min-h-[3.75rem] text-sm font-semibold leading-5">{product.description}</h2>
        <div className="mt-auto flex items-baseline justify-between gap-2 pt-1">
          <span className="text-base font-bold">{formatMoney(product.unitPrice, PRICE_FORMAT)}</span>
          <span className="text-xs text-fg-muted">{product.unit}</span>
        </div>
        <div className="pt-1.5">
          <QuantityControl product={product} text={text} onChange={onChange} />
        </div>
      </div>
    </article>
  );
}

function QuantityControl({ product, text, onChange, bad, disabled }: { product: ShareProduct; text: string | undefined; onChange: (code: number, text: string | null) => void; bad?: boolean; disabled?: boolean }) {
  if (text === undefined) {
    return (
      <Button
        variant="secondary"
        className="min-h-11 w-full rounded-full border-accent text-accent-text"
        disabled={disabled}
        leftIcon={<Plus size={18} aria-hidden="true" />}
        onClick={() => onChange(product.code, stepQuantity("0", 1, product.quantityStep))}
        aria-label={`Adicionar ${product.description}`}
      >
        Adicionar
      </Button>
    );
  }
  const step = (direction: 1 | -1) => onChange(product.code, stepQuantity(text, direction, product.quantityStep));
  return (
    <div className="flex items-center gap-1" role="group" aria-label={`Quantidade de ${product.description}`}>
      <StepButton label="Diminuir" onClick={() => step(-1)} disabled={disabled}>
        <Minus size={18} aria-hidden="true" />
      </StepButton>
      <input
        value={text}
        inputMode="decimal"
        aria-label={`Quantidade de ${product.description}`}
        aria-invalid={bad || undefined}
        disabled={disabled}
        onChange={(event) => onChange(product.code, event.target.value)}
        onBlur={() => isRemovalText(text) && onChange(product.code, null)}
        className={cn(
          "h-11 min-w-0 flex-1 rounded-lg border bg-surface px-1 text-center text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring",
          bad ? "border-danger bg-danger-bg" : "border-line-strong",
        )}
      />
      <StepButton label="Aumentar" onClick={() => step(1)} disabled={disabled}>
        <Plus size={18} aria-hidden="true" />
      </StepButton>
    </div>
  );
}

function StepButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface text-fg outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function ReviewLine({ token, line, bad, onChange, disabled }: { token: string; line: CartLine; bad: boolean; onChange: (code: number, text: string | null) => void; disabled: boolean }) {
  const { product } = line;
  return (
    <div
      className={cn("flex flex-col gap-2 rounded-xl border p-2.5", bad ? "border-danger bg-danger-bg" : "border-line bg-surface")}
      data-invalid={bad || undefined}
    >
      <div className="flex items-start gap-3">
        <Photo token={token} product={product} className="size-16 shrink-0 rounded-lg border border-line" />
        <div className="min-w-0 flex-1">
          <p className="m-0 line-clamp-2 text-sm font-semibold leading-5">{product.description}</p>
          <p className="m-0 mt-0.5 text-xs text-fg-muted">
            {formatMoney(product.unitPrice, PRICE_FORMAT)} · {product.unit}
          </p>
        </div>
        <button
          type="button"
          aria-label={`Remover ${product.description}`}
          disabled={disabled}
          onClick={() => onChange(product.code, null)}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-fg-muted outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <Trash2 size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="w-44 max-w-[60%]">
          <QuantityControl product={product} text={line.text} onChange={onChange} bad={bad || line.quantity === null} disabled={disabled} />
        </div>
        <span className="text-base font-bold">{line.total === null ? "—" : formatMoney(line.total)}</span>
      </div>
    </div>
  );
}

function Totals({ view }: { view: ReturnType<typeof viewCart> }) {
  if (!view.hasIpi) {
    return (
      <div className="flex items-baseline justify-between text-lg font-bold">
        <span>Total</span>
        <span className="whitespace-nowrap">{formatMoney(view.net)}</span>
      </div>
    );
  }
  return (
    <dl className="m-0 flex flex-col gap-0.5 text-sm">
      <Row label="Total sem IPI" value={formatMoney(view.net)} />
      <Row label="IPI" value={formatMoney(view.ipi.ipiEstimated)} />
      <Row label="Total com IPI" value={formatMoney(view.ipi.grandTotalEstimated)} strong />
    </dl>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between", strong && "text-lg font-bold")}>
      <dt>{label}</dt>
      <dd className="m-0 whitespace-nowrap">{value}</dd>
    </div>
  );
}
