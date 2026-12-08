import { useNavigate, useRouter, useRouterState } from "@tanstack/react-router";
import type { ManagementSearch } from "../../lib/management";

type DetailTarget = Pick<ManagementSearch, "detalhe" | "parte" | "detalheGrupo" | "detalheVendedor">;

/** How many history entries the panel added, so closing it walks back instead of piling up entries. */
const depthOf = (state: unknown): number => (state as { detailDepth?: number }).detailDepth ?? 0;

const without = (search: ManagementSearch, keys: readonly (keyof DetailTarget)[]): ManagementSearch => {
  const next = { ...search };
  for (const key of keys) delete next[key];
  return next;
};

/** Opens the side panel of a card. The open card lives in the URL: "back" closes it and returning to the page restores it. */
export function useOpenDetail() {
  const navigate = useNavigate();
  const router = useRouter();
  return (target: DetailTarget) => {
    const location = router.state.location;
    void navigate({
      to: "/gestao",
      search: { ...(location.search as ManagementSearch), ...target },
      state: { detailDepth: depthOf(location.state) + 1 } as never,
      resetScroll: false,
    });
  };
}

export function useCloseDetail() {
  const navigate = useNavigate();
  const router = useRouter();
  const depth = useRouterState({ select: (state) => depthOf(state.location.state) });
  const replace = (keys: readonly (keyof DetailTarget)[]) =>
    void navigate({ to: "/gestao", search: without(router.state.location.search as ManagementSearch, keys), replace: true, resetScroll: false });
  return {
    close: () => {
      if (depth > 0) router.history.go(-depth);
      else replace(["detalhe", "parte", "detalheGrupo", "detalheVendedor"]);
    },
    /** From one line of "Vendas do mês" back to the sum. */
    back: () => {
      if (depth > 1) router.history.back();
      else replace(["parte"]);
    },
  };
}
