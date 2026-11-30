import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Avatar,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  PageHeader,
  Pagination,
  SearchInput,
  Skeleton,
  StatusBadge,
  StatusDot,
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
  normalizeSearch,
  titleCase,
  type SortDirection,
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { FilterSheet, type FilterSheetSection, type FilterSheetValues } from "../components/filter-sheet";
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
import { compact } from "../lib/search-params";
import { useSearchBox } from "../lib/use-search-box";

export interface CustomersPageProps {
  params: CustomersSearch;
  onSearchChange: (next: CustomersSearch) => void;
  onOpenCustomer: (code: number) => void;
}

const COLUMNS = 7;

/** Same name once case, accents and repeated spaces are ignored (trade name equal to the legal name shows on one line). */
export function sameName(a: string, b: string): boolean {
  const flat = (text: string) => normalizeSearch(text).replace(/\s+/g, " ");
  return flat(a) === flat(b);
}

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
  const [importingItems, setImportingItems] = useState(false);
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
  const hasFilters =
    params.search !== undefined || params.sellerCode !== undefined || params.hasPriceTable !== undefined || params.initial !== undefined;
  const filtersBeyondSearch = params.sellerCode !== undefined || params.hasPriceTable !== undefined || params.initial !== undefined;
  // Customers saved and still being delivered to Sankhya head the unfiltered first page.
  const pendingAll = usePendingRegistrations(canCreate);
  const pending = !hasFilters && (params.page ?? 1) === 1 ? pendingAll : [];

  const sheetSections: FilterSheetSection[] = [
    {
      key: "sort",
      label: "Ordenação",
      mode: "single",
      options: [
        { value: "name", label: "A-Z" },
        { value: "-name", label: "Z-A" },
      ],
    },
    ...(withSellers ? [{ key: "seller", label: "Vendedor", mode: "single" as const, options: sellerOptions.map((seller) => ({ value: String(seller.code), label: seller.name })) }] : []),
    ...(letters.length > 0 ? [{ key: "letter", label: "Letra", mode: "single" as const, options: letters.map((entry) => ({ value: entry.letter, label: entry.letter })) }] : []),
    { key: "noTable", label: "Sem tabela de preço", mode: "toggle", options: [{ value: "false", label: "Sem tabela de preço" }] },
  ];
  const sheetValue: FilterSheetValues = {
    sort: params.sort === undefined || params.sort === "name" ? ["name"] : params.sort === "-name" ? ["-name"] : [],
    seller: params.sellerCode === undefined ? [] : [String(params.sellerCode)],
    letter: params.initial === undefined ? [] : [params.initial],
    noTable: params.hasPriceTable === "false" ? ["false"] : [],
  };
  // The default order (A-Z) is not a filter: only what narrows or reverses the list is counted.
  const sheetCount = (params.sellerCode === undefined ? 0 : 1) + (params.initial === undefined ? 0 : 1) + (params.hasPriceTable === undefined ? 0 : 1) + (params.sort === "-name" ? 1 : 0);
  const applySheet = (next: FilterSheetValues) => {
    const order = next.sort?.[0];
    const seller = next.seller?.[0];
    change({
      sort: order === undefined ? (params.sort === "code" || params.sort === "-code" ? params.sort : undefined) : order === "name" ? undefined : (order as ApiSchema<"CustomerSort">),
      sellerCode: seller === undefined ? undefined : Number(seller),
      initial: next.letter?.[0],
      hasPriceTable: next.noTable?.length ? "false" : undefined,
    });
  };

  return (
    <>
      <PageHeader
        title="Clientes"
        actions={
          showsCustomerBlock("export") || (canCreate && showsCustomerBlock("import")) ? (
            <div className="flex flex-wrap items-center gap-2">
              {showsCustomerBlock("export") ? <ExportButton resource="customers" query={{ search: params.search, sellerCode: params.sellerCode }} /> : null}
              {canCreate && showsCustomerBlock("import") ? (
                <Button variant="secondary" size="lg" onClick={() => setImporting(true)}>
                  Importar planilha
                </Button>
              ) : null}
            </div>
          ) : undefined
        }
      />
      {canCreate ? <CustomerCreateDialog open={creating} onOpenChange={setCreating} /> : null}
      {canCreate && showsCustomerBlock("import") ? <ImportDialog open={importing} onOpenChange={setImporting} type="customers" /> : null}
      <ImportDialog open={importingItems} onOpenChange={setImportingItems} type="order_items" />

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

      <Card aria-busy={query.isFetching}>
      <div role="search" aria-label="Filtros da carteira" className="flex flex-wrap items-center gap-2 p-3">
        <SearchInput
          size="md"
          value={searchText}
          onValueChange={setSearchText}
          placeholder="Buscar por nome, código ou documento"
          aria-label="Buscar cliente"
          wrapperClassName="min-w-[15rem] flex-1"
          trailing={<FilterSheet title="Filtros" variant="icon" sections={sheetSections} value={sheetValue} count={sheetCount} onApply={applySheet} />}
        />
        {canCreate ? (
          <Button variant="primary" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setCreating(true)}>
            Novo cliente
          </Button>
        ) : null}
      </div>

        <div className="flex items-center justify-between gap-2 border-y border-line px-3 py-1.5">
          {query.data ? (
            <h2 className="m-0 text-sm font-semibold">{`${query.data.total.toLocaleString("pt-BR")} ${query.data.total === 1 ? "cliente" : "clientes"}`}</h2>
          ) : (
            <Skeleton className="h-4 w-24" />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="Mais opções da lista" className="size-8 px-0">
                <MoreHorizontal size={18} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setImportingItems(true)}>Importar itens</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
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
                  action={
                    hasFilters ? (
                      <Button size="sm" variant="secondary" onClick={() => onSearchChange(compact({ sort: params.sort, pageSize: params.pageSize }))}>
                        Limpar filtros
                      </Button>
                    ) : undefined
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
                        {customer.tradeName && sameName(customer.tradeName, customer.name) === false ? <span className="block text-xs text-fg-muted">{titleCase(customer.tradeName)}</span> : null}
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
