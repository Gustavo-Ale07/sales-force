import { Button, Card, EmptyState, ForbiddenState, LoadingPanel, PageHeader, Select, Tabs, TabsContent, TabsList, TabsTrigger, toast } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";
import { FilterSheet, type FilterSheetValues } from "../components/filter-sheet";
import { MonthTab } from "../components/management/month-tab";
import { SellersTab } from "../components/management/sellers-tab";
import { QueryError } from "../components/query-error";
import { downloadFile } from "../lib/api-imports";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { describeApiError } from "../lib/error-message";
import { managementMonthQueryOptions, monthOptionLabel, type ManagementSearch } from "../lib/management";
import { compact } from "../lib/search-params";
import { sellerLabel } from "./metas";

type Tab = "mes" | "representantes";

/** "Gestão": only for the account the server granted it to. Without the grant nothing of the panel is requested. */
export function ManagementPage() {
  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient));
  if (session.isPending) return <LoadingPanel title="Carregando…" lines={3} />;
  if (session.data?.managementPanel !== true) return <ForbiddenState title="Acesso negado" />;
  return <ManagementPanel />;
}

function ManagementPanel() {
  const api = useApi();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as ManagementSearch;
  const [exporting, setExporting] = useState(false);
  const params = compact({ month: search.mes, group: search.grupo, supervisor: search.supervisor });
  const query = useQuery(managementMonthQueryOptions(api, params));
  const data = query.data;
  const synced = data !== undefined && data.syncedAt !== null;

  const update = (next: ManagementSearch) =>
    void navigate({ to: "/gestao", search: compact({ ...search, ...next }) as ManagementSearch, replace: true });

  const exportMonth = async () => {
    if (!data) return;
    setExporting(true);
    try {
      await downloadFile("/management/month.xlsx", { ...params, month: data.month }, `gestao-${data.month}.xlsx`);
    } catch (error) {
      toast({ title: describeApiError(error, "Não foi possível exportar").description, tone: "danger" });
    } finally {
      setExporting(false);
    }
  };

  const sections = [
    {
      key: "grupo",
      label: "Grupo",
      mode: "single" as const,
      options: (data?.groupOptions ?? []).map((group) => ({ value: String(group.code), label: sellerLabel(group.name, group.code) })),
    },
    {
      key: "supervisor",
      label: "Supervisor",
      mode: "single" as const,
      options: (data?.supervisorOptions ?? []).map((person) => ({ value: String(person.code), label: sellerLabel(person.name, person.code) })),
    },
  ];
  const selection: FilterSheetValues = {
    grupo: search.grupo === undefined ? [] : [String(search.grupo)],
    supervisor: search.supervisor === undefined ? [] : [String(search.supervisor)],
  };
  const filterable = sections.some((section) => section.options.length > 0);
  const code = (values: readonly string[] | undefined) => (values?.[0] === undefined ? undefined : Number(values[0]));
  const tab: Tab = search.aba ?? "mes";

  return (
    <>
      <PageHeader
        title="Gestão"
        actions={
          data ? (
            <>
              <Select aria-label="Mês" wrapperClassName="w-[210px]" value={search.mes ?? data.month} onChange={(event) => update({ mes: event.target.value })}>
                {(data.availableMonths.includes(data.month) ? data.availableMonths : [data.month, ...data.availableMonths]).map((month) => (
                  <option key={month} value={month}>
                    {monthOptionLabel(month)}
                  </option>
                ))}
              </Select>
              {filterable ? (
                <FilterSheet
                  sections={sections}
                  value={selection}
                  onApply={(next) => update({ grupo: code(next.grupo), supervisor: code(next.supervisor) })}
                />
              ) : null}
              {synced ? (
                <Button variant="secondary" leftIcon={<Download size={16} aria-hidden="true" />} loading={exporting} onClick={() => void exportMonth()}>
                  Exportar
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      {query.isPending ? (
        <LoadingPanel title="Carregando painel…" lines={6} />
      ) : query.isError ? (
        <Card>
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
        </Card>
      ) : query.data.syncedAt === null ? (
        <Card>
          <EmptyState title="Sem dados ainda" />
        </Card>
      ) : (
        <Tabs value={tab} onValueChange={(value) => update({ aba: value === "representantes" ? value : undefined })}>
          <TabsList aria-label="Gestão">
            <TabsTrigger value="mes">Mês</TabsTrigger>
            <TabsTrigger value="representantes">Representantes</TabsTrigger>
          </TabsList>
          <div aria-busy={query.isPlaceholderData} className={query.isPlaceholderData ? "opacity-70" : undefined}>
            <TabsContent value="mes">
              <MonthTab data={query.data} />
            </TabsContent>
            <TabsContent value="representantes">
              <SellersTab data={query.data} selected={search.representante} onSelect={(representante) => update({ representante })} />
            </TabsContent>
          </div>
        </Tabs>
      )}
    </>
  );
}
