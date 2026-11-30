import type { ApiSchema } from "@salesforce/contracts/client";
import { customerStateLabel } from "@salesforce/domain";
import { Avatar, Button, StatusBadge, TableCell, TableRow, formatDocument, titleCase, toast } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { customerRegistrationsQueryOptions, queryKeys, sellersQueryOptions } from "../lib/api-queries";
import { setRegistrationSeller } from "../lib/api-mutations";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { describeCustomerWriteError } from "../lib/customer-form";
import { SellerPicker } from "./seller-picker";

type Registration = ApiSchema<"CustomerRegistrationView">;

/** Registrations still being delivered to Sankhya (no code yet): `sent` ones already come with the customer list. */
export function usePendingRegistrations(enabled: boolean): Registration[] {
  const api = useApi();
  const query = useQuery({ ...customerRegistrationsQueryOptions(api), enabled });
  return (query.data?.items ?? []).filter((item) => item.sendState === "pending");
}

/** Rows of the customer table for customers saved and not yet in Sankhya: discreet "Envio pendente", "Novo pedido" off until the code arrives. */
export function PendingCustomerRows({ items, showSeller = true }: { items: readonly Registration[]; showSeller?: boolean }) {
  const api = useApi();
  const { authClient } = useAppServices();
  const queryClient = useQueryClient();
  const session = useQuery(sessionQueryOptions(authClient));
  const manages = session.data?.role === "manager" || session.data?.role === "admin";
  const sellers = useQuery({ ...sellersQueryOptions(api), enabled: manages && items.some((item) => item.sellerCode === null) });
  const activeSellers = (sellers.data?.items ?? []).filter((seller) => seller.active);
  const setSeller = useMutation({
    mutationFn: (input: { registrationId: string; sellerCode: number }) => setRegistrationSeller(api, input.registrationId, input.sellerCode),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.customerRegistrations }),
    onError: (error) => toast({ title: describeCustomerWriteError(error, "Não foi possível definir o vendedor").description, tone: "danger" }),
  });

  return (
    <>
      {items.map((item) => {
        const sellerName = activeSellers.find((seller) => seller.code === item.sellerCode)?.name;
        return (
          <TableRow key={item.registrationId} data-testid="pending-customer">
            <TableCell card="hide" className="text-fg-faint">
              —
            </TableCell>
            <TableCell wrap card="title" className="min-w-[12rem] max-sm:order-first">
              <span className="flex items-center gap-2">
                <Avatar name={titleCase(item.name)} seed={item.registrationId} size="sm" className="max-sm:hidden" />
                <span className="min-w-0">
                  <span className="block font-semibold">{titleCase(item.name)}</span>
                  <span className="mt-0.5 block text-sm font-normal tabular-nums text-fg-muted sm:hidden">{formatDocument(item.document)}</span>
                </span>
              </span>
            </TableCell>
            <TableCell card="hide">{formatDocument(item.document)}</TableCell>
            <TableCell>
              <StatusBadge tone="warning">{customerStateLabel("awaiting_send")}</StatusBadge>
            </TableCell>
            {showSeller ? (
              <TableCell label="Vendedor">
                {item.sellerCode !== null ? (
                  (sellerName ?? <span className="text-fg-faint">—</span>)
                ) : manages ? (
                  <SellerPicker
                    size="sm"
                    aria-label={`Vendedor de ${titleCase(item.name)}`}
                    sellers={activeSellers}
                    value={null}
                    disabled={sellers.isPending || setSeller.isPending}
                    onChange={(code) => {
                      if (code !== null) setSeller.mutate({ registrationId: item.registrationId, sellerCode: code });
                    }}
                  />
                ) : (
                  <StatusBadge tone="warning">Sem vendedor</StatusBadge>
                )}
              </TableCell>
            ) : null}
            <TableCell card="hide">
              <span className="text-fg-faint">—</span>
            </TableCell>
            <TableCell card="action">
              <Button size="sm" variant="secondary" disabled aria-label={`Novo pedido para ${titleCase(item.name)}`} leftIcon={<Plus size={12} aria-hidden="true" />}>
                Novo pedido
              </Button>
            </TableCell>
          </TableRow>
        );
      })}
    </>
  );
}
