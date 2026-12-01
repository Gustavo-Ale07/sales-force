import { Button, Checkbox, Dialog, DialogContent, DialogTrigger, SearchSelect, cn } from "@salesforce/ui";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";

export interface FilterSheetOption {
  value: string;
  label: string;
}

export interface FilterSheetSection {
  key: string;
  label: string;
  /**
   * `multiple`: one or more (checkbox list); `single`: at most one (toggle chips); `toggle`: one yes/no option, no heading;
   * `search`: one or more from a searchable list (long lists such as Grupo / Subgrupo).
   */
  mode?: "multiple" | "single" | "toggle" | "search";
  /** A function receives the draft (so a section can depend on another, e.g. Subgrupo on Grupo). */
  options: readonly FilterSheetOption[] | ((draft: FilterSheetValues) => readonly FilterSheetOption[]);
}

/** Selected option values by section key. */
export type FilterSheetValues = Readonly<Record<string, readonly string[]>>;

export interface FilterSheetProps {
  sections: readonly FilterSheetSection[];
  /** Applied selection (the sheet edits a draft until "Aplicar"). */
  value: FilterSheetValues;
  onApply: (next: FilterSheetValues) => void;
  /** Number shown on the trigger; default: every selected value. */
  count?: number;
  /** `button`: "Filtro" with text; `icon`: icon only, for the inside of a search field. */
  variant?: "button" | "icon";
  /** Sheet title and accessible name of the trigger. */
  title?: string;
  className?: string;
  buttonClassName?: string;
}

const resolveOptions = (section: FilterSheetSection, draft: FilterSheetValues): readonly FilterSheetOption[] =>
  typeof section.options === "function" ? section.options(draft) : section.options;

/** Drops values that are no longer options of their section (a Subgrupo whose Grupo was unchecked). */
function prune(sections: readonly FilterSheetSection[], draft: FilterSheetValues): FilterSheetValues {
  const next: Record<string, readonly string[]> = {};
  for (const section of sections) {
    const valid = new Set(resolveOptions(section, draft).map((option) => option.value));
    next[section.key] = (draft[section.key] ?? []).filter((value) => valid.has(value));
  }
  return next;
}

export function countSelected(value: FilterSheetValues): number {
  return Object.values(value).reduce((sum, values) => sum + values.length, 0);
}

/**
 * "Filtro" button + sheet (bottom sheet on phones, dialog on larger screens) with one section per filter dimension and
 * "Limpar" / "Aplicar". Shared by the public customer page, the catalog and the customers list. Nothing is filtered until
 * "Aplicar"; "Limpar" empties the draft.
 */
export function FilterSheet({ sections, value, onApply, count, variant = "button", title = "Filtro", className, buttonClassName }: FilterSheetProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterSheetValues>(value);
  const shown = count ?? countSelected(value);
  const triggerLabel = shown > 0 ? `${title} · ${shown}` : title;

  const change = (section: FilterSheetSection, next: readonly string[]) =>
    setDraft((current) => prune(sections, { ...current, [section.key]: next }));
  const toggle = (section: FilterSheetSection, optionValue: string) => {
    const current = draft[section.key] ?? [];
    if (current.includes(optionValue)) return change(section, current.filter((entry) => entry !== optionValue));
    change(section, (section.mode ?? "multiple") === "multiple" ? [...current, optionValue] : [optionValue]);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(prune(sections, value));
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        {variant === "icon" ? (
          <button
            type="button"
            aria-label={triggerLabel}
            title={title}
            className={cn(
              "relative flex size-8 items-center justify-center rounded-md text-fg-muted outline-none hover:bg-surface-3 hover:text-fg focus-visible:ring-2 focus-visible:ring-ring",
              shown > 0 && "text-accent-text",
              buttonClassName,
            )}
          >
            <SlidersHorizontal size={16} strokeWidth={1.75} aria-hidden="true" />
            {shown > 0 ? (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-4 text-on-accent"
              >
                {shown}
              </span>
            ) : null}
          </button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            leftIcon={<SlidersHorizontal size={16} aria-hidden="true" />}
            className={cn("min-h-11 shrink-0", shown > 0 && "border-accent text-accent-text", buttonClassName)}
          >
            {triggerLabel}
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        title={title}
        className={cn(
          "max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:max-h-[85dvh] max-sm:w-full max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none",
          className,
        )}
        footer={
          <>
            <Button type="button" variant="secondary" className="min-h-11" onClick={() => setDraft(prune(sections, {}))}>
              Limpar
            </Button>
            <Button
              type="button"
              variant="primary"
              className="min-h-11"
              onClick={() => {
                onApply(prune(sections, draft));
                setOpen(false);
              }}
            >
              Aplicar
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {sections.map((section) => {
            const options = resolveOptions(section, draft);
            if (options.length === 0) return null;
            const selected = draft[section.key] ?? [];
            const mode = section.mode ?? "multiple";
            if (mode === "toggle") {
              const option = options[0] as FilterSheetOption;
              return (
                <Checkbox
                  key={section.key}
                  label={option.label}
                  checked={selected.includes(option.value)}
                  onCheckedChange={() => toggle(section, option.value)}
                />
              );
            }
            const headingId = `filter-sheet-${section.key}`;
            return (
              <div key={section.key} role="group" aria-labelledby={headingId} className="flex flex-col gap-2">
                <h3 id={headingId} className="m-0 text-sm font-semibold text-fg">
                  {section.label}
                </h3>
                {mode === "search" ? (
                  <SearchSelect
                    multiple
                    aria-label={section.label}
                    options={options}
                    value={null}
                    onValueChange={() => undefined}
                    values={selected}
                    onValuesChange={(next) => change(section, next)}
                    placeholder="Todos"
                    searchLabel={`Pesquisar ${section.label.toLowerCase()}`}
                  />
                ) : mode === "single" ? (
                  <div className="flex flex-wrap gap-2">
                    {options.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected.includes(option.value)}
                        onClick={() => toggle(section, option.value)}
                        className={cn(
                          "min-h-9 rounded-full border px-3.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selected.includes(option.value)
                            ? "border-accent bg-accent text-on-accent"
                            : "border-line-strong bg-surface text-fg hover:bg-surface-3",
                        )}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                    {options.map((option) => (
                      <li key={option.value}>
                        <Checkbox label={option.label} checked={selected.includes(option.value)} onCheckedChange={() => toggle(section, option.value)} />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
