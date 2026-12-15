import { ArrowDown, ArrowUp, Check, Filter, FilterX, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { normalizeSearch } from "../lib/search";
import type { ColumnFilter, ColumnType, TableControls } from "../lib/table-controls";
import { Button } from "./button";
import { DatePicker } from "./date-picker";
import { Input } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { TableHead } from "./table";

const SORT_LABELS: Record<ColumnType, [string, string]> = {
  text: ["Ordenar A → Z", "Ordenar Z → A"],
  category: ["Ordenar A → Z", "Ordenar Z → A"],
  number: ["Ordenar menor → maior", "Ordenar maior → menor"],
  date: ["Ordenar mais antiga", "Ordenar mais recente"],
};

const itemClass =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none";

export interface ColumnHeadProps<T> extends Omit<ComponentProps<"th">, "onClick"> {
  controls: TableControls<T>;
  /** Key of a column declared in `useTableControls`. */
  column: string;
  numeric?: boolean;
}

/**
 * `<th>` whose NAME opens a small menu (portal, never clipped by the table scroll) with sort and filter by column type.
 * An active sort/filter shows an icon in the header. Pair with `useTableControls`.
 */
export function ColumnHead<T>({ controls, column, numeric, children, className, ...props }: ColumnHeadProps<T>) {
  const type = controls.columnType(column);
  const sort = controls.sort?.key === column ? controls.sort.dir : null;
  const filter = controls.filters[column];
  const filtered = hasFilter(controls, column);
  const [open, setOpen] = useState(false);
  const [asc, desc] = SORT_LABELS[type];

  const pick = (dir: "asc" | "desc") => {
    controls.setSort(sort === dir ? null : { key: column, dir });
    setOpen(false);
  };

  return (
    <TableHead
      numeric={numeric}
      aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : "none"}
      className={className}
      {...props}
    >
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-haspopup="dialog"
            className={cn("-mx-1 inline-flex items-center gap-1 rounded-sm px-1 hover:text-fg", (sort || filtered) && "text-fg")}
          >
            {children}
            {sort === "asc" ? <ArrowUp size={12} aria-label="Ordenado crescente" role="img" /> : null}
            {sort === "desc" ? <ArrowDown size={12} aria-label="Ordenado decrescente" role="img" /> : null}
            {filtered ?<Filter size={12} aria-label="Filtro ativo" role="img" /> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-64 p-2" aria-label={`Ordenar e filtrar ${column}`}>
          <div className="flex flex-col gap-0.5">
            <button type="button" className={itemClass} onClick={() => pick("asc")}>
              <ArrowUp size={14} aria-hidden="true" />
              {asc}
              {sort === "asc" ? <Check size={14} className="ml-auto" aria-label="Ativo" role="img" /> : null}
            </button>
            <button type="button" className={itemClass} onClick={() => pick("desc")}>
              <ArrowDown size={14} aria-hidden="true" />
              {desc}
              {sort === "desc" ? <Check size={14} className="ml-auto" aria-label="Ativo" role="img" /> : null}
            </button>
          </div>
          <div className="mt-2 border-t border-line pt-2">
            <FilterEditor
              type={type}
              column={column}
              filter={filter}
              values={type === "category" ? controls.categoryValues(column) : []}
              onChange={(next) => controls.setFilter(column, next)}
            />
          </div>
        </PopoverContent>
      </Popover>
    </TableHead>
  );
}

export interface SortMenuHeadProps extends Omit<ComponentProps<"th">, "onClick"> {
  type?: ColumnType;
  /** Current direction of THIS column (sorted by the server), or null. */
  direction?: "asc" | "desc" | null;
  /** Asks the owner (URL/API) to sort; `null` clears the sort of this column. */
  onSort?: (direction: "asc" | "desc" | null) => void;
  numeric?: boolean;
  /** Filter of this column applied by the server (the list is paged, so it never filters only the page). */
  filter?: ServerColumnFilter;
}

/** Filter a column sends to the server: text contains, inclusive range (above / below / between) or a list of values. */
export type ServerColumnFilter =
  | { kind: "text"; value: string | undefined; onChange: (value: string | undefined) => void }
  | { kind: "range"; min: string | undefined; max: string | undefined; onChange: (min: string | undefined, max: string | undefined) => void }
  | { kind: "list"; options: { value: string; label: string }[]; selected: string[]; onChange: (values: string[]) => void };

function filterActive(filter: ServerColumnFilter | undefined): boolean {
  if (!filter) return false;
  if (filter.kind === "text") return (filter.value ?? "") !== "";
  if (filter.kind === "range") return (filter.min ?? "") !== "" || (filter.max ?? "") !== "";
  return filter.selected.length > 0;
}

function ServerFilterEditor({ filter, onDone }: { filter: ServerColumnFilter; onDone: () => void }) {
  const [text, setText] = useState(filter.kind === "text" ? (filter.value ?? "") : "");
  const [mode, setMode] = useState<"above" | "below" | "between">(filter.kind === "range" ? ((filter.min ?? "") !== "" && (filter.max ?? "") === "" ? "above" : (filter.max ?? "") !== "" && (filter.min ?? "") === "" ? "below" : "between") : "between");
  const [min, setMin] = useState(filter.kind === "range" ? (filter.min ?? "") : "");
  const [max, setMax] = useState(filter.kind === "range" ? (filter.max ?? "") : "");
  const [picked, setPicked] = useState<string[]>(filter.kind === "list" ? filter.selected : []);
  const apply = () => {
    if (filter.kind === "text") filter.onChange(text.trim() === "" ? undefined : text.trim());
    else if (filter.kind === "range") filter.onChange(mode === "below" || min.trim() === "" ? undefined : min.trim(), mode === "above" || max.trim() === "" ? undefined : max.trim());
    else filter.onChange(picked);
    onDone();
  };
  const clear = () => {
    if (filter.kind === "text") filter.onChange(undefined);
    else if (filter.kind === "range") filter.onChange(undefined, undefined);
    else filter.onChange([]);
    onDone();
  };
  return (
    <form
      className="mt-1 flex flex-col gap-2 border-t border-line pt-2"
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
    >
      {filter.kind === "text" ? <Input size="sm" aria-label="Contém" placeholder="Contém" startSlot={<Filter size={14} aria-hidden="true" />} value={text} onChange={(event) => setText(event.target.value)} /> : null}
      {filter.kind === "range" ? (
        <>
          <div role="group" aria-label="Tipo de filtro" className="flex gap-1">
            {(["above", "below", "between"] as const).map((item) => (
              <button key={item} type="button" aria-pressed={mode === item} className={cn("flex-1 rounded-md border px-2 py-1 text-xs", mode === item ? "border-accent bg-accent-weak text-fg" : "border-line text-fg-muted")} onClick={() => setMode(item)}>
                {item === "above" ? "Acima de" : item === "below" ? "Abaixo de" : "Entre"}
              </button>
            ))}
          </div>
          {mode !== "below" ? <Input size="sm" inputMode="decimal" aria-label={mode === "between" ? "Mínimo" : "Acima de"} placeholder={mode === "between" ? "De" : "Valor"} value={min} onChange={(event) => setMin(event.target.value)} /> : null}
          {mode !== "above" ? <Input size="sm" inputMode="decimal" aria-label={mode === "between" ? "Máximo" : "Abaixo de"} placeholder={mode === "between" ? "Até" : "Valor"} value={max} onChange={(event) => setMax(event.target.value)} /> : null}
        </>
      ) : null}
      {filter.kind === "list" ? (
        <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
          {filter.options.map((option) => (
            <label key={option.value} className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-2">
              <input type="checkbox" checked={picked.includes(option.value)} onChange={() => setPicked((current) => (current.includes(option.value) ? current.filter((v) => v !== option.value) : [...current, option.value]))} />
              {option.label}
            </label>
          ))}
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={clear}>
          Limpar
        </Button>
        <Button type="submit" size="sm" variant="primary">
          Aplicar
        </Button>
      </div>
    </form>
  );
}

/** Column head whose name opens a sort-only menu: for tables sorted by the server, which cannot filter by column. */
export function SortMenuHead({ type = "text", direction = null, onSort, numeric, filter, children, className, ...props }: SortMenuHeadProps) {
  const [open, setOpen] = useState(false);
  const [asc, desc] = SORT_LABELS[type];
  const pick = (dir: "asc" | "desc") => {
    onSort?.(direction === dir ? null : dir);
    setOpen(false);
  };
  return (
    <TableHead numeric={numeric} aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"} className={className} {...props}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" aria-haspopup="dialog" className={cn("-mx-1 inline-flex items-center gap-1 rounded-sm px-1 hover:text-fg", (direction || filterActive(filter)) && "text-fg")}>
            {children}
            {filterActive(filter) ? <Filter size={12} aria-label="Filtrado" role="img" /> : null}
            {direction === "asc" ? <ArrowUp size={12} aria-label="Ordenado crescente" role="img" /> : null}
            {direction === "desc" ? <ArrowDown size={12} aria-label="Ordenado decrescente" role="img" /> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-56 p-2">
          {onSort ? (
            <div className="flex flex-col gap-0.5">
              <button type="button" className={itemClass} onClick={() => pick("asc")}>
                <ArrowUp size={14} aria-hidden="true" />
                {asc}
                {direction === "asc" ? <Check size={14} className="ml-auto" aria-label="Ativo" role="img" /> : null}
              </button>
              <button type="button" className={itemClass} onClick={() => pick("desc")}>
                <ArrowDown size={14} aria-hidden="true" />
                {desc}
                {direction === "desc" ? <Check size={14} className="ml-auto" aria-label="Ativo" role="img" /> : null}
              </button>
            </div>
          ) : null}
          {filter ? <ServerFilterEditor key={String(open)} filter={filter} onDone={() => setOpen(false)} /> : null}
        </PopoverContent>
      </Popover>
    </TableHead>
  );
}

function hasFilter<T>(controls: TableControls<T>, column: string): boolean {
  // isActive also counts the sort; a filter is active when the column has a stored non-empty filter.
  const filter = controls.filters[column];
  if (!filter) return false;
  const type = controls.columnType(column);
  if (type === "text") return (filter.contains ?? "").trim() !== "";
  if (type === "category") return (filter.categories?.length ?? 0) > 0;
  if (type === "number") return (filter.min ?? "").trim() !== "" || (filter.max ?? "").trim() !== "";
  return Boolean(filter.from) || Boolean(filter.to);
}

interface FilterEditorProps {
  type: ColumnType;
  column: string;
  filter: ColumnFilter | undefined;
  values: string[];
  onChange: (filter: ColumnFilter | null) => void;
}

function FilterEditor({ type, column, filter, values, onChange }: FilterEditorProps) {
  if (type === "text") {
    return (
      <Input
        size="sm"
        aria-label={`Contém (${column})`}
        placeholder="Contém"
        startSlot={<Filter size={14} aria-hidden="true" />}
        value={filter?.contains ?? ""}
        onChange={(event) => onChange(event.target.value === "" ? null : { contains: event.target.value })}
      />
    );
  }
  if (type === "category") return <CategoryEditor values={values} filter={filter} onChange={onChange} />;
  if (type === "number") {
    const mode = filter?.mode ?? "between";
    const set = (patch: ColumnFilter) => {
      const next = { mode, ...filter, ...patch };
      onChange((next.min ?? "") === "" && (next.max ?? "") === "" ? { mode: next.mode } : next);
    };
    return (
      <div className="flex flex-col gap-2">
        <div role="group" aria-label="Tipo de filtro" className="flex gap-1">
          {(["above", "below", "between"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={mode === item}
              className={cn("flex-1 rounded-md border px-2 py-1 text-xs", mode === item ? "border-accent bg-accent-weak text-fg" : "border-line text-fg-muted")}
              onClick={() => set({ mode: item })}
            >
              {item === "above" ? "Acima de" : item === "below" ? "Abaixo de" : "Entre"}
            </button>
          ))}
        </div>
        {mode !== "below" ? (
          <Input size="sm" inputMode="decimal" aria-label={mode === "between" ? "Mínimo" : "Acima de"} placeholder={mode === "between" ? "De" : "Valor"} value={filter?.min ?? ""} onChange={(event) => set({ min: event.target.value })} />
        ) : null}
        {mode !== "above" ? (
          <Input size="sm" inputMode="decimal" aria-label={mode === "between" ? "Máximo" : "Abaixo de"} placeholder={mode === "between" ? "Até" : "Valor"} value={filter?.max ?? ""} onChange={(event) => set({ max: event.target.value })} />
        ) : null}
      </div>
    );
  }
  const from = filter?.from;
  const to = filter?.to;
  const set = (patch: ColumnFilter) => {
    const next = { ...filter, ...patch };
    onChange(!next.from && !next.to ? null : next);
  };
  return (
    <div className="flex flex-col gap-2">
      <DatePicker label="De" value={from} max={to} clearable onChange={(value) => set(value ? { from: value } : { from: "" })} />
      <DatePicker label="Até" value={to} min={from} clearable onChange={(value) => set(value ? { to: value } : { to: "" })} />
    </div>
  );
}

function CategoryEditor({ values, filter, onChange }: { values: string[]; filter: ColumnFilter | undefined; onChange: (filter: ColumnFilter | null) => void }) {
  const selected = filter?.categories ?? [];
  const [query, setQuery] = useState("");
  const shown = query === "" ? values : values.filter((value) => normalizeSearch(value).includes(normalizeSearch(query)));
  const toggle = (value: string) => {
    const next = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value];
    onChange(next.length === 0 ? null : { categories: next });
  };
  return (
    <div className="flex flex-col gap-1">
      {values.length > 8 ? <Input size="sm" aria-label="Buscar valor" placeholder="Buscar" value={query} onChange={(event) => setQuery(event.target.value)} /> : null}
      <div className="flex items-center justify-between text-xs">
        <button type="button" className="rounded-sm px-1 text-accent hover:underline" onClick={() => onChange(values.length === 0 ? null : { categories: [...values] })}>
          Selecionar tudo
        </button>
        <button type="button" className="rounded-sm px-1 text-accent hover:underline" onClick={() => onChange(null)}>
          Limpar
        </button>
      </div>
      <ul className="flex max-h-48 flex-col gap-0.5 overflow-auto" aria-label="Valores">
        {shown.map((value) => (
          <li key={value}>
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-surface-2">
              <input type="checkbox" className="size-4 accent-[var(--sf-accent,currentColor)]" checked={selected.includes(value)} onChange={() => toggle(value)} />
              <span className="truncate">{value}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "Limpar filtros" button: renders nothing while no filter/sort is active. */
export function ClearTableFilters<T>({ controls, className }: { controls: TableControls<T>; className?: string }) {
  if (!controls.hasActive) return null;
  return (
    <Button type="button" variant="ghost" size="sm" className={className} onClick={controls.clear}>
      <FilterX size={14} aria-hidden="true" />
      Limpar filtros
    </Button>
  );
}

export interface SearchableTitleProps {
  title: ReactNode;
  /** Current query ("" = showing the title). */
  value: string;
  onChange: (value: string) => void;
  /** Accessible name of the search field and magnifier, e.g. "Buscar representante". */
  label: string;
  className?: string;
  titleClassName?: string;
}

/** Title with a magnifier: click turns it into a search field (autofocus, filters while typing); X or Esc restores the title and clears. */
export function SearchableTitle({ title, value, onChange, label, className, titleClassName }: SearchableTitleProps) {
  const [open, setOpen] = useState(value !== "");
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);

  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (restoreFocus.current) {
      restoreFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [open]);

  const close = () => {
    restoreFocus.current = true;
    onChange("");
    setOpen(false);
  };

  if (!open) {
    return (
      <span className={cn("inline-flex items-center gap-1.5", className)}>
        <span className={titleClassName}>{title}</span>
        <button
          ref={buttonRef}
          type="button"
          aria-label={label}
          className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg"
          onClick={() => setOpen(true)}
        >
          <Search size={14} aria-hidden="true" />
        </button>
      </span>
    );
  }
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Input
        ref={inputRef}
        size="sm"
        aria-label={label}
        placeholder={label}
        wrapperClassName="w-56"
        startSlot={<Search size={14} aria-hidden="true" />}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}
      />
      <button type="button" aria-label="Fechar busca" className="inline-flex size-6 items-center justify-center rounded-md text-fg-muted hover:bg-surface-2 hover:text-fg" onClick={close}>
        <X size={14} aria-hidden="true" />
      </button>
    </span>
  );
}
