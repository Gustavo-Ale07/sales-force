import { Check, Loader2 } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "../lib/cn";

/** Same values in the mobile app (PAR-1): navy while loading, green when finished. */
export const LOADING_SCREEN_NAVY = "#01136A";
export const LOADING_SCREEN_GREEN = "#1E9E5A";
/** Opacity of the white Plac symbols drawn on the background. */
export const LOADING_SCREEN_SYMBOL_OPACITY = 0.07;
export const LOADING_SCREEN_TITLE = "Preparando o Force";
export const LOADING_SCREEN_SUBTITLE = "Isso leva só alguns instantes";
export const LOADING_SCREEN_DONE_TITLE = "Tudo pronto!";
export const LOADING_SCREEN_DONE_SUBTITLE = "Seus dados estão atualizados";
/** Stage names, in order (PAR-1: identical in the app). */
export const LOADING_SCREEN_STEP_LABELS = [
  "Seus clientes",
  "Catálogo de produtos",
  "Tabelas de preço",
  "Regras de venda",
  "Seus pedidos",
  "Fotos dos produtos",
] as const;
/** How long the green "done" screen stays before it fades out. */
export const LOADING_SCREEN_HOLD_MS = 1000;
export const LOADING_SCREEN_FADE_MS = 400;

export type LoadingScreenStepState = "done" | "current" | "pending";
export interface LoadingScreenStep {
  label: string;
  state: LoadingScreenStepState;
}
export interface LoadingScreenError {
  title: string;
  description: string;
}

export interface LoadingScreenProps {
  /** Real progress, 0-100. Never animated without a basis. */
  percent: number;
  steps: LoadingScreenStep[];
  /** True once everything loaded: the screen turns green, holds and fades out. */
  done?: boolean;
  /** Called after the fade finished: the parent removes the screen. */
  onDone?: () => void;
  /** A load error opens a popup with the message, the solution and a retry button. */
  error?: LoadingScreenError | null;
  onRetry?: () => void;
  /** When given, the error popup also offers "Fechar" (leaves the screen without retrying). */
  onCloseError?: () => void;
  /** Same-origin URL of the Plac symbol (circle with the P cut out). */
  symbolSrc?: string;
  holdMs?: number;
  fadeMs?: number;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const SIZE = 168;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function Symbol({ src, className, style }: { src: string; className: string; style?: CSSProperties }) {
  return (
    // The image is already white with the P cut out: drawn as is, no mask or filter.
    <img
      src={src}
      alt=""
      aria-hidden="true"
      data-loading-symbol=""
      draggable={false}
      className={cn("pointer-events-none absolute block object-contain", className)}
      style={{ opacity: LOADING_SCREEN_SYMBOL_OPACITY, ...style }}
    />
  );
}

/**
 * Data-sync screen: navy with two white Plac symbols, a white progress circle with the real percentage and a box with
 * the real stages. On finish it turns green ("Tudo pronto!"), holds about a second and fades out, then calls `onDone`.
 */
export function LoadingScreen({
  percent,
  steps,
  done = false,
  onDone,
  error = null,
  onRetry,
  onCloseError,
  symbolSrc = "/brand/plac-mark-mono.png",
  holdMs = LOADING_SCREEN_HOLD_MS,
  fadeMs = LOADING_SCREEN_FADE_MS,
}: LoadingScreenProps): ReactNode {
  const [reduced] = useState(prefersReducedMotion);
  const [leaving, setLeaving] = useState(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });
  const fade = reduced ? Math.min(fadeMs, 50) : fadeMs;

  useEffect(() => {
    if (!done) return;
    const hold = setTimeout(() => setLeaving(true), holdMs);
    return () => clearTimeout(hold);
  }, [done, holdMs]);
  useEffect(() => {
    if (!leaving) return;
    const end = setTimeout(() => onDoneRef.current?.(), fade);
    return () => clearTimeout(end);
  }, [leaving, fade]);

  const value = done ? 100 : Math.max(0, Math.min(100, Math.round(percent)));
  const offset = CIRCUMFERENCE * (1 - value / 100);

  return (
    <div
      data-loading-screen=""
      data-state={leaving ? "leaving" : done ? "done" : "loading"}
      aria-busy={!done}
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden px-4 text-white"
      style={{
        backgroundColor: done ? LOADING_SCREEN_GREEN : LOADING_SCREEN_NAVY,
        opacity: leaving ? 0 : 1,
        transition: reduced ? "none" : `opacity ${fade}ms ease-out, background-color 300ms ease-out`,
      }}
    >
      <Symbol src={symbolSrc} className="top-1/2 size-[min(90vh,70vw)] -translate-y-1/2" style={{ left: "calc(min(90vh, 70vw) / -2)" }} />
      <Symbol src={symbolSrc} className="-right-8 -top-8 size-[min(40vh,40vw,16rem)]" />

      <div className="relative flex w-full max-w-sm flex-col items-center gap-3 text-center">
        <div
          role="progressbar"
          aria-label="Progresso do carregamento"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={value}
          aria-valuetext={`${value}%`}
          className="relative"
          style={{ width: SIZE, height: SIZE }}
        >
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 size-full -rotate-90" aria-hidden="true">
            <circle cx={SIZE / 2} cy={SIZE / 2} r={RADIUS} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth={STROKE} />
            <circle
              data-arc=""
              cx={SIZE / 2}
              cy={SIZE / 2}
              r={RADIUS}
              fill="none"
              stroke="#ffffff"
              strokeWidth={STROKE}
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
              className={reduced ? "" : "transition-[stroke-dashoffset] duration-500 ease-out"}
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            {done ? (
              <Check
                data-testid="done-check"
                className={cn("size-16 text-white", reduced ? "" : "animate-pulse")}
                strokeWidth={3}
                aria-hidden="true"
              />
            ) : (
              <span className="text-4xl font-semibold tabular-nums" data-testid="loading-percent">
                {value}%
              </span>
            )}
          </div>
        </div>

        <h1 className="m-0 mt-2 text-xl font-semibold">{done ? LOADING_SCREEN_DONE_TITLE : LOADING_SCREEN_TITLE}</h1>
        <p className="m-0 text-sm text-white/90">{done ? LOADING_SCREEN_DONE_SUBTITLE : LOADING_SCREEN_SUBTITLE}</p>

        {done ? null : (
          <ul className="m-0 mt-3 flex w-full list-none flex-col gap-2 rounded-xl border border-white/20 bg-white/10 p-4 text-left" aria-label="Etapas">
            {steps.map((step) => (
              <li
                key={step.label}
                data-step-state={step.state}
                aria-current={step.state === "current" ? "step" : undefined}
                className={cn("flex items-center gap-3 text-sm", step.state === "pending" && "opacity-50")}
              >
                <span className="flex size-5 shrink-0 items-center justify-center">
                  {step.state === "done" ? (
                    <Check className="size-4" strokeWidth={2.5} aria-label="Concluída" />
                  ) : step.state === "current" ? (
                    <Loader2 className={cn("size-4", reduced ? "" : "animate-spin motion-reduce:animate-none")} aria-label="Em andamento" />
                  ) : (
                    <span className="size-1.5 rounded-full bg-white" aria-label="Aguardando" />
                  )}
                </span>
                <span>{step.label}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="sr-only" role="status" aria-live="polite">
        {done ? LOADING_SCREEN_DONE_TITLE : ""}
      </div>

      <RadixDialog.Root open={error !== null}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-[110] bg-black/60" />
          <RadixDialog.Content
            aria-describedby="loading-error-description"
            className="fixed left-1/2 top-1/2 z-[120] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl bg-white p-6 text-slate-900 shadow-xl outline-none"
            onEscapeKeyDown={(event) => event.preventDefault()}
            onPointerDownOutside={(event) => event.preventDefault()}
            onInteractOutside={(event) => event.preventDefault()}
          >
            <RadixDialog.Title className="m-0 text-lg font-semibold">{error?.title}</RadixDialog.Title>
            <RadixDialog.Description id="loading-error-description" className="m-0 mt-2 text-sm text-slate-700">
              {error?.description}
            </RadixDialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              {onCloseError ? (
                <button
                  type="button"
                  onClick={onCloseError}
                  className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                >
                  Fechar
                </button>
              ) : null}
              <button
                type="button"
                onClick={onRetry}
                className="rounded-md px-4 py-2 text-sm font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2"
                style={{ backgroundColor: LOADING_SCREEN_NAVY }}
              >
                Tentar de novo
              </button>
            </div>
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>
    </div>
  );
}
