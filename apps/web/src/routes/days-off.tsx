import type { ApiSchema } from "@salesforce/contracts/client";
import { Button, Card, CardBody, DatePicker, EmptyState, FormField, Select, SkeletonLines, toast } from "@salesforce/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import { setDayOff } from "../lib/api-mutations";
import { callApi } from "../lib/api";
import { useApi } from "../lib/app-context";
import { describeApiError } from "../lib/error-message";

type Kind = ApiSchema<"DaysOff">["days"][number]["kind"];

const KINDS: Record<Kind, string> = { holiday: "Feriado", vacation: "Férias", half: "Meio período", worked: "Trabalhamos neste dia" };
/** What the manager registers by period; "worked" is chosen on an automatic holiday. */
const REGISTERED_KINDS = ["holiday", "vacation", "half"] as const satisfies readonly Kind[];
const MAX_PERIOD = 90;
const queryKey = ["management", "days-off"] as const;

const weekday = new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" });
const dayText = (iso: string): string =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} · ${weekday.format(new Date(`${iso}T00:00:00Z`)).replace(".", "")}`;

type Entry = ApiSchema<"DaysOff">["days"][number];

/** The holiday's name when there is one: on its own for an automatic holiday, with what the manager did to it otherwise. */
function entryLabel(entry: Entry): string {
  if (entry.automatic) return entry.name ?? KINDS.holiday;
  if (entry.name === null) return KINDS[entry.kind];
  return entry.kind === "worked" ? `${entry.name} · ${KINDS.worked.toLowerCase()}` : `${KINDS[entry.kind]} · ${entry.name}`;
}

/** Monday to Friday from `from` to `to`, inclusive; weekends are never worked. Null when the period is too long. */
export function workDaysBetween(from: string, to: string): string[] | null {
  const days: string[] = [];
  const date = new Date(`${from}T00:00:00Z`);
  for (let length = 0; date.toISOString().slice(0, 10) <= to; length += 1) {
    if (length >= MAX_PERIOD) return null;
    const weekDay = date.getUTCDay();
    if (weekDay !== 0 && weekDay !== 6) days.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return days;
}

/** Parameters > "Dias sem trabalho": holidays, vacation and half days used by the management forecast (manager only). */
export function DaysOffPage() {
  const api = useApi();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey, queryFn: () => callApi(() => api.GET("/management/days-off", {})) });
  const [kind, setKind] = useState<Kind>("holiday");
  const [from, setFrom] = useState<string>();
  const [to, setTo] = useState<string>();

  const save = useMutation({
    // One call per day: the server registers and audits each day on its own.
    mutationFn: async ({ days, value }: { days: string[]; value: Kind | null }) => {
      for (const day of days) await setDayOff(api, day, value);
    },
    onSuccess: (_, { value, days }) => {
      if (value !== null && value !== "worked") {
        setFrom(undefined);
        setTo(undefined);
      }
      toast({ title: value === null ? "Dia removido" : days.length === 1 && value === "worked" ? "Dia de trabalho" : "Dias registrados", tone: "success" });
    },
    onError: (error) => {
      const failure = describeApiError(error, "Não foi possível salvar");
      toast({ title: failure.title, description: failure.description, tone: "danger" });
    },
    // Also after a failure: part of a period may have been saved. The forecast depends on the calendar.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["management"] }),
  });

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
        <EmptyState compact title="Sem dados agora" />
        <div className="flex justify-center pb-4">
          <Button size="sm" onClick={() => void query.refetch()} loading={query.isRefetching} leftIcon={<RefreshCw size={13} aria-hidden="true" />}>
            Tentar de novo
          </Button>
        </div>
      </Card>
    );
  }

  const register = () => {
    if (from === undefined) return;
    const days = workDaysBetween(from, to === undefined || to < from ? from : to);
    if (days === null) return void toast({ title: "Período muito longo", description: `Escolha até ${MAX_PERIOD} dias.`, tone: "danger" });
    if (days.length === 0) return void toast({ title: "Só há fim de semana", description: "Escolha um dia de segunda a sexta.", tone: "danger" });
    save.mutate({ days, value: kind });
  };
  // The day a one-day action (remove, back to the holiday, "we work") is running on.
  const acting = save.isPending && (save.variables.value === null || save.variables.value === "worked") ? save.variables.days[0] : undefined;
  // Newest first.
  const registered = [...query.data.days].reverse();

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      <Card>
        <CardBody className="flex flex-col gap-3">
          <form
            aria-label="Registrar dias sem trabalho"
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              register();
            }}
          >
            <FormField label="Tipo">
              <Select size="md" value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
                {REGISTERED_KINDS.map((value) => (
                  <option key={value} value={value}>
                    {KINDS[value]}
                  </option>
                ))}
              </Select>
            </FormField>
            <DatePicker label="De" placeholder="De" value={from} clearable onChange={setFrom} />
            <DatePicker label="Até" placeholder="Até" value={to} min={from} clearable onChange={setTo} />
            <Button type="submit" variant="primary" leftIcon={<Plus size={14} aria-hidden="true" />} disabled={from === undefined} loading={save.isPending && acting === undefined}>
              Registrar
            </Button>
          </form>
          {registered.length === 0 ? (
            <EmptyState title="Nenhum dia registrado" />
          ) : (
            <ul aria-label="Dias sem trabalho" className="m-0 flex max-h-[60vh] list-none flex-col overflow-y-auto p-0">
              {registered.map((entry) => (
                <li key={entry.day} className="flex items-center gap-3 border-t border-line py-1.5">
                  <span className="flex-1 font-semibold tabular-nums">{dayText(entry.day)}</span>
                  <span className="flex items-center gap-2 text-fg-muted">
                    {entryLabel(entry)}
                    {entry.automatic ? <span className="rounded border border-line px-1.5 text-[11px] uppercase leading-4">automático</span> : null}
                  </span>
                  {entry.automatic ? (
                    <Button variant="ghost" size="sm" disabled={save.isPending} loading={acting === entry.day} onClick={() => save.mutate({ days: [entry.day], value: "worked" })}>
                      Trabalhamos neste dia
                    </Button>
                  ) : entry.kind === "worked" ? (
                    <Button variant="ghost" size="sm" disabled={save.isPending} loading={acting === entry.day} onClick={() => save.mutate({ days: [entry.day], value: null })}>
                      Voltar ao feriado
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Remover ${dayText(entry.day)}`}
                      disabled={save.isPending}
                      loading={acting === entry.day}
                      onClick={() => save.mutate({ days: [entry.day], value: null })}
                    >
                      <X size={14} aria-hidden="true" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
