import { Button, Card, EmptyState, ForbiddenState, LoadingPanel, PageHeader, Select, Tabs, TabsContent, TabsList, TabsTrigger, toast } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";
import { FilterSheet, type FilterSheetValues } from "../components/filter-sheet";
import { CommissionTab } from "../components/management/commission-tab";
import { CustomersTab } from "../components/management/customers-tab";
import { DetailPanel } from "../components/management/detail-panel";
import { MonthTab } from "../components/management/month-tab";
import { RegionsTab } from "../components/management/regions-tab";
import { ProductsFilter, ProductsTab } from "../components/management/products-tab";
import { SellersTab } from "../components/management/sellers-tab";
import { SimulatorTab } from "../components/management/simulator-tab";
import { QueryError } from "../components/query-error";
import { downloadFile } from "../lib/api-imports";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { describeApiError } from "../lib/error-message";
import {
  managementMonthQueryOptions,
  managementProductsQueryOptions,
  monthOptionLabel,
  PERIOD_ADDRESS,
  periodOf,
  productsParams,
  type ManagementSearch,
  type ManagementTab,
} from "../lib/management";
import { compact } from "../lib/search-params";
import { sellerLabel } from "./metas";

type Tab = "mes" | ManagementTab;

/** "Exportar" downloads what the open tab shows. */
const EXPORTS: Record<Exclude<Tab, "simulador">, { path: string; name: string }> = {
  mes: { path: "/management/month.xlsx", name: "gestao" },
  representantes: { path: "/management/month.xlsx", name: "gestao" },
  clientes: { path: "/management/customers.xlsx", name: "gestao-clientes" },
  regioes: { path: "/management/regions.xlsx", name: "gestao-regioes" },
  comissao: { path: "/management/commission.xlsx", name: "gestao-comissao" },
  produtos: { path: "/management/products.xlsx", name: "gestao-produtos" },
};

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
  const tab: Tab = search.aba ?? "mes";
  const productParams = productsParams(search, search.mes ?? data?.month ?? "");
  const products = useQuery({ ...managementProductsQueryOptions(api, productParams), enabled: tab === "produtos" && synced });
  const months = tab === "produtos" ? products.data : data;

  const update = (next: ManagementSearch) =>
    void navigate({ to: "/gestao", search: compact({ ...search, ...next }) as ManagementSearch, replace: true });

  const exportMonth = async () => {
    if (!data || tab === "simulador") return;
    setExporting(true);
    try {
      const file = EXPORTS[tab];
      const area = tab === "regioes" ? compact({ uf: search.uf, city: search.cidade, neighborhood: search.bairro }) : {};
      const query = tab === "produtos" ? productParams : { ...params, ...area, month: data.month };
      await downloadFile(file.path, query, `${file.name}-${query.month ?? data.month}.xlsx`);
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
  const monthValue = search.mes ?? data?.month ?? "";
  const monthList = months?.availableMonths ?? data?.availableMonths ?? [];

  return (
    <>
      <PageHeader
        title="Gestão"
        actions={
          data && tab !== "simulador" ? (
            <>
              <Select aria-label="Mês" wrapperClassName="w-[210px]" value={monthValue} onChange={(event) => update({ mes: event.target.value })}>
                {(monthList.includes(monthValue) ? monthList : [monthValue, ...monthList]).map((month) => (
                  <option key={month} value={month}>
                    {monthOptionLabel(month)}
                  </option>
                ))}
              </Select>
              {tab === "produtos" ? (
                products.data ? <ProductsFilter data={products.data} value={search} onApply={(next) => update(next)} /> : null
              ) : filterable ? (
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
        <Tabs value={tab} onValueChange={(value) => update({ aba: value === "mes" ? undefined : (value as ManagementTab) })}>
          <TabsList aria-label="Gestão">
            <TabsTrigger value="mes">Mês</TabsTrigger>
            <TabsTrigger value="clientes">Clientes</TabsTrigger>
            <TabsTrigger value="representantes">Representantes</TabsTrigger>
            <TabsTrigger value="regioes">Regiões</TabsTrigger>
            <TabsTrigger value="comissao">Comissão</TabsTrigger>
            <TabsTrigger value="produtos">Produtos</TabsTrigger>
            <TabsTrigger value="simulador">Simulador</TabsTrigger>
          </TabsList>
          <div aria-busy={query.isPlaceholderData} className={query.isPlaceholderData ? "opacity-70" : undefined}>
            <TabsContent value="mes">
              <MonthTab data={query.data} params={params} />
            </TabsContent>
            <TabsContent value="clientes">
              <CustomersTab params={params} />
            </TabsContent>
            <TabsContent value="regioes">
              <RegionsTab params={params} search={{ uf: search.uf, cidade: search.cidade, bairro: search.bairro }} onNavigate={(next) => update({ uf: next.uf, cidade: next.cidade, bairro: next.bairro })} />
            </TabsContent>
            <TabsContent value="comissao">
              <CommissionTab params={params} />
            </TabsContent>
            <TabsContent value="produtos">
              <ProductsTab query={products} period={periodOf(search.periodo)} onPeriod={(period) => update({ periodo: PERIOD_ADDRESS[period] })} />
            </TabsContent>
            <TabsContent value="simulador">
              <SimulatorTab orderId={search.pedido} onOrder={(pedido) => update({ pedido })} />
            </TabsContent>
            <TabsContent value="representantes">
              <SellersTab data={query.data} selected={search.representante} onSelect={(representante) => update({ representante })} />
            </TabsContent>
          </div>
        </Tabs>
      )}
      {synced ? <DetailPanel data={data} search={search} params={params} /> : null}
    </>
  );
}
