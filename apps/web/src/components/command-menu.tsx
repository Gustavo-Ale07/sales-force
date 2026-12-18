import { CommandPalette, type CommandItem } from "@salesforce/ui";
import { useNavigate } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { canUseCommercial } from "@salesforce/contracts";
import { approvalsEnabled, useDiscountAuthorityMode } from "../lib/discount-authority";
import { isPhase1SearchSection } from "../lib/phase1";
import { menuItemsFor, navItemsFor } from "./nav-items";

const isApple = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform);

/**
 * Quick navigation (Ctrl K / ⌘ K). Deliberately narrow: it lists only pages the role can open and one action
 * ("Novo pedido"). Customers and products are searched in their own pages, which own the scoped API calls.
 * Visibility follows the navigation; authorization stays on the server.
 */
export function CommandMenu({ role, management = false, fullAccess = false }: { role: string | undefined; management?: boolean; fullAccess?: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const approvals = approvalsEnabled(useDiscountAuthorityMode(role));

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "k" || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      setOpen((current) => !current);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const items = useMemo<CommandItem[]>(
    () => [
      ...[...navItemsFor(role, approvals, false, management),...menuItemsFor(role, approvals, fullAccess)].map(({ to, label, icon: Icon }) => ({
        id: `page-${to}`,
        group: "Páginas",
        label,
        icon: <Icon size={18} strokeWidth={1.75} />,
        keywords: to.replace(/\//g, " "),
        onSelect: () => void navigate({ to }),
      })),
      // ROLE-1: the technical profile has no commercial area (the server denies it as well).
      ...(role === undefined || canUseCommercial(role)
        ? [
            {
              id: "action-new-order",
              group: "Ações",
              label: "Novo pedido",
              icon: <Plus size={18} strokeWidth={1.75} />,
              keywords: "criar nova venda rascunho",
              onSelect: () => void navigate({ to: "/pedidos/novo" }),
            },
          ]
        : []),
    ],
    [role, approvals, management, fullAccess, navigate],
  );
  // Phase 1 registry: only the listed sections reach the palette.
  const phase1Items = useMemo(() => items.filter((item) => isPhase1SearchSection(item.group ?? "")), [items]);

  const chip = isApple() ? "⌘ K" : "Ctrl K";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Ir para… (${chip})`}
        aria-keyshortcuts="Control+K Meta+K"
        aria-haspopup="dialog"
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-sidebar-fg transition-colors duration-[var(--sf-dur-fast)] hover:bg-sidebar-hover hover:text-sidebar-fg-active 2xl:h-11 2xl:w-[220px] 2xl:justify-start 2xl:gap-2 2xl:rounded-[12px] 2xl:bg-white/10 2xl:px-3 2xl:hover:bg-white/15"
      >
        <Search size={18} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
        <span className="hidden flex-1 whitespace-nowrap text-left text-sm 2xl:block">Ir para…</span>
        <kbd className="hidden rounded-sm bg-white/15 px-1.5 py-0.5 font-sans text-2xs font-semibold text-sidebar-fg-active 2xl:block">{chip}</kbd>
      </button>
      <CommandPalette
        open={open}
        onOpenChange={setOpen}
        triggerRef={triggerRef}
        items={phase1Items}
        renderEmpty={() => (
          <>
            Nenhuma página ou ação encontrada.
            <span className="mt-1 block text-xs text-fg-faint">Clientes e produtos são buscados dentro de cada página.</span>
          </>
        )}
      />
    </>
  );
}
