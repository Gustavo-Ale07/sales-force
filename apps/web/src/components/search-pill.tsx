import { SearchInput, cn, type SearchInputProps } from "@salesforce/ui";
import type { ReactNode } from "react";

/** Search in a pill with the magnifier at the left, as on the customer's public page. */
export function SearchPill({ className, wrapperClassName, placeholder = "Buscar", ...props }: SearchInputProps) {
  return (
    <SearchInput
      size="md"
      placeholder={placeholder}
      className={cn("h-11 rounded-full border-line-strong bg-surface pl-10 pr-4 text-base", className)}
      wrapperClassName={cn("min-w-0 flex-1", wrapperClassName)}
      {...props}
    />
  );
}

/** Row with the pill search and the "Filtro" button beside it; no card around it. */
export function SearchFilterRow({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <div role="search" aria-label={label} className={cn("flex items-center gap-2", className)}>
      {children}
    </div>
  );
}
