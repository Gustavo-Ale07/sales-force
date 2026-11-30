import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  FilterBar,
  FilterChip,
  FilterField,
  PageHeader,
  Pagination,
  SearchInput,
  StatusBadge,
  StatusDot,
  Select,
  SortableHead,
  StatGrid,
  StatTile,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableLoadingRows,
  TableMessageRow,
  TableRow,
  formatDocument,
  titleCase,
  type SortDirection,
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { CustomerShareControl } from "../components/customer-share";
import { CustomerCreateDialog } from "../components/customer-create-dialog";
import { ExportButton } from "../components/export-button";
import { ImportDialog } from "../components/import-dialog";
import { PendingCustomerRows, usePendingRegistrations } from "../components/customer-pending-rows";
import { useCustomerWriteFlags } from "../lib/use-customer-write";
import { MetricValueText, METRIC_VISUALS } from "../components/metric-value";
import { showsCustomerBlock } from "../lib/phase1";
import { QueryError } from "../components/query-error";
import { customerLettersQueryOptions,
  customersQueryOptions, dashboardQueryOptions, sellersQueryOptions, type CustomersParams } from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { type CustomersSearch } from "../lib/route-search";
import { asInt, asOneOf, compact } from "../lib/search-params";
import { useSearchBox } from "../lib/use-search-box";

export interface CustomersPageProps {
  params: CustomersSearch;
  onSearchChange: (next: CustomersSearch) => void;
  onOpenCustomer: (code: number) => void;
}

const COLUMNS = 7;

function sortDirection(sort: CustomersSearch["sort"], field: "name" | "code"): SortDirection | null {
  if (sort === field) return "asc";
  if (sort === `-${field}`) return "desc";
  return null;
}

function toggleSort(sort: CustomersSearch["sort"], field: "name" | "code"): ApiSchema<"CustomerSort"> {
  return sort === field ? (`-${field}` as ApiSchema<"CustomerSort">) : field;
}

export function CustomersPage({ params, onSearchChange, onOpenCustomer }: CustomersPageProps) {
  const api = useApi();
  const { canCreate } = useCustomerWriteFlags();
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const apiParams: CustomersParams = { ...params, page: params.page ?? 1, pageSize: params.pageSize ?? 25, sort: params.sort ?? "name" };
  const query = useQuery(customersQueryOptions(api, apiParams));
  const lettersQuery = useQuery(
    customerLettersQueryOptions(api, {
      ...(params.search === undefined ? {} : { search: params.search }),
      ...(params.sellerCode === undefined ? {} : { sellerCode: params.sellerCode }),
      ...(params.hasPriceTable === undefined ? {} : { hasPriceTable: params.hasPriceTable }),
    }),
  );
  const letters = lettersQuery.data?.letters ?? [];
  const sellers = useQuery(sellersQueryOptions(api));
  // Phase 1 registry: the portfolio indicator tiles are a dashboard extra and are neither fetched nor shown.
  const dashboard = useQuery({ ...dashboardQueryOptions(api), enabled: showsCustomerBlock("portfolioIndicators") });
  const portfolio = dashboard.data?.groups.find((group) => group.key === "portfolio");

  const change = (patch: Partial<CustomersSearch>) => onSearchChange(compact({ ...params, page: undefined, ...patch }));
  const [searchText, setSearchText] = useSearchBox(params.search, (search) => change({ search }));

  const sellerOptions = sellers.data?.items ?? [];
  const withSellers = sellerOptions.length > 1;
  const sellerName = sellerOptions.find((s) => s.code === params.sellerCode)?.name;
  const hasFilters =
    params.search !== undefined || params.sellerCode !== undefined || params.hasPriceTable !== undefined || params.initial !== undefined;
  const filtersBeyondSearch = params.sellerCode !== undefined || params.hasPriceTable !== undefined || params.initial !== undefined;
  // Customers saved and still being delivered to Sankhya head the unfiltered first page.
  const pendingAll = usePendingRegistrations(canCreate);
  const pending = !hasFilters && (params.page ?? 1) === 1 ? pendingAll : [];
  const clearAll = () => onSearchChange(compact({ sort: params.sort, pageSize: params.pageSize }));

  return (
    <>
      <PageHeader
        title="Clientes"
        count={query.data ? query.data.total.toLocaleString("pt-BR") : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {showsCustomerBlock("export") ? <ExportButton resource="customers" query={{ search: params.search, sellerCode: params.sellerCode }} /> : null}
            {canCreate && showsCustomerBlock("import") ? (
              <Button variant="secondary" size="lg" onClick={() => setImporting(true)}>
                Importar planilha
              </Button>
            ) : null}
            {canCreate ? (
              <Button variant="primary" size="lg" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setCreating(true)}>
                Novo cliente
              </Button>
            ) : undefined}
          </div>
        }
      />
      {canCreate ? <CustomerCreateDialog open={creating} onOpenChange={setCreating} /> : null}
      {canCreate && showsCustomerBlock("import") ? <ImportDialog open={importing} onOpenChange={setImporting} type="customers" /> : null}

      {showsCustomerBlock("portfolioIndicators") && portfolio && portfolio.metrics.length > 0 ? (
        <section aria-label={portfolio.label} className="max-sm:hidden">
          <StatGrid className="sm:grid-cols-2">
              {portfolio.metrics.map((metric) => {
                const visual = METRIC_VISUALS[metric.key];
                return (
                  <StatTile
                    key={metric.key}
                    label={metric.label}
                    value={<MetricValueText metric={metric} />}
                    hint={metric.description ?? undefined}
                    tone={visual?.tone}
                    icon={visual?.icon}
                  />
                );
              })}
          </StatGrid>
        </section>
      ) : null}

      <FilterBar
        aria-label="Filtros da carteira"
        grid
        activeCount={[params.search, params.sellerCode, params.hasPriceTable].filter((value) => value !== undefined).length}
      >
        <FilterField label="Busca" keepVisible className={withSellers ? "lg:col-span-6" : "sm:col-span-2 lg:col-span-9"}>
          <SearchInput
            size="md"
            value={searchText}
            onValueChange={setSearchText}
            placeholder="Buscar por nome, código ou documento"
            aria-label="Buscar cliente"
          />
        </FilterField>
        {withSellers ? (
          <FilterField label="Vendedor" className="lg:col-span-3">
            <Select size="md" value={params.sellerCode ?? ""} onChange={(e) => change({ sellerCode: asInt(e.target.value, 0) })}>
              <option value="">Todos</option>
              {sellerOptions.map((seller) => (
                <option key={seller.code} value={seller.code}>
                  {seller.name}
                </option>
              ))}
            </Select>
          </FilterField>
        ) : null}
        <FilterField label="Tabela de preço" className="lg:col-span-3">
          <Select
            size="md"
            value={params.hasPriceTable ?? ""}
            onChange={(e) => change({ hasPriceTable: asOneOf(e.target.value, ["true", "false"] as const) })}
          >
            <option value="">Todos</option>
            <option value="true">Com tabela de preço</option>
            <option value="false">Sem tabela de preço</option>
          </Select>
        </FilterField>
      </FilterBar>

      {letters.length > 0 ? (
        <nav aria-label="Índice alfabético" className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant={params.initial === undefined ? "primary" : "secondary"} aria-pressed={params.initial === undefined} onClick={() => change({ initial: undefined })}>
            A–Z
          </Button>
          {letters.map((entry) => (
            <Button
              key={entry.letter}
              size="sm"
              variant={params.initial === entry.letter ? "primary" : "secondary"}
              aria-pressed={params.initial === entry.letter}
              aria-label={`Clientes com ${entry.letter}: ${entry.count}`}
              title={`${entry.count}`}
              onClick={() => change({ initial: params.initial === entry.letter ? undefined : entry.letter })}
            >
              {entry.letter}
            </Button>
          ))}
        </nav>
      ) : null}

      {hasFilters ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Filtros ativos">
          {params.search ? <FilterChip onRemove={() => change({ search: undefined })}>{`Busca: ${params.search}`}</FilterChip> : null}
          {params.sellerCode !== undefined ? (
            <FilterChip onRemove={() => change({ sellerCode: undefined })}>{`Vendedor: ${sellerName ?? params.sellerCode}`}</FilterChip>
          ) : null}
          {params.initial ? <FilterChip onRemove={() => change({ initial: undefined })}>{`Letra: ${params.initial}`}</FilterChip> : null}
          {params.hasPriceTable ? (
            <FilterChip onRemove={() => change({ hasPriceTable: undefined })}>
              {params.hasPriceTable === "true" ? "Com tabela de preço" : "Sem tabela de preço"}
            </FilterChip>
          ) : null}
          <button type="button" onClick={clearAll} className="text-xs text-accent hover:underline">
            Limpar filtros
          </button>
        </div>
      ) : null}

      <Card aria-busy={query.isFetching}>
        <Table label="Clientes" cards>
          <TableCaption>Clientes</TableCaption>
          <TableHeader>
            <TableRow>
              <SortableHead
                direction={sortDirection(params.sort ?? "name", "code")}
                onSort={() => change({ sort: toggleSort(params.sort, "code") })}
              >
                Código
              </SortableHead>
              <SortableHead
                direction={sortDirection(params.sort ?? "name", "name")}
                onSort={() => change({ sort: toggleSort(params.sort ?? "name", "name") })}
              >
                Cliente
              </SortableHead>
              <TableHead>Documento</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead>Vendedor</TableHead>
              <TableHead>Tabela de preço</TableHead>
              <TableHead>
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <PendingCustomerRows items={pending} />
            {query.isPending ? (
              <TableLoadingRows columns={COLUMNS} />
            ) : query.isError ? (
              <TableMessageRow colSpan={COLUMNS}>
                <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
              </TableMessageRow>
            ) : query.data.items.length === 0 && pending.length === 0 ? (
              <TableMessageRow colSpan={COLUMNS}>
                <EmptyState
                  compact
                  title={
                    params.search
                      ? `Nenhum cliente encontrado para “${params.search}”${filtersBeyondSearch ? " com estes filtros" : ""}.`
                      : hasFilters
                        ? "Nenhum cliente com estes filtros."
                        : "Nenhum cliente disponível"
                  }
                />
              </TableMessageRow>
            ) : (
              query.data.items.map((customer) => (
                <TableRow key={customer.code} interactive className="group" onActivate={() => onOpenCustomer(customer.code)}>
                  <TableCell label="Código" className="tabular-nums text-fg-muted">{customer.code}</TableCell>
                  <TableCell wrap card="title" className="min-w-[12rem] max-sm:order-first">
                    <span className="flex items-center gap-2">
                      <Avatar name={titleCase(customer.name)} seed={String(customer.code)} size="sm" />
                      <span className="min-w-0">
                        <span className="block font-semibold">{titleCase(customer.name)}</span>
                        {customer.tradeName ? <span className="block text-xs text-fg-muted">{titleCase(customer.tradeName)}</span> : null}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell label="Documento">{formatDocument(customer.document)}</TableCell>
                  <TableCell label="Situação">
                    <CustomerStatus active={customer.active} blocked={customer.blocked} overdue={customer.overdue === true} />
                  </TableCell>
                  <TableCell label="Vendedor">
                    {customer.sellerCode === null ? (
                      <StatusBadge tone="warning">Sem vendedor</StatusBadge>
                    ) : (
                      (customer.sellerName ?? <span className="text-fg-faint">—</span>)
                    )}
                  </TableCell>
                  <TableCell card="hide">
                    {customer.priceTableCode === null ? (
                      <span className="text-fg-faint">Sem tabela</span>
                    ) : (
                      `Tabela ${customer.priceTableCode}`
                    )}
                  </TableCell>
                  <TableCell card="action">
                    <div className="flex items-center justify-end gap-1.5">
                    <CustomerShareControl customerCode={customer.code} customerName={titleCase(customer.name)} variant="icon" />
                    {/* Straight to a new order for this customer; the click must not also open the customer. */}
                    {/* On hover-capable screens the action shows on row hover/focus; touch screens keep it visible. */}
                    <Button
                      asChild
                      size="sm"
                      variant="secondary"
                      className="transition-opacity duration-[var(--sf-dur-fast)] [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Link
                        to="/pedidos/novo"
                        search={{ customer: customer.code }}
                        aria-label={`Novo pedido para ${titleCase(customer.name)}`}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Plus size={12} aria-hidden="true" />
                        Novo pedido
                      </Link>
                    </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {query.data ? (
          <Pagination
            page={query.data.page}
            pageSize={query.data.pageSize}
            total={query.data.total}
            onPageChange={(page) => onSearchChange(compact({ ...params, page: page > 1 ? page : undefined }))}
            onPageSizeChange={(pageSize) => change({ pageSize })}
          />
        ) : null}
      </Card>
    </>
  );
}

export function CustomerStatus({ active, blocked, overdue = false }: { active: boolean; blocked: boolean; overdue?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
      <StatusDot tone={active ? "success" : "neutral"}>{active ? "Ativo" : "Inativo"}</StatusDot>
      {blocked ? <StatusDot tone="danger">Bloqueado</StatusDot> : null}
      {overdue ? <StatusDot tone="warning">Vencido</StatusDot> : null}
    </span>
  );
}
