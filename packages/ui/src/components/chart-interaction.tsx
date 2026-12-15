import { createContext, useContext, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { ChartTooltip, type TipAnchor, type TipContent } from "./chart-tooltip";

const TipActiveContext = createContext(false);

/** True inside a `BarTip` while its tooltip is showing: bars read it to draw their highlight. */
export const useTipActive = (): boolean => useContext(TipActiveContext);

/**
 * Hover/focus target of a bar, a ranking row or a column: shows the shared tooltip next to the pointer (or the element, on focus),
 * marks itself `data-active` and tells the bars inside (`useTipActive`). Escape hides the box. `focusable` makes a row without a
 * control of its own reachable by keyboard. Without `content` it renders its children untouched.
 */
export function BarTip({
  as = "div",
  content,
  focusable = false,
  label,
  roving,
  className,
  children,
}: {
  as?: "div" | "li" | "span";
  content: TipContent | null;
  focusable?: boolean;
  /** Spoken name of a focusable row that holds no text of its own. */
  label?: string;
  /** `useRoving` props: the item is then the tab stop of its chart and the arrow keys move between items. */
  roving?: ReturnType<ReturnType<typeof useRoving>>;
  className?: string;
  children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<TipAnchor | null>(null);
  const Tag = as;
  if (content === null) return <Tag className={className}>{children}</Tag>;
  const atPointer = (event: MouseEvent) => setAnchor({ x: event.clientX, y: event.clientY });
  return (
    <TipActiveContext.Provider value={anchor !== null}>
      <Tag
        ref={roving?.ref as never}
        className={className}
        data-active={anchor === null ? "false" : "true"}
        tabIndex={roving ? roving.tabIndex : focusable ? 0 : undefined}
        aria-label={focusable || roving ? label : undefined}
        onMouseEnter={atPointer}
        onMouseMove={atPointer}
        onMouseLeave={() => setAnchor(null)}
        onFocus={(event: FocusEvent<HTMLElement>) => {
          // A control inside (a clickable segment) bubbles its own focus: the box sits on the whole element.
          roving?.onFocus();
          const box = event.currentTarget.getBoundingClientRect();
          setAnchor({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
        }}
        onBlur={(event: FocusEvent<HTMLElement>) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setAnchor(null);
        }}
        onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
          if (event.key === "Escape") setAnchor(null);
          else if (roving && event.target === event.currentTarget) roving.onKeyDown(event);
        }}
      >
        {children}
      </Tag>
      {anchor ? <ChartTooltip anchor={anchor} content={content} /> : null}
    </TipActiveContext.Provider>
  );
}

/** Arrow keys between the months/bars of a chart: left/right (and up/down), Home, End. `null` for any other key. */
export function nextRovingIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  if (key === "ArrowRight" || key === "ArrowDown") return Math.min(count - 1, index + 1);
  if (key === "ArrowLeft" || key === "ArrowUp") return Math.max(0, index - 1);
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

/** One tab stop for the whole chart; the arrow keys move the focus (and the tab stop) between its items. */
export function useRoving(count: number) {
  const [current, setCurrent] = useState(0);
  const items = useRef<(HTMLElement | null)[]>([]);
  const active = Math.min(current, Math.max(0, count - 1));
  return (index: number) => ({
    ref: (element: HTMLElement | null) => {
      items.current[index] = element;
    },
    tabIndex: index === active ? 0 : -1,
    onFocus: () => setCurrent(index),
    onKeyDown: (event: KeyboardEvent) => {
      const next = nextRovingIndex(event.key, index, count);
      if (next === null) return;
      event.preventDefault();
      setCurrent(next);
      items.current[next]?.focus();
    },
  });
}

/** Series of a chart that the legend switches on and off. */
export function useSeriesToggle<K extends string>() {
  const [off, setOff] = useState<ReadonlySet<K>>(new Set());
  return {
    isOn: (key: K): boolean => !off.has(key),
    toggle: (key: K) =>
      setOff((previous) => {
        const next = new Set(previous);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      }),
  };
}

/** A legend entry that switches its series on and off. The legend never leaves, so an emptied chart can always be switched back on. */
export function ChartLegendToggle({
  pressed,
  onPressedChange,
  swatch,
  children,
  className,
}: {
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  /** The colour key, drawn before the label. */
  swatch: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded px-1 py-0.5 text-sm text-fg-muted hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
        !pressed && "line-through opacity-50",
        className,
      )}
    >
      <span aria-hidden="true" className={cn("inline-flex items-center", !pressed && "opacity-60")}>
        {swatch}
      </span>
      {children}
    </button>
  );
}
