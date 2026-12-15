import { Button, Card, CardBody, EmptyState, SkeletonLines, toast } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { QueryError } from "../components/query-error";
import { SellerPicker } from "../components/seller-picker";
import { updateOutsideForceSellers } from "../lib/api-mutations";
import { outsideForceQueryOptions, queryKeys, sellersQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { describeApiError } from "../lib/error-message";
import { sellerLabel } from "./metas";

/** Parameters > "Comissão fora do Force": sellers whose commission is calculated outside the Force. */
export function OutsideForceCommissionPage() {
  const api = useApi();
  const query = useQuery(outsideForceQueryOptions(api));
  const sellers = useQuery(sellersQueryOptions(api));

  if (query.isPending) {
    return (
      <div aria-busy="true">
        <SkeletonLines lines={4} label="Carregando…" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar a lista" />
      </Card>
    );
  }
  return <OutsideForceForm key={query.data.updatedAt ?? "vazio"} saved={query.data.sellers} sellers={sellers.data?.items ?? []} />;
}

function OutsideForceForm({ saved, sellers }: { saved: readonly { sellerCode: number; name: string | null }[]; sellers: readonly { code: number; name: string | null; active: boolean }[] }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [codes, setCodes] = useState<number[]>(() => saved.map((item) => item.sellerCode));
  const savedNames = new Map(saved.map((item) => [item.sellerCode, item.name]));
  const [pending, setPending] = useState<number | null>(null);

  const nameOf = (code: number) => sellerLabel(sellers.find((seller) => seller.code === code)?.name ?? savedNames.get(code) ?? "", code);
  const options = sellers.filter((seller) => !codes.includes(seller.code)).map((seller) => ({ code: seller.code, name: sellerLabel(seller.name, seller.code) }));

  const save = useMutation({
    mutationFn: (sellerCodes: number[]) => updateOutsideForceSellers(api, { sellerCodes }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.outsideForce, data);
      void queryClient.invalidateQueries({ queryKey: ["management"] });
      toast({ title: "Lista salva", tone: "success" });
    },
    onError: (error) => {
      const failure = describeApiError(error, "Não foi possível salvar a lista");
      toast({ title: failure.title, description: failure.description, tone: "danger" });
    },
  });

  const add = () => {
    if (pending === null) return;
    setCodes((list) => (list.includes(pending) ? list : [...list, pending]));
    setPending(null);
  };

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <Card>
        <CardBody className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <SellerPicker aria-label="Buscar vendedor" sellers={options} value={pending} onChange={setPending} />
            </div>
            <Button type="button" variant="secondary" leftIcon={<Plus size={14} aria-hidden="true" />} disabled={pending === null} onClick={add}>
              Adicionar
            </Button>
          </div>
          {codes.length === 0 ? (
            <EmptyState title="Nenhum vendedor" />
          ) : (
            <ul aria-label="Vendedores" className="m-0 flex list-none flex-col p-0">
              {codes.map((code) => (
                <li key={code} className="flex items-center gap-3 border-t border-line py-2 first:border-t-0">
                  <span className="min-w-0 flex-1 truncate font-medium">{nameOf(code)}</span>
                  <span className="text-sm tabular-nums text-fg-faint">{code}</span>
                  <Button type="button" variant="ghost" size="sm" aria-label={`Remover ${nameOf(code)}`} onClick={() => setCodes((list) => list.filter((other) => other !== code))}>
                    <X size={14} aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <div>
            <Button type="button" variant="primary" loading={save.isPending} onClick={() => save.mutate(codes)}>
              Salvar
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
