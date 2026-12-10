import { Check, ChevronDown } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "../lib/cn";
import { normalizeSearch } from "../lib/search";
import { controlBase, SearchInput } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { EmptyState } from "./states";

export interface SearchSelectOption {
  value: string;
  label: string;
  /** Extra text the search also matches (the code is always matched through `value`). */
  searchText?: string;
  /** Listed but not choosable. */
  disabled?: boolean;
  /** Short text beside the label (why it is disabled, for instance). */
  hint?: string;
}

export interface SearchSelectProps {
  options: readonly SearchSelectOption[];
  /** Selected option value, or null. */
  value: string | null;
  onValueChange: (value: string) => void;
  /** Shown in the field while nothing is chosen. */
  placeholder?: string;
  /** Accessible name of the search box inside the panel. */
  searchLabel?: string;
  /** When set, the last value chosen is remembered per field (localStorage, value only) and listed first. */
  rememberKey?: string;
  /** `false` hides the search box (short lists): same field, plain list; the keyboard stays on the list. Default true. */
  searchable?: boolean;
  /** Several values: the panel stays open while ticking, `values`/`onValuesChange` replace `value`/`onValueChange`. */
  multiple?: boolean;
  values?: readonly string[];
  onValuesChange?: (values: string[]) => void;
  disabled?: boolean;
  className?: string;
  // Wiring received from FormField.
  id?: string;
  "aria-describedby"?: string;
  "aria-label"?: string;
  "aria-invalid"?: boolean;
  "aria-required"?: boolean;
}

const ROW_HEIGHT = 44;
const VIEW_ROWS = 6;
const OVERSCAN = 4;
const STORAGE_PREFIX = "sf:last:";

function readLast(key: string | undefined): string | null {
  if (!key) return null;
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}

function writeLast(key: string | undefined, value: string) {
  if (!key) return;
  try {
    window.localStorage.setItem(STORAGE_PREFIX + key, value);
  } catch {
    // Storage unavailable (private mode, quota): the shortcut is only a convenience.
  }
}

/**
 * Select with search: the field shows only the chosen value; the panel opens with a focused search box
 * (accent/case-insensitive, matches name part and code, filters while typing) over a windowed list, so
 * hundreds of options stay light. Keyboard: arrows, Home/End, Enter, Esc.
 */
export function SearchSelect({
  options,
  value,
  onValueChange,
  placeholder = "Escolher",
  searchLabel = "Pesquisar",
  rememberKey,
  searchable = true,
  multiple = false,
  values = [],
  onValuesChange,
  disabled,
  className,
  ...aria
}: SearchSelectProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [pinned, setPinned] = useState<readonly string[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const last = open ? readLast(rememberKey) : null;

  const rows = useMemo(() => {
    const needle = normalizeSearch(query);
    const matching = options.filter(
      (option) => needle === "" || normalizeSearch(`${option.label} ${option.value} ${option.searchText ?? ""}`).includes(needle),
    );
    if (multiple && pinned.length > 0) {
      // Entries ticked when the panel opened head the list (frozen while open, so rows do not jump under the cursor).
      const ticked = new Set(pinned);
      return [...matching.filter((option) => ticked.has(option.value)), ...matching.filter((option) => !ticked.has(option.value))];
    }
    const lastIndex = last === null ? -1 : matching.findIndex((option) => option.value === last);
    if (lastIndex <= 0) return matching;
    return [matching[lastIndex] as SearchSelectOption, ...matching.slice(0, lastIndex), ...matching.slice(lastIndex + 1)];
  }, [options, query, last, multiple, pinned]);

  const isSelected = (optionValue: string) => (multiple ? values.includes(optionValue) : optionValue === value);
  const selected = multiple ? null : (options.find((option) => option.value === value) ?? null);
  const multiLabel =
    values.length === 0
      ? null
      : values.length === 1
        ? (options.find((option) => option.value === values[0])?.label ?? "1 selecionado")
        : `${values.length} selecionados`;
  const shownLabel = multiple ? multiLabel : (selected?.label ?? null);
  const activeIndex = Math.min(active, Math.max(0, rows.length - 1));

  const reveal = useCallback((index: number) => {
    const list = listRef.current;
    if (!list) return;
    const top = index * ROW_HEIGHT;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + ROW_HEIGHT > list.scrollTop + VIEW_ROWS * ROW_HEIGHT) list.scrollTop = top + ROW_HEIGHT - VIEW_ROWS * ROW_HEIGHT;
    setScrollTop(list.scrollTop);
  }, []);

  const choose = (option: SearchSelectOption) => {
    if (option.disabled === true) return;
    if (multiple) {
      onValuesChange?.(values.includes(option.value) ? values.filter((entry) => entry !== option.value) : [...values, option.value]);
      return;
    }
    writeLast(rememberKey, option.value);
    onValueChange(option.value);
    setOpen(false);
  };

  const move = (index: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    setActive(next);
    reveal(next);
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        move(activeIndex + 1);
        break;
      case "ArrowUp":
        event.preventDefault();
        move(activeIndex - 1);
        break;
      case "Home":
        if (event.ctrlKey) {
          event.preventDefault();
          move(0);
        }
        break;
      case "End":
        if (event.ctrlKey) {
          event.preventDefault();
          move(rows.length - 1);
        }
        break;
      case "Enter": {
        event.preventDefault();
        const option = rows[activeIndex];
        if (option) choose(option);
        break;
      }
      default:
    }
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const lastVisible = Math.min(rows.length, Math.ceil(scrollTop / ROW_HEIGHT) + VIEW_ROWS + OVERSCAN);
  const visible = rows.slice(first, lastVisible);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          setPinned(values);
          setScrollTop(0);
          // The list restarts at the top (remembered choice first); the selected one is marked, not scrolled to.
          setActive(0);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          disabled={disabled}
          {...aria}
          className={cn(controlBase, "flex h-10 items-center justify-between gap-2 px-3 text-left", className)}
        >
          <span className={cn("min-w-0 flex-1 truncate", shownLabel === null && "text-fg-faint")}>{shownLabel ?? placeholder}</span>
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-muted" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        className="w-[var(--radix-popover-trigger-width)] min-w-[260px] rounded-md border border-line-strong p-2"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>("input, [role=listbox]")?.focus();
        }}
      >
        {searchable ? (
        <SearchInput
          role="combobox"
          aria-label={searchLabel}
          placeholder={searchLabel}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={rows[activeIndex] ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          className="h-11 [&::-webkit-search-cancel-button]:hidden"
          value={query}
          onValueChange={(next) => {
            setQuery(next);
            setActive(0);
            setScrollTop(0);
            if (listRef.current) listRef.current.scrollTop = 0;
          }}
          onKeyDown={onSearchKeyDown}
        />
        ) : null}
        {rows.length === 0 ? (
          <EmptyState compact title="Nenhum resultado encontrado." />
        ) : (
          // eslint-disable-next-line jsx-a11y/aria-activedescendant-has-tabindex, jsx-a11y/interactive-supports-focus -- the list takes focus (tabIndex 0) exactly when it has no search box; with a search box the box owns focus
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={searchLabel}
            aria-multiselectable={multiple || undefined}
            tabIndex={searchable ? undefined : 0}
            aria-activedescendant={!searchable && rows[activeIndex] ? `${listId}-${activeIndex}` : undefined}
            onKeyDown={searchable ? undefined : onSearchKeyDown}
            className={cn("relative overflow-y-auto outline-none", searchable && "mt-2")}
            style={{ maxHeight: VIEW_ROWS * ROW_HEIGHT }}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            <div className="relative" style={{ height: rows.length * ROW_HEIGHT }}>
              {visible.map((option, offset) => {
                const index = first + offset;
                return (
                  // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- keyboard handled by the search box (aria-activedescendant)
                  <div
                    key={option.value}
                    id={`${listId}-${index}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected(option.value)}
                    aria-disabled={option.disabled === true || undefined}
                    aria-posinset={index + 1}
                    aria-setsize={rows.length}
                    className={cn(
                      "absolute inset-x-0 flex items-center justify-between gap-3 rounded-sm px-2.5 text-sm",
                      option.disabled === true ? "cursor-not-allowed text-fg-faint" : "cursor-pointer",
                      index === activeIndex && "bg-accent-weak",
                    )}
                    style={{ top: index * ROW_HEIGHT, height: ROW_HEIGHT }}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(option)}
                  >
                    <span className="min-w-0 flex-1 truncate">{option.label}</span>
                    {option.hint ? <span className="shrink-0 whitespace-nowrap text-xs text-fg-faint">{option.hint}</span> : null}
                    {isSelected(option.value) ? <Check size={14} aria-hidden="true" className="shrink-0 text-accent" /> : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
