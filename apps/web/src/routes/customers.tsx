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
  Skeleton,
  StatusBadge,
  StatusDot,
  SortMenuHead,
  DatePicker,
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
import { CalendarCheck, CalendarDays, CalendarRange, Clock, MoreHorizontal, Plus, UserX } from "lucide-react";
import { useState } from "react";
import { FilterSheet, type FilterSheetSection, type FilterSheetValues } from "../components/filter-sheet";
import { CustomerShareControl } from "../components/customer-share";
import { CustomerCreateDialog } from "../components/customer-create-dialog";
import { SellerChangeDialog } from "../components/seller-change-dialog";
import { MAX_SELLER_CHANGE_CUSTOMERS, selectionForCall } from "../lib/seller-change";
import { ExportButton } from "../components/export-button";
import { ImportDialog } from "../components/import-dialog";
import { PendingCustomerRows, usePendingRegistrations } from "../components/customer-pending-rows";
import { useCustomerWriteFlags } from "../lib/use-customer-write";
import { MetricValueText, METRIC_VISUALS } from "../components/metric-value";
import { showsCustomerBlock } from "../lib/phase1";
import { QueryError } from "../components/query-error";
import { configurationQueryOptions, customerFilterOptionsQueryOptions, customerLettersQueryOptions, customerSegmentsQueryOptions,
  customersQueryOptions, dashboardQueryOptions, sellersQueryOptions, type CustomersParams } from "../lib/api-queries";
import { useApi, useAppServices } from "../lib/app-context";
import { sessionQueryOptions } from "../lib/auth-client";
import { SearchFilterRow, SearchPill } from "../components/search-pill";
import { CUSTOMER_SITUATIONS, purchaseOf, sellerListOf, sellerQueryOf, type CustomersSearch } from "../lib/route-search";
import { asInt, asOneOfList, compact } from "../lib/search-params";
import { useSearchBox } from "../lib/use-search-box";

export interface CustomersPageProps {
  params: CustomersSearch;
  onSearchChange: (next: CustomersSearch) => void;
  onOpenCustomer: (code: number) => void;
}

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

/** Sort chosen in a column menu; clearing it goes back to the default (A-Z by name). */
function sortValue(field: "name" | "code", dir: "asc" | "desc" | null): ApiSchema<"CustomerSort"> | undefined {
  return dir === null ? undefined : dir === "asc" ? field : (`-${field}` as ApiSchema<"CustomerSort">);
}

export function CustomersPage({ params, onSearchChange, onOpenCustomer }: CustomersPageProps) {
  const api = useApi();
  const { canCreate, canEdit } = useCustomerWriteFlags();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [assigning, setAssigning] = useState(false);
  const toggleCode = (code: number) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(code)) next.add(code);
      return next;
    });
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingItems, setImportingItems] = useState(false);
  const { sellerCode: _sc, sellerCodes: _scs, situations, groupCodes, ...restParams } = params;
  const pickedSituations = situations ?? [];
  const pickedGroups = groupCodes ?? [];
  const listFilters = {
    ...(pickedSituations.length > 0 ? { situations: pickedSituations.join(",") } : {}),
    ...(pickedGroups.length > 0 ? { groupCodes: pickedGroups.join(",") } : {}),
    ...(params.purchase === undefined ? {} : { purchase: params.purchase }),
    ...(params.purchaseFrom === undefined ? {} : { purchaseFrom: params.purchaseFrom }),
    ...(params.purchaseTo === undefined ? {} : { purchaseTo: params.purchaseTo }),
    ...(params.codeFrom === undefined ? {} : { codeFrom: params.codeFrom }),
    ...(params.codeTo === undefined ? {} : { codeTo: params.codeTo }),
    ...(params.nameContains === undefined ? {} : { nameContains: params.nameContains }),
  };
  const apiParams: CustomersParams = { ...restParams, ...listFilters, ...sellerQueryOf(params), page: params.page ?? 1, pageSize: params.pageSize ?? 25, sort: params.sort ?? "name" };
  const financialConfig = useQuery(configurationQueryOptions(api)).data?.configuration.financial;
  const showsOverdue = financialConfig?.showFinancialArea === true && financialConfig.overdueTitles === true;
  const groupOptions = useQuery(customerFilterOptionsQueryOptions(api)).data?.groups ?? [];
  const query = useQuery(customersQueryOptions(api, apiParams));
  const lettersQuery = useQuery(
    customerLettersQueryOptions(api, {
      ...(params.search === undefined ? {} : { search: params.search }),
      ...sellerQueryOf(params),
      ...(params.hasPriceTable === undefined ? {} : { hasPriceTable: params.hasPriceTable }),
      ...listFilters,
    }),
  );
  const letters = lettersQuery.data?.letters ?? [];
  const segmentsQuery = useQuery(
    customerSegmentsQueryOptions(api, {
      ...(params.search === undefined ? {} : { search: params.search }),
      ...sellerQueryOf(params),
      ...(params.hasPriceTable === undefined ? {} : { hasPriceTable: params.hasPriceTable }),
      ...(params.personType === undefined ? {} : { personType: params.personType }),
      ...(params.state === undefined ? {} : { state: params.state }),
      ...(params.city === undefined ? {} : { city: params.city }),
      ...(params.financial === undefined ? {} : { financial: params.financial }),
      ...listFilters,
    }),
  );
  const segmentCounts = segmentsQuery.data;
  const segmentCards = [
    { key: "month" as const, label: "Positivados no mês", count: segmentCounts?.month, Icon: CalendarDays },
    { key: "week" as const, label: "Positivados na semana", count: segmentCounts?.week, Icon: CalendarRange },
    { key: "today" as const, label: "Positivados hoje", count: segmentCounts?.today, Icon: CalendarCheck },
    { key: "no_orders_30d" as const, label: "30 dias sem pedidos", count: segmentCounts?.noOrders30d, Icon: Clock },
    { key: "never" as const, label: "Nunca comprou", count: segmentCounts?.never, Icon: UserX },
  ];
  const sellers = useQuery(sellersQueryOptions(api));
  // Phase 1 registry: the portfolio indicator tiles are a dashboard extra and are neither fetched nor shown.
  const dashboard = useQuery({ ...dashboardQueryOptions(api), enabled: showsCustomerBlock("portfolioIndicators") });
  const portfolio = dashboard.data?.groups.find((group) => group.key === "portfolio");

  const change = (patch: Partial<CustomersSearch>) => onSearchChange(compact({ ...params, page: undefined, ...patch }));
  const [searchText, setSearchText] = useSearchBox(params.search, (search) => change({ search }));

  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient));
  const showSeller = session.data?.role === "manager" || session.data?.role === "admin";
  const canAssign = canEdit && showSeller;
  const pageCodes = (query.data?.items ?? []).map((customer) => customer.code);
  const allPageSelected = pageCodes.length > 0 && pageCodes.every((code) => selected.has(code));
  const columns = (showSeller ? 7 : 6) + (canAssign ? 1 : 0);
  const sellerOptions = sellers.data?.items ?? [];
  const withSellers = showSeller && sellerOptions.length > 1;
  const sellerSelected = sellerListOf(params).length > 0;
  const newFilterCount = (pickedSituations.length > 0 ? 1 : 0) + (params.purchase === undefined ? 0 : 1) + (pickedGroups.length > 0 ? 1 : 0);
  const headerFilters = params.codeFrom !== undefined || params.codeTo !== undefined || params.nameContains !== undefined;
  const extraFilters = newFilterCount > 0 || headerFilters || params.segment !== undefined || params.personType !== undefined || params.state !== undefined || params.city !== undefined || params.financial !== undefined;
  const hasFilters =
    params.search !== undefined || sellerSelected || params.hasPriceTable !== undefined || params.initial !== undefined || extraFilters;
  const filtersBeyondSearch = sellerSelected || params.hasPriceTable !== undefined || params.initial !== undefined || extraFilters;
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
    ...(withSellers ? [{ key: "seller", label: "Vendedor", mode: "multiple" as const, options: [{ value: "0", label: "Sem vendedor" }, ...sellerOptions.map((seller) => ({ value: String(seller.code), label: seller.name }))] }] : []),
    ...(letters.length > 0 ? [{ key: "letter", label: "Letra", mode: "single" as const, options: letters.map((entry) => ({ value: entry.letter, label: entry.letter })) }] : []),
    { key: "noTable", label: "Sem tabela de preço", mode: "toggle", options: [{ value: "false", label: "Sem tabela de preço" }] },
    { key: "financial", label: "Financeiro", mode: "single", options: [{ value: "overdue", label: "Com títulos vencidos" }] },
    {
      key: "situations",
      label: "Situação",
      mode: "multiple",
      options: [...(showsOverdue ? [{ value: "overdue", label: "Com título vencido" }, { value: "current", label: "Em dia" }] : []), { value: "no_seller", label: "Sem vendedor" }],
    },
    {
      key: "purchase",
      label: "Vendas",
      mode: "single",
      options: [
        { value: "bought", label: "Com compra no período" },
        { value: "not_bought", label: "Sem compra no período" },
        { value: "idle_6m", label: "Sem compra há mais de 6 meses" },
      ],
    },
    {
      key: "purchaseFrom",
      label: "Período de compra: de",
      mode: "custom",
      options: [],
      hidden: (draft) => draft.purchase?.[0] !== "bought" && draft.purchase?.[0] !== "not_bought",
      render: ({ draft, set }) => <DatePicker label="Data inicial" value={draft.purchaseFrom?.[0]} clearable onChange={(value) => set("purchaseFrom", value === undefined ? [] : [value])} />,
    },
    {
      key: "purchaseTo",
      label: "Período de compra: até",
      mode: "custom",
      options: [],
      hidden: (draft) => draft.purchase?.[0] !== "bought" && draft.purchase?.[0] !== "not_bought",
      render: ({ draft, set }) => <DatePicker label="Data final" value={draft.purchaseTo?.[0]} min={draft.purchaseFrom?.[0]} clearable onChange={(value) => set("purchaseTo", value === undefined ? [] : [value])} />,
    },
    ...(groupOptions.length > 0 ? [{ key: "groups", label: "Grupo", mode: "multiple" as const, options: groupOptions.map((group) => ({ value: String(group.code), label: group.name })) }] : []),
    {
      key: "personType",
      label: "Tipo de cliente",
      mode: "single",
      options: [
        { value: "J", label: "Pessoa jurídica" },
        { value: "F", label: "Pessoa física" },
      ],
    },
    {
      key: "state",
      label: "Região",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <input
          aria-label="Região (UF)"
          maxLength={2}
          placeholder="UF"
          className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm uppercase"
          value={draft.state?.[0] ?? ""}
          onChange={(event) => set("state", /^[A-Za-z]{2}$/.test(event.target.value) ? [event.target.value.toUpperCase()] : [])}
        />
      ),
    },
    {
      key: "city",
      label: "Cidade",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <input
          aria-label="Cidade"
          maxLength={80}
          className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm"
          defaultValue={draft.city?.[0] ?? ""}
          onChange={(event) => set("city", event.target.value.trim() === "" ? [] : [event.target.value.trim()])}
        />
      ),
    },
  ];
  const sheetValue: FilterSheetValues = {
    sort: params.sort === undefined || params.sort === "name" ? ["name"] : params.sort === "-name" ? ["-name"] : [],
    seller: sellerListOf(params).map(String),
    letter: params.initial === undefined ? [] : [params.initial],
    noTable: params.hasPriceTable === "false" ? ["false"] : [],
    financial: params.financial === undefined ? [] : [params.financial],
    situations: pickedSituations,
    purchase: params.purchase === undefined ? [] : [params.purchase],
    purchaseFrom: params.purchaseFrom === undefined ? [] : [params.purchaseFrom],
    purchaseTo: params.purchaseTo === undefined ? [] : [params.purchaseTo],
    groups: pickedGroups.map(String),
    personType: params.personType === undefined ? [] : [params.personType],
    state: params.state === undefined ? [] : [params.state],
    city: params.city === undefined ? [] : [params.city],
  };
  // The default order (A-Z) is not a filter: only what narrows or reverses the list is counted.
  const sheetCount = newFilterCount + (sellerSelected ? 1 : 0) + (params.initial === undefined ? 0 : 1) + (params.hasPriceTable === undefined ? 0 : 1) + (params.sort === "-name" ? 1 : 0) + [params.financial, params.personType, params.state, params.city].filter((value) => value !== undefined).length;
  const applySheet = (next: FilterSheetValues) => {
    const order = next.sort?.[0];
    const seller = (next.seller ?? []).map(Number);
    change({
      sort: order === undefined ? (params.sort === "code" || params.sort === "-code" ? params.sort : undefined) : order === "name" ? undefined : (order as ApiSchema<"CustomerSort">),
      sellerCode: seller.length === 1 ? seller[0] : undefined,
      sellerCodes: seller.length > 1 ? seller : undefined,
      initial: next.letter?.[0],
      hasPriceTable: next.noTable?.length ? "false" : undefined,
      financial: next.financial?.[0] === "overdue" ? "overdue" : undefined,
      situations: (next.situations ?? []).length > 0 ? asOneOfList(next.situations, CUSTOMER_SITUATIONS) : undefined,
      purchase: undefined,
      purchaseFrom: undefined,
      purchaseTo: undefined,
      ...purchaseOf({ purchase: next.purchase?.[0], purchaseFrom: next.purchaseFrom?.[0], purchaseTo: next.purchaseTo?.[0] }),
      groupCodes: (next.groups ?? []).length > 0 ? (next.groups ?? []).map(Number) : undefined,
      personType: next.personType?.[0] === "F" ? "F" : next.personType?.[0] === "J" ? "J" : undefined,
      state: next.state?.[0],
      city: next.city?.[0],
    });
  };

  return (
    <>
      <PageHeader
        title="Clientes"
        actions={
          showsCustomerBlock("export") || (canCreate && showsCustomerBlock("import")) ? (
            <div className="flex flex-wrap items-center gap-2">
              {showsCustomerBlock("export") ? <ExportButton resource="customers" query={{ search: params.search, ...sellerQueryOf(params) }} /> : null}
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
      {canAssign ? (
        <SellerChangeDialog
          customerCodes={selectionForCall(selected)}
          open={assigning}
          onOpenChange={setAssigning}
          onSettled={() => setSelected(new Set())}
        />
      ) : null}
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

      <section aria-label="Segmentos de compra" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {segmentCards.map(({ key, label, count, Icon }) => {
          const active = params.segment === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => change({ segment: active ? undefined : key })}
              className={`flex items-center gap-3 rounded-lg border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${active ? "border-accent bg-accent/10" : "border-line bg-surface hover:bg-surface-muted"}`}
            >
              <Icon size={18} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-muted" />
              <span className="min-w-0">
                <span className="block truncate text-xs text-fg-muted">{label}</span>
                <span className="block text-lg font-semibold tabular-nums">{count === undefined ? "—" : count.toLocaleString("pt-BR")}</span>
              </span>
            </button>
          );
        })}
      </section>

      <SearchFilterRow label="Filtros da carteira">
        <SearchPill value={searchText} onValueChange={setSearchText} aria-label="Buscar cliente" />
        <FilterSheet sections={sheetSections} value={sheetValue} count={sheetCount} onApply={applySheet} buttonClassName="rounded-full px-4" />
      </SearchFilterRow>

      <Card aria-busy={query.isFetching}>
        <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
          {query.data ? (
            <h2 className="m-0 text-sm font-semibold">{`${query.data.total.toLocaleString("pt-BR")} ${query.data.total === 1 ? "cliente" : "clientes"}`}</h2>
          ) : (
            <Skeleton className="h-4 w-24" />
          )}
          <div className="flex items-center gap-1">
          {canAssign && selected.size > 0 ? (
            <>
              <Button variant="secondary" size="sm" className="min-h-9 rounded-full px-3.5" onClick={() => setAssigning(true)}>
                {`Atribuir vendedor (${Math.min(selected.size, MAX_SELLER_CHANGE_CUSTOMERS)})`}
              </Button>
              <Button variant="ghost" size="sm" className="min-h-9 rounded-full px-3" onClick={() => setSelected(new Set())}>
                Limpar
              </Button>
            </>
          ) : null}
          {canCreate ? (
            <Button variant="primary" size="sm" className="min-h-9 rounded-full px-3.5" leftIcon={<Plus size={16} aria-hidden="true" />} onClick={() => setCreating(true)}>
              Novo cliente
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="Mais opções da lista" className="size-9 px-0">
                <MoreHorizontal size={18} aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => setImportingItems(true)}>Importar itens</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          </div>
        </div>
        <Table label="Clientes" cards>
          <TableCaption>Clientes</TableCaption>
          <TableHeader>
            <TableRow>
              {canAssign ? (
                <TableHead className="w-10">
                  <input
                    type="checkbox"
                    aria-label="Selecionar clientes da página"
                    checked={allPageSelected}
                    onChange={() => setSelected(allPageSelected ? new Set() : new Set(pageCodes))}
                  />
                </TableHead>
              ) : null}
              <SortMenuHead type="number" direction={sortDirection(params.sort, "code")} onSort={(dir) => change({ sort: sortValue("code", dir) })} filter={{ kind: "range", min: params.codeFrom?.toString(), max: params.codeTo?.toString(), onChange: (min, max) => change({ codeFrom: asInt(min, 0), codeTo: asInt(max, 0) }) }}>
                Código
              </SortMenuHead>
              <SortMenuHead type="text" direction={sortDirection(params.sort ?? "name", "name")} onSort={(dir) => change({ sort: sortValue("name", dir) })} filter={{ kind: "text", value: params.nameContains, onChange: (nameContains) => change({ nameContains }) }}>
                Cliente
              </SortMenuHead>
              <TableHead>Documento</TableHead>
              <TableHead>Situação</TableHead>
              {showSeller ? <TableHead>Vendedor</TableHead> : null}
              <TableHead>Tabela de preço</TableHead>
              <TableHead>
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <PendingCustomerRows items={pending} showSeller={showSeller} />
            {query.isPending ? (
              <TableLoadingRows columns={columns} />
            ) : query.isError ? (
              <TableMessageRow colSpan={columns}>
                <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
              </TableMessageRow>
            ) : query.data.items.length === 0 && pending.length === 0 ? (
              <TableMessageRow colSpan={columns}>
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
                <TableRow key={customer.code} interactive className="group max-sm:relative" onActivate={() => onOpenCustomer(customer.code)}>
                  {canAssign ? (
                    <TableCell card="hide" onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Selecionar cliente ${customer.code}`}
                        checked={selected.has(customer.code)}
                        onChange={() => toggleCode(customer.code)}
                        onKeyDown={(event) => event.stopPropagation()}
                      />
                    </TableCell>
                  ) : null}
                  <TableCell card="hide" className="tabular-nums text-fg-muted">{customer.code}</TableCell>
                  <TableCell wrap card="title" className="min-w-[12rem] max-sm:order-first max-sm:!pr-24">
                    <span className="flex items-center gap-2">
                      <Avatar name={titleCase(customer.name)} seed={String(customer.code)} size="sm" className="max-sm:hidden" />
                      <span className="min-w-0">
                        <span className="block font-semibold">{titleCase(customer.name)}</span>
                        <span className="mt-0.5 block text-sm font-normal tabular-nums text-fg-muted sm:hidden">
                          {`${customer.code} · ${formatDocument(customer.document)}`}
                        </span>
                        {customer.tradeName && sameName(customer.tradeName, customer.name) === false ? <span className="block text-xs font-normal text-fg-muted">{titleCase(customer.tradeName)}</span> : null}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell card="hide">{formatDocument(customer.document)}</TableCell>
                  <TableCell>
                    <CustomerStatus active={customer.active} blocked={customer.blocked} overdue={customer.overdue === true} />
                  </TableCell>
                  {showSeller ? (
                    <TableCell label="Vendedor">
                      {customer.sellerCode === null ? (
                        <StatusBadge tone="warning">Sem vendedor</StatusBadge>
                      ) : (
                        (customer.sellerName ?? <span className="text-fg-faint">—</span>)
                      )}
                    </TableCell>
                  ) : null}
                  <TableCell card="hide">
                    {customer.priceTableCode === null ? (
                      <span className="text-fg-faint">Sem tabela</span>
                    ) : (
                      `Tabela ${customer.priceTableCode}`
                    )}
                  </TableCell>
                  <TableCell card="action" className="max-sm:absolute max-sm:right-1 max-sm:top-1 max-sm:!p-0">
                    <div className="flex items-center justify-end gap-1.5">
                    <CustomerShareControl customerCode={customer.code} customerName={titleCase(customer.name)} variant="icon" />
                    {/* Straight to a new order for this customer; the click must not also open the customer. */}
                    {/* On hover-capable screens the action shows on row hover/focus; touch screens keep it visible. */}
                    <Button
                      asChild
                      size="sm"
                      variant="secondary"
                      className="transition-opacity duration-[var(--sf-dur-fast)] max-sm:size-11 max-sm:rounded-full max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:text-[var(--sf-navy)] [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Link
                        to="/pedidos/novo"
                        search={{ customer: customer.code }}
                        aria-label={`Novo pedido para ${titleCase(customer.name)}`}
                        onClick={(event) => event.stopPropagation()}
                      >
                        <Plus size={12} aria-hidden="true" className="max-sm:size-5" />
                        <span className="max-sm:sr-only">Novo pedido</span>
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
