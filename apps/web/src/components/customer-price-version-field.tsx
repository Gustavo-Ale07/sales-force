import type { ApiSchema } from "@salesforce/contracts/client";
import { FormField, Input, SearchSelect } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { updateCustomerPriceVersion } from "../lib/api-mutations";
import { customerPriceVersionQueryOptions } from "../lib/api-queries";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { describeCustomerWriteError } from "../lib/customer-form";
import { errorStatus, isHttpError } from "../lib/http-error";

type PriceVersion = ApiSchema<"CustomerPriceVersion">;

interface Choice {
  versionId: string;
  validUntil: string;
}

const VIGENTE = "";

/** What the server shows as the choice in force: nothing stored, or already lapsed, is "Vigente". */
function initialChoice(data: PriceVersion | undefined): Choice {
  const selection = data?.selection;
  return selection && selection.active ? { versionId: String(selection.versionId), validUntil: selection.validUntil } : { versionId: VIGENTE, validUntil: "" };
}

export interface PriceVersionFailure {
  title: string;
  description: string;
  conflict: boolean;
}

/**
 * PRICEVER-1: only manager and administrator read or change the customer's price-table version; for any other profile the
 * query never runs and the field does not exist. The server enforces the same rule.
 */
export function useCustomerPriceVersion(customerCode: number) {
  const api = useApi();
  const { authClient } = useAppServices();
  const queryClient = useQueryClient();
  const session = useQuery(sessionQueryOptions(authClient));
  const allowed = session.data?.role === "manager" || session.data?.role === "admin";
  const query = useQuery(customerPriceVersionQueryOptions(api, customerCode, allowed));
  const [edit, setEdit] = useState<Choice | null>(null);
  const initial = initialChoice(query.data);
  const choice = edit ?? initial;
  const visible = allowed && (query.data?.options.length ?? 0) > 0;
  const changed = visible && (choice.versionId !== initial.versionId || choice.validUntil !== initial.validUntil);
  const missingDate = choice.versionId !== VIGENTE && choice.validUntil === "";
  const missingVersion = choice.versionId === VIGENTE && choice.validUntil !== "";
  const mutation = useMutation({
    mutationFn: () => {
      const choosing = choice.versionId !== VIGENTE;
      return updateCustomerPriceVersion(api, customerCode, {
        versionId: choosing ? Number(choice.versionId) : null,
        validUntil: choosing ? choice.validUntil : null,
        expectedVersion: query.data?.selection?.version ?? null,
      });
    },
    onSuccess: (saved) => {
      queryClient.setQueryData(customerPriceVersionQueryOptions(api, customerCode, true).queryKey, saved);
      setEdit(null);
    },
    onError: (error) => {
      if (isHttpError(error) && error.code === "version_conflict") {
        setEdit(null);
        void queryClient.invalidateQueries({ queryKey: ["customers", "price-version", customerCode] });
      }
    },
  });
  const failure: PriceVersionFailure | null = mutation.isError
    ? isHttpError(mutation.error) && errorStatus(mutation.error) === 409 && mutation.error.code === "version_conflict"
      ? { title: "Não foi possível salvar a versão da tabela", description: "A versão da tabela foi alterada por outra pessoa. Os dados foram recarregados.", conflict: true }
      : { ...describeCustomerWriteError(mutation.error, "Não foi possível salvar a versão da tabela"), conflict: false }
    : null;
  return {
    visible,
    loading: allowed && query.isPending,
    data: query.data,
    choice,
    changed,
    missingDate,
    missingVersion,
    failure,
    set: (patch: Partial<Choice>) => setEdit({ ...choice, ...patch }),
    save: mutation.mutateAsync,
    pending: mutation.isPending,
  };
}

export function CustomerPriceVersionField({ state, showProblems }: { state: ReturnType<typeof useCustomerPriceVersion>; showProblems: boolean }) {
  if (!state.visible || !state.data) return null;
  const options = [{ value: VIGENTE, label: "Vigente" }, ...state.data.options.map((option) => ({ value: String(option.versionId), label: option.label }))];
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FormField label="Versão da tabela de preço" error={showProblems && state.missingVersion ? "Escolha a versão." : undefined}>
        <SearchSelect
          options={options}
          value={state.choice.versionId}
          searchable={false}
          disabled={state.pending}
          onValueChange={(value) => state.set(value === VIGENTE ? { versionId: VIGENTE, validUntil: "" } : { versionId: value })}
        />
      </FormField>
      <FormField label="Válido até" error={showProblems && state.missingDate ? "Informe a data." : undefined}>
        <Input type="date" value={state.choice.validUntil} disabled={state.pending} onChange={(event) => state.set({ validUntil: event.target.value })} />
      </FormField>
    </div>
  );
}
