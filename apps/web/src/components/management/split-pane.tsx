import { cn } from "@salesforce/ui";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Room left under the panes and the shortest they get, in px. */
export const SPLIT_BOTTOM_GAP = 24;
export const SPLIT_MIN_HEIGHT = 420;

/**
 * Height that takes a pane from `top` (distance from the page top, so independent of the current scroll) to the
 * bottom of the window. Never shorter than `min`, so a short window scrolls the page instead of crushing the panes.
 */
export function fillHeight(top: number, viewport: number, gap = SPLIT_BOTTOM_GAP, min = SPLIT_MIN_HEIGHT): number {
  return Math.max(min, Math.round(viewport - top - gap));
}

/**
 * Measures the element and returns the height that fills the window below it. The window (not an inner container)
 * scrolls in the app shell, so the position is the rect top plus the page scroll. Re-measured on resize and whenever
 * the page content above changes size.
 */
export function useFillViewport<T extends HTMLElement>(): { ref: React.RefObject<T | null>; height: number | undefined } {
  const ref = useRef<T | null>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const measure = () => {
      const element = ref.current;
      if (!element) return;
      const next = fillHeight(element.getBoundingClientRect().top + window.scrollY, window.innerHeight);
      setHeight((current) => (current === next ? current : next));
    };
    measure();
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    observer?.observe(document.body);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, []);
  return { ref, height };
}

/**
 * List on the left, detail on the right. From `lg` both panes are as tall as the space down to the bottom of the
 * window and scroll inside themselves (the page does not grow with the list); below `lg` they stack as before.
 * The slots are always the same elements, so choosing another row never remounts the list.
 */
export function SplitPane({ list, detail }: { list: ReactNode; detail: ReactNode }) {
  const { ref, height } = useFillViewport<HTMLDivElement>();
  const style = height === undefined ? undefined : ({ "--split-h": `${height}px` } as CSSProperties);
  return (
    <div ref={ref} style={style} data-split-pane className="flex flex-col items-stretch gap-4 lg:h-[var(--split-h,70vh)] lg:flex-row">
      {list}
      {detail}
    </div>
  );
}

/**
 * One long list (card with a table or ranking) that, from `lg`, is as tall as the space down to the bottom of the
 * window and scrolls inside itself. The child card fills it with `lg:h-full lg:flex lg:flex-col`.
 */
export function FillPane({ children }: { children: ReactNode }) {
  const { ref, height } = useFillViewport<HTMLDivElement>();
  const style = height === undefined ? undefined : ({ "--split-h": `${height}px` } as CSSProperties);
  return (
    <div ref={ref} style={style} data-fill-pane className="min-w-0 lg:h-[var(--split-h,70vh)]">
      {children}
    </div>
  );
}

/** Scroll region of a pane: inside the card from `lg`, natural height when stacked. Focusable for keyboard scrolling. */
export function PaneScroll({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- focusable scroll region (WCAG 2.1.1)
    <div role="region" aria-label={label} tabIndex={0} data-pane-scroll className={cn("lg:min-h-0 lg:flex-1 lg:overflow-y-auto", className)}>
      {children}
    </div>
  );
}
