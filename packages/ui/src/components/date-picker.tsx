import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../lib/cn";
import { controlBase } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/** Calendar dates travel as `YYYY-MM-DD` strings (no time zone, no `Date` in the API of the component). */
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (date: Date) => date.toISOString().slice(0, 10);

function addDaysIso(iso: string, days: number): string {
  const date = toDate(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/** Same day of another month, or the last day of it when that month is shorter. */
function addMonthsIso(iso: string, months: number): string {
  const date = toDate(iso);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return toIso(date);
}

/** `2026-03-05` to `05/03/2026`. */
export function formatDateBr(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

const monthTitle = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("pt-BR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const WEEKDAYS = [
  { short: "dom", long: "domingo" },
  { short: "seg", long: "segunda-feira" },
  { short: "ter", long: "terça-feira" },
  { short: "qua", long: "quarta-feira" },
  { short: "qui", long: "quinta-feira" },
  { short: "sex", long: "sexta-feira" },
  { short: "sáb", long: "sábado" },
] as const;

/** Today in America/Sao_Paulo, the business day of the product. */
function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function clamp(iso: string, min: string | undefined, max: string | undefined): string {
  if (min !== undefined && iso < min) return min;
  if (max !== undefined && iso > max) return max;
  return iso;
}

/** The weeks (Sunday first) that cover the month of `iso`; days outside the month are `null`. */
function monthGrid(iso: string): (string | null)[][] {
  const first = `${iso.slice(0, 7)}-01`;
  const lead = toDate(first).getUTCDay();
  const length = new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, index) => addDaysIso(first, index))];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  return weeks;
}

export interface DatePickerProps {
  /** `YYYY-MM-DD`, or `undefined` when empty. */
  value: string | undefined;
  /** Called with the chosen date, or `undefined` when cleared. */
  onChange: (value: string | undefined) => void;
  /** Accessible name of the field (it is the button that opens the calendar). */
  label: string;
  /** Earliest / latest selectable date, inclusive (`YYYY-MM-DD`); days outside stay visible but disabled. */
  min?: string | undefined;
  max?: string | undefined;
  placeholder?: string;
  /** Shows "Limpar" in the calendar; the field can then be emptied. */
  clearable?: boolean;
  disabled?: boolean;
  /** Today, injectable for tests; defaults to the business day (America/Sao_Paulo). */
  today?: string;
  className?: string;
}

/**
 * Date field in the Force look: a button showing `dd/mm/aaaa` that opens a pt-BR calendar (month navigation, today and the
 * chosen day highlighted). Keyboard: arrows move by day/week, PageUp/PageDown by month, Home/End within the week,
 * Enter or Space chooses, Esc closes. Replaces the browser's own date control.
 */
export function DatePicker({ value, onChange, label, min, max, placeholder = "dd/mm/aaaa", clearable = false, disabled, today: todayProp, className }: DatePickerProps) {
  const today = todayProp ?? todayIso();
  const valid = value !== undefined && ISO.test(value) ? value : undefined;
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(() => clamp(valid ?? today, min, max));
  const gridRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  // The focused day is a real DOM focus (roving tabindex), moved after the render that shows it.
  useEffect(() => {
    if (!open || !moved.current) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${focus}"]`)?.focus();
  }, [open, focus]);

  const goTo = (next: string) => {
    moved.current = true;
    setFocus(clamp(next, min, max));
  };
  const choose = (iso: string) => {
    onChange(iso);
    setOpen(false);
  };
  const monthFirst = `${focus.slice(0, 7)}-01`;
  const previousLast = addDaysIso(monthFirst, -1);
  const nextFirst = addMonthsIso(monthFirst, 1);
  const weeks = monthGrid(focus);

  const onKeyDown = (event: KeyboardEvent) => {
    const step: Record<string, string> = {
      ArrowLeft: addDaysIso(focus, -1),
      ArrowRight: addDaysIso(focus, 1),
      ArrowUp: addDaysIso(focus, -7),
      ArrowDown: addDaysIso(focus, 7),
      PageUp: addMonthsIso(focus, -1),
      PageDown: addMonthsIso(focus, 1),
      Home: addDaysIso(focus, -toDate(focus).getUTCDay()),
      End: addDaysIso(focus, 6 - toDate(focus).getUTCDay()),
    };
    const next = step[event.key];
    if (next === undefined) return;
    event.preventDefault();
    goTo(next);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          moved.current = false;
          setFocus(clamp(valid ?? today, min, max));
        }
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          disabled={disabled}
          className={cn(controlBase, "flex h-10 items-center justify-between gap-2 px-3 text-left", valid === undefined && "text-fg-faint", className)}
        >
          <span>{valid === undefined ? placeholder : formatDateBr(valid)}</span>
          <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-3"
        aria-label={`Calendário: ${label}`}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${focus}"]`)?.focus();
        }}
      >
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Mês anterior"
            disabled={min !== undefined && previousLast < min}
            onClick={() => goTo(addMonthsIso(focus, -1))}
            className="flex size-8 items-center justify-center rounded-md text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <div aria-live="polite" className="text-sm font-semibold capitalize text-fg">
            {monthTitle.format(toDate(monthFirst))}
          </div>
          <button
            type="button"
            aria-label="Próximo mês"
            disabled={max !== undefined && nextFirst > max}
            onClick={() => goTo(addMonthsIso(focus, 1))}
            className="flex size-8 items-center justify-center rounded-md text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
        <div ref={gridRef} role="grid" aria-label={monthTitle.format(toDate(monthFirst))}>
          <div role="row" className="grid grid-cols-7">
            {WEEKDAYS.map((day) => (
              <div key={day.short} role="columnheader" aria-label={day.long} className="flex h-8 w-9 items-center justify-center text-xs font-medium text-fg-muted">
                {day.short}
              </div>
            ))}
          </div>
          {weeks.map((week) => (
            <div key={week.find((cell) => cell !== null) ?? "empty"} role="row" className="grid grid-cols-7">
              {week.map((iso, index) => {
                if (iso === null) return <div key={`blank-${index}`} role="gridcell" className="size-9" />;
                const disabledDay = (min !== undefined && iso < min) || (max !== undefined && iso > max);
                const selected = iso === valid;
                return (
                  <div key={iso} role="gridcell" aria-selected={selected} className="flex items-center justify-center">
                    <button
                      type="button"
                      data-date={iso}
                      disabled={disabledDay}
                      tabIndex={iso === focus ? 0 : -1}
                      aria-label={longDate.format(toDate(iso)) + (iso === today ? " (hoje)" : "")}
                      aria-current={iso === today ? "date" : undefined}
                      onClick={() => choose(iso)}
                      onKeyDown={onKeyDown}
                      className={cn(
                        "size-9 rounded-md text-sm tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                        "hover:bg-surface-3 disabled:cursor-not-allowed disabled:text-fg-faint disabled:opacity-40 disabled:hover:bg-transparent",
                        iso === today && !selected && "border border-accent font-semibold text-accent-text",
                        selected && "bg-accent font-semibold text-on-accent hover:bg-accent",
                      )}
                    >
                      {Number(iso.slice(8, 10))}
                    </button>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
          <button
            type="button"
            disabled={(min !== undefined && today < min) || (max !== undefined && today > max)}
            onClick={() => choose(today)}
            className="rounded-md px-2 py-1 text-sm font-medium text-accent-text outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            Hoje
          </button>
          {clearable && valid !== undefined ? (
            <button
              type="button"
              onClick={() => {
                onChange(undefined);
                setOpen(false);
              }}
              className="rounded-md px-2 py-1 text-sm text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring"
            >
              Limpar
            </button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}
