import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ScrollView, useWindowDimensions, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";

/** Position of the Gestão screen scroll, kept so a seller detail opened inside a tab returns to the same place in the list. */
export interface ListPosition {
  save: () => void;
  restore: () => void;
}

export const ListPositionContext = createContext<ListPosition | null>(null);

export interface ScreenScroll {
  attach: (node: ScrollView | null) => void;
  position: ListPosition;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  onContentSizeChange: () => void;
}

function createScreenScroll(): ScreenScroll {
  let node: ScrollView | null = null;
  let offset = 0;
  let saved = 0;
  let pending: number | null = null;
  const apply = () => {
    if (pending !== null) node?.scrollTo({ y: pending, animated: false });
  };
  return {
    attach: (next) => {
      node = next;
    },
    position: {
      save: () => {
        saved = offset;
      },
      restore: () => {
        pending = saved;
        apply();
      },
    },
    onScroll: (event) => {
      const y = event.nativeEvent.contentOffset.y;
      // While a restore is pending the content is still resizing: ignore the clamped offsets it reports.
      if (pending !== null) {
        if (Math.abs(y - pending) < 1) pending = null;
        return;
      }
      offset = y;
    },
    onContentSizeChange: apply,
  };
}

/** Owned by the screen: one ScrollView instance, its offset tracked and restorable after the content changes size. */
export function useScreenScroll(): ScreenScroll {
  const [scroll] = useState(createScreenScroll);
  return scroll;
}

/** Offset of a bounded list, kept by the tab so it survives the list being replaced by a detail. */
export interface OffsetMemory {
  get: () => number;
  set: (value: number) => void;
}

function createMemory(): OffsetMemory {
  let value = 0;
  return { get: () => value, set: (next) => void (value = next) };
}

/** Share of the window height a long list may take before it scrolls inside its own container. */
export const LIST_HEIGHT_SHARE = 0.6;

/**
 * Rows of a long list in a container of limited height with its own scroll; the card title above stays fixed.
 * Short lists keep their natural height. `memory` keeps the inner offset across an unmount (detail opened in place of the list).
 */
export function BoundedList({ children, memory, testID }: { children: ReactNode; memory?: OffsetMemory; testID?: string }) {
  const { height } = useWindowDimensions();
  const ref = useRef<ScrollView | null>(null);
  const restored = useRef(false);
  return (
    <ScrollView
      ref={ref}
      testID={testID ?? "management-list-scroll"}
      nestedScrollEnabled
      style={{ maxHeight: Math.round(height * LIST_HEIGHT_SHARE) }}
      scrollEventThrottle={16}
      onScroll={(event) => {
        if (restored.current) memory?.set(event.nativeEvent.contentOffset.y);
      }}
      onContentSizeChange={() => {
        if (restored.current) return;
        restored.current = true;
        const y = memory?.get() ?? 0;
        if (y > 0) ref.current?.scrollTo({ y, animated: false });
      }}
    >
      {children}
    </ScrollView>
  );
}

/** Selection with a preserved list position: `open` remembers the offset, `close` asks the screen to restore it. */
export function useListSelection<T>(): { selected: T | null; open: (value: T) => void; close: () => void; memory: OffsetMemory } {
  const position = useContext(ListPositionContext);
  const [memory] = useState(createMemory);
  const [selected, setSelected] = useState<T | null>(null);
  const open = useCallback(
    (value: T) => {
      position?.save();
      setSelected(value);
    },
    [position],
  );
  const close = useCallback(() => {
    setSelected(null);
    position?.restore();
  }, [position]);
  return { selected, open, close, memory };
}
