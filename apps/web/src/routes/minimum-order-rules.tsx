import {
  Alert,
  Button,
  Card,
  Combobox,
  Dialog,
  DialogClose,
  DialogContent,
  EmptyState,
  FormField,
  Input,
  Select,
  SkeletonLines,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@salesforce/ui";
import { formatMinimumValue, type MinimumOrderAction } from "@salesforce/domain";
import type { ApiSchema } from "@salesforce/contracts/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useState, type ComponentProps, type FormEvent } from "react";
import { QueryError } from "../components/query-error";
import { createMinimumOrderRule, deleteMinimumOrderRule, updateMinimumOrderAction, updateMinimumOrderRule } from "../lib/api-mutations";
import { citiesQueryOptions, minimumOrderSettingsQueryOptions, queryKeys, sellersQueryOptions } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { DEFAULT_RULE_LABEL, DEFAULT_RULE_SELLER_CODE } from "../lib/discount-rules";
import { describeApiError } from "../lib/error-message";
import { titleCase } from "@salesforce/ui";
import { errorStatus } from "../lib/http-error";

type Rule = ApiSchema<"MinimumOrderRuleRecord">;
type Dialogue = { kind: "create" } | { kind: "edit"; rule: Rule } | { kind: "delete"; rule: Rule } | null;

const ACTION_LABELS: Record<MinimumOrderAction, string> = { block: "Bloquear", warn: "Avisar" };

type Scope = Rule["scope"];

const SCOPE_LABELS: Record<Scope, string> = { seller: "Representante", city: "Cidade", state: "Estado" };

/** Whom a rule applies to, as the table and the dialogs show it. */
function targetLabel(rule: Rule): string {
  if (rule.scope === "city") return `Cidade: ${titleCase(rule.city ?? "")}/${rule.state ?? ""}`;
  if (rule.scope === "state") return `Estado: ${rule.state ?? ""}`;
  return rule.sellerCode === DEFAULT_RULE_SELLER_CODE ? DEFAULT_RULE_LABEL : (rule.sellerName ?? String(rule.sellerCode));
}

/** "2.500,00" or "2500.5" -> "2500.00" / "2500.5"; null when it is not an amount above zero with up to two decimals. */
export function parseMoneyText(text: string): string | null {
  const trimmed = text.trim();
  const plain = trimmed.includes(",") ? trimmed.replace(/\./g, "").replace(",", ".") : trimmed;
  return /^\d{1,9}(\.\d{1,2})?$/.test(plain) && Number(plain) > 0 ? plain : null;
}

function useSettingsInvalidation() {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.minimumOrder });
  };
}

function ActionSelect({ value, onValueChange, ...control }: Omit<ComponentProps<typeof Select>, "value" | "onChange" | "size" | "children"> & { value: MinimumOrderAction; onValueChange: (value: MinimumOrderAction) => void }) {
  return (
    <Select {...control} size="md" value={value} onChange={(event) => onValueChange(event.target.value as MinimumOrderAction)}>
      <option value="warn">{ACTION_LABELS.warn}</option>
      <option value="block">{ACTION_LABELS.block}</option>
    </Select>
  );
}

export function MinimumOrderRulesPage() {
  const api = useApi();
  const invalidate = useSettingsInvalidation();
  const [dialogue, setDialogue] = useState<Dialogue>(null);
  const query = useQuery(minimumOrderSettingsQueryOptions(api));
  const saveAction = useMutation({
    mutationFn: (action: MinimumOrderAction) => updateMinimumOrderAction(api, action),
    onSuccess: async () => {
      await invalidate();
      toast({ title: "Salvo", tone: "success" });
    },
  });

  return (
    <>
      <div className="flex justify-end">
        <Button variant="primary" leftIcon={<Plus size={15} strokeWidth={1.75} aria-hidden="true" />} onClick={() => setDialogue({ kind: "create" })}>
          Nova regra
        </Button>
      </div>
      {saveAction.isError ? (
        <Alert tone="danger" title={describeApiError(saveAction.error, "Não foi possível salvar").title} />
      ) : null}
      {query.data ? (
        <div className="mb-3 max-w-sm">
          <FormField label="Ao não atingir a venda mínima da negociação">
            <ActionSelect value={query.data.negotiationAction} disabled={saveAction.isPending} onValueChange={(action) => saveAction.mutate(action)} />
          </FormField>
        </div>
      ) : null}
      <Card>
        {query.isPending ? (
          <div aria-busy="true" className="p-3">
            <SkeletonLines lines={4} label="Carregando regras…" />
          </div>
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar as regras" />
        ) : query.data.items.length === 0 ? (
          <EmptyState title="Nenhuma regra" />
        ) : (
          <Table label="Regras de pedido mínimo">
            <TableCaption>Regras de pedido mínimo</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Regra para</TableHead>
                <TableHead>Valor mínimo</TableHead>
                <TableHead>Ao não atingir</TableHead>
                <TableHead>Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.data.items.map((rule) => (
                <TableRow key={rule.id}>
                  <TableCell>{targetLabel(rule)}</TableCell>
                  <TableCell>{formatMinimumValue(rule.minimumValue)}</TableCell>
                  <TableCell>{ACTION_LABELS[rule.action]}</TableCell>
                  <TableCell>
                    <span className="flex gap-2">
                      <Button variant="secondary" size="sm" onClick={() => setDialogue({ kind: "edit", rule })}>
                        Editar
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setDialogue({ kind: "delete", rule })}>
                        Excluir
                      </Button>
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <Dialog open={dialogue !== null} onOpenChange={(open) => (open ? undefined : setDialogue(null))}>
        {dialogue?.kind === "create" ? <RuleBody onClose={() => setDialogue(null)} /> : null}
        {dialogue?.kind === "edit" ? <RuleBody rule={dialogue.rule} onClose={() => setDialogue(null)} /> : null}
        {dialogue?.kind === "delete" ? <DeleteBody rule={dialogue.rule} onClose={() => setDialogue(null)} /> : null}
      </Dialog>
    </>
  );
}

function RuleBody({ rule, onClose }: { rule?: Rule; onClose: () => void }) {
  const api = useApi();
  const invalidate = useSettingsInvalidation();
  const sellers = useQuery(sellersQueryOptions(api));
  const cities = useQuery(citiesQueryOptions(api));
  const [scope, setScope] = useState<Scope>("seller");
  const [seller, setSeller] = useState<string | null>(null);
  const [state, setState] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [value, setValue] = useState(rule ? rule.minimumValue.replace(".", ",") : "");
  const [action, setAction] = useState<MinimumOrderAction>(rule?.action ?? "warn");
  const [showProblems, setShowProblems] = useState(false);
  const amount = parseMoneyText(value);
  const sellerMissing = rule === undefined && scope === "seller" && seller === null;
  const stateMissing = rule === undefined && scope !== "seller" && state === null;
  const cityMissing = rule === undefined && scope === "city" && city === null;
  const targetMissing = sellerMissing || stateMissing || cityMissing;
  const title = rule ? "Editar regra" : "Nova regra";

  const save = useMutation({
    mutationFn: () => {
      const body = { minimumValue: amount ?? "", action };
      if (rule) return updateMinimumOrderRule(api, rule.id, body);
      const target =
        scope === "seller" ? { sellerCode: Number(seller) } : { state: state ?? "", ...(scope === "city" ? { city: city ?? "" } : {}) };
      return createMinimumOrderRule(api, { scope, ...target, ...body });
    },
    onSuccess: async () => {
      await invalidate();
      toast({ title: "Regra salva", tone: "success" });
      onClose();
    },
  });
  const failure = !save.isError ? null : errorStatus(save.error) === 409 ? { title: `Já existe uma regra para ${scope === "city" ? "esta cidade" : scope === "state" ? "este estado" : "este representante"}`, description: undefined } : describeApiError(save.error, "Não foi possível salvar a regra");

  const sellerOptions = [
    { value: String(DEFAULT_RULE_SELLER_CODE), label: DEFAULT_RULE_LABEL, description: "Regra padrão" },
    ...(sellers.data?.items ?? []).map((item) => ({ value: String(item.code), label: item.name, description: String(item.code) })),
  ];

  const cityItems = cities.data?.items ?? [];
  const stateOptions = [...new Set(cityItems.map((item) => item.uf))].sort().map((uf) => ({ value: uf, label: uf }));
  const cityOptions = cityItems.filter((item) => item.uf === state).map((item) => ({ value: item.name, label: titleCase(item.name) }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setShowProblems(true);
    if (!targetMissing && amount !== null && !save.isPending) save.mutate();
  };

  return (
    <DialogContent
      title={title}
      description={rule ? targetLabel(rule) : undefined}
      className="max-w-lg"
      footer={
        <>
          <DialogClose asChild>
            <Button variant="secondary">Cancelar</Button>
          </DialogClose>
          <Button type="submit" form="minimum-order-form" variant="primary" loading={save.isPending}>
            Salvar
          </Button>
        </>
      }
    >
      <form id="minimum-order-form" onSubmit={submit} noValidate aria-label={title} className="flex flex-col gap-3">
        {failure ? (
          <Alert tone="danger" title={failure.title}>
            {failure.description}
          </Alert>
        ) : null}
        {rule ? null : (
          <>
            <FormField label="Regra por">
              <Select size="md" value={scope} onChange={(event) => setScope(event.target.value as Scope)}>
                {(Object.keys(SCOPE_LABELS) as Scope[]).map((value) => (
                  <option key={value} value={value}>
                    {SCOPE_LABELS[value]}
                  </option>
                ))}
              </Select>
            </FormField>
            {scope === "seller" ? (
              <FormField label="Representante" required error={showProblems && sellerMissing ? "Escolha o representante." : undefined}>
                {(controlProps) => <Combobox {...controlProps} options={sellerOptions} value={seller} loading={sellers.isPending} onValueChange={setSeller} />}
              </FormField>
            ) : (
              <FormField label="Estado" required error={showProblems && stateMissing ? "Escolha o estado." : undefined}>
                {(controlProps) => (
                  <Combobox
                    {...controlProps}
                    options={stateOptions}
                    value={state}
                    loading={cities.isPending}
                    onValueChange={(next) => {
                      setState(next);
                      setCity(null);
                    }}
                  />
                )}
              </FormField>
            )}
            {scope === "city" ? (
              <FormField label="Cidade" required error={showProblems && cityMissing ? "Escolha a cidade." : undefined}>
                {(controlProps) => <Combobox {...controlProps} options={cityOptions} value={city} disabled={state === null} loading={cities.isPending} onValueChange={setCity} />}
              </FormField>
            ) : null}
          </>
        )}
        <FormField label="Valor mínimo (R$)" required error={showProblems && amount === null ? "Informe um valor maior que zero." : undefined}>
          <Input size="md" inputMode="decimal" autoComplete="off" value={value} onChange={(event) => setValue(event.target.value)} />
        </FormField>
        <FormField label="Ao não atingir">
          <ActionSelect value={action} onValueChange={setAction} />
        </FormField>
      </form>
    </DialogContent>
  );
}

function DeleteBody({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const api = useApi();
  const invalidate = useSettingsInvalidation();
  const remove = useMutation({
    mutationFn: () => deleteMinimumOrderRule(api, rule.id),
    onSuccess: async () => {
      await invalidate();
      toast({ title: "Regra excluída", tone: "success" });
      onClose();
    },
  });
  const failure = remove.isError ? describeApiError(remove.error, "Não foi possível excluir a regra") : null;
  return (
    <DialogContent
      title="Excluir regra"
      description={`${targetLabel(rule)} - ${formatMinimumValue(rule.minimumValue)}`}
      className="max-w-lg"
      footer={
        <>
          <DialogClose asChild>
            <Button variant="secondary">Cancelar</Button>
          </DialogClose>
          <Button variant="danger" loading={remove.isPending} onClick={() => remove.mutate()}>
            Excluir
          </Button>
        </>
      }
    >
      {failure ? (
        <Alert tone="danger" title={failure.title}>
          {failure.description}
        </Alert>
      ) : null}
    </DialogContent>
  );
}
