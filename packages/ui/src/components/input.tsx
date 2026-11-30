import { Search, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";

export const controlBase =
  "w-full min-w-0 rounded-md border border-line-strong bg-surface text-sm text-fg transition-[border-color,box-shadow] duration-[var(--sf-dur-fast)] ease-spring placeholder:text-fg-faint hover:border-fg-faint disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-2 disabled:text-fg-muted [&:is(input,textarea):read-only]:bg-surface-2 aria-[invalid=true]:border-danger aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-danger focus-visible:border-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent-weak";

export interface InputProps extends Omit<ComponentProps<"input">, "size"> {
  size?: "sm" | "md" | "lg";
  /** Content rendered inside the field at the left (icon). */
  startSlot?: ReactNode;
  /** Content rendered inside the field at the right (button/adornment). */
  endSlot?: ReactNode;
  wrapperClassName?: string;
}

const sizeClass = { sm: "h-8 text-xs", md: "h-10", lg: "h-12 text-base" } as const;

export function Input({ className, size = "md", startSlot, endSlot, wrapperClassName, type = "text", ref, ...props }: InputProps) {
  const input = (
    <input
      ref={ref}
      type={type}
      className={cn(controlBase, sizeClass[size], "px-3", startSlot ? "pl-9" : "", endSlot ? "pr-9" : "", className)}
      {...props}
    />
  );
  if (!startSlot && !endSlot && !wrapperClassName) return input;
  return (
    <div className={cn("relative flex w-full items-center", wrapperClassName)}>
      {startSlot ? <span className="pointer-events-none absolute left-3 flex text-fg-faint">{startSlot}</span> : null}
      {input}
      {endSlot ? <span className="absolute right-1 flex items-center">{endSlot}</span> : null}
    </div>
  );
}

export interface SearchInputProps extends Omit<InputProps, "type" | "startSlot" | "endSlot" | "onChange" | "value"> {
  value: string;
  onValueChange: (value: string) => void;
  clearLabel?: string;
  /** Control kept inside the field, at the right of the clear button (e.g. a filter button). */
  trailing?: ReactNode;
}

/** Reference "soft" search: tinted surface, transparent border; the border returns on hover and focus. */
const SOFT_FIELD = "border-transparent bg-surface-2 hover:border-line-strong focus-visible:bg-surface";

/** Search field with icon and clear button; use inside filter bars. */
export function SearchInput({ value, onValueChange, clearLabel = "Limpar busca", className, trailing, ...props }: SearchInputProps) {
  return (
    <Input
      type="search"
      className={cn(SOFT_FIELD, trailing && (value ? "pr-[4.5rem]" : "pr-11"), className)}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
      startSlot={<Search size={16} strokeWidth={1.75} aria-hidden="true" />}
      endSlot={
        value || trailing ? (
          <span className="flex items-center gap-0.5">
            {value ? (
              <button
                type="button"
                aria-label={clearLabel}
                className="flex size-6 items-center justify-center rounded-sm text-fg-muted hover:bg-surface-3 hover:text-fg"
                onClick={() => onValueChange("")}
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
            {trailing}
          </span>
        ) : null
      }
      {...props}
    />
  );
}

export function Textarea({ className, ref, ...props }: ComponentProps<"textarea">) {
  return <textarea ref={ref} className={cn(controlBase, "min-h-[80px] px-3 py-2", className)} {...props} />;
}
