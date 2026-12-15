import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Button,
  Card,
  DateText,
  EmptyState,
  DatePicker,
  Money,
  PageHeader,
  Pagination,
  SearchInput,
  SortMenuHead,
  StatusDot,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableLoadingRows,
  TableMessageRow,
  TableRow,
  type SortDirection,
  titleCase,
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { CustomerPicker } from "../components/customer-picker";
import { ExportButton } from "../components/export-button";
import { ImportDialog } from "../components/import-dialog";
import { DeleteOrderDialog } from "../components/delete-order-dialog";
import { SearchFilterRow, SearchPill } from "../components/search-pill";
import { FilterSheet, type FilterSheetSection, type FilterSheetValues } from "../components/filter-sheet";
import { OrderProductFilter, PRODUCT_MATCH_OPTIONS } from "../components/order-product-filter";
import { ErpStageChip, stageText } from "../components/order-stage";
import { OrderStatusBadge } from "../components/order-status-badges";
import { detectPreset, PERIOD_PRESET_OPTIONS, presetRange, todayInSaoPaulo, type PeriodPreset } from "../lib/period-presets";
import { PrintOrderButton } from "../components/print-order-button";
import { QueryError } from "../components/query-error";
import { useRefreshOrdersInView } from "../lib/realtime";
import { customerQueryOptions, orderEntryConfigurationQueryOptions, orderFilterOptionsQueryOptions, ordersQueryOptions, sellersQueryOptions, type OrdersParams } from "../lib/api-queries";
import { useApi, useAppServices } from "../lib/app-context";
import { deliveryErrorText, formatCount, orderReviewLabel, orderReviewReasons, orderStatusLabels } from "../lib/labels";
import { useOrderReference } from "../lib/use-order-reference";
import { MAX_ORDER_PRODUCTS, ORDER_DATE_FIELDS, ordersNeedDefaultPeriod, ORDER_STAGE_FILTERS, ORDER_STATUSES, SENT_ORDER_STAGES, UNSENT_ORDER_STATUSES, sellerListOf, sellerQueryOf, type OrdersSearch } from "../lib/route-search";
import { sessionQueryOptions } from "../lib/auth-client";
import { asAmount, asDate, asInt, asOneOf, compact } from "../lib/search-params";
import { useSearchBox } from "../lib/use-search-box";
import { isOrderDeletable } from "@salesforce/domain";


type SortField = "updatedAt" | "nunota" | "customer" | "createdAt" | "stage";

function sortDirection(sort: OrdersSearch["sort"], field: SortField): SortDirection | null {
  if (sort === field) return "asc";
  if (sort === `-${field}`) return "desc";
  return null;
}

/** Sort chosen in a column menu; clearing it goes back to the default (última atualização, mais recente). */
function sortValue(field: SortField, dir: "asc" | "desc" | null): ApiSchema<"OrderSort"> | undefined {
  return dir === null ? undefined : dir === "asc" ? field : (`-${field}` as ApiSchema<"OrderSort">);
}

export interface OrdersPageProps {
  params: OrdersSearch;
  onSearchChange: (next: OrdersSearch) => void;
  onOpenOrder: (id: string) => void;
}

const COLUMNS = 12;
const GROUP_OPTIONS = [
  { value: "all", label: "Todos" },
  { value: "unsent", label: "Não enviados" },
  { value: "sent", label: "Enviados" },
] as const;

/** The URL only carries the customer code; the name is read for display (the code alone until it loads). */
function useCustomerName(code: number | undefined): string | undefined {
  const api = useApi();
  const customer = useQuery({ ...customerQueryOptions(api, code ?? 0), enabled: code !== undefined, staleTime: 30_000, retry: false });
  return customer.data?.name;
}

/** Customer filter: the same selector modal as the new sale. */
function CustomerFilter({ code, onChange }: { code: number | undefined; onChange: (code: number | undefined) => void }) {
  const name = useCustomerName(code);
  return (
    <CustomerPicker
      aria-label="Filtrar por cliente"
      selected={code === undefined ? null : { code, name: name ?? "" }}
      onSelect={(picked) => onChange(picked?.code)}
    />
  );
}

const dateFieldLabels = { createdAt: "Criação", updatedAt: "Última atualização" } as const;

/** A glance at what the order holds: the first product names and how many more, on one muted line. */
function ItemPreview({ names, total }: { names: readonly string[]; total: number }) {
  if (names.length === 0) return null;
  const more = total - names.length;
  const text = `${names.map(titleCase).join(" · ")}${more > 0 ? ` · +${more}` : ""}`;
  return (
    <span className="mt-0.5 block max-w-[28rem] truncate text-xs font-normal text-fg-muted" title={text}>
      {text}
    </span>
  );
}

export function OrdersPage({ params: urlParams, onSearchChange, onOpenOrder }: OrdersPageProps) {
  const api = useApi();
  const referenceOf = useOrderReference();
  const today = todayInSaoPaulo();
  // Vendas opens on today unless the address already decides the period or comes from a filtering link; the URL is
  // rewritten (replace) below, and this render already reads today so no unfiltered list is fetched first.
  const defaultPeriod = ordersNeedDefaultPeriod(urlParams);
  const params: OrdersSearch = defaultPeriod ? { ...urlParams, ...presetRange("today", today) } : urlParams;
  useEffect(() => {
    if (defaultPeriod) onSearchChange(compact({ ...urlParams, ...presetRange("today", today) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the default starts to apply
  }, [defaultPeriod, today]);
  const { products, sellerCode: _sellerCode, sellerCodes: _sellerCodes, statuses, stages, period: _period, topCodes, companyCodes, ...rest } = params;
  const pickedStatuses = statuses ?? [];
  const pickedStages = stages ?? [];
  const pickedTops = topCodes ?? [];
  const pickedCompanies = companyCodes ?? [];
  const apiParams: OrdersParams = {
    ...rest,
    ...(pickedTops.length > 0 ? { topCodes: pickedTops.join(",") } : {}),
    ...(pickedCompanies.length > 0 ? { companyCodes: pickedCompanies.join(",") } : {}),
    ...(pickedStatuses.length > 0 ? { statuses: pickedStatuses.join(",") } : {}),
    ...(pickedStages.length > 0 ? { stages: pickedStages.join(",") } : {}),
    ...(products ? { productCodes: products.join(",") } : {}),
    ...sellerQueryOf(params),
    page: params.page ?? 1,
    pageSize: params.pageSize ?? 25,
    sort: params.sort ?? "-updatedAt",
  };
  const query = useQuery(ordersQueryOptions(api, apiParams));
  // The seller filter and the seller under each order are for the profiles that see more than one seller (owner 2026-12-03).
  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient));
  const seesTeam = session.data?.role === "manager" || session.data?.role === "admin";
  const sellers = useQuery({ ...sellersQueryOptions(api), enabled: seesTeam });
  const filterOptions = useQuery(orderFilterOptionsQueryOptions(api)).data;
  const sellerOptions = sellers.data?.items ?? [];
  const sellerNames = new Map(sellerOptions.map((seller) => [seller.code, seller.name] as const));
  const withSellers = seesTeam && sellerOptions.length > 1;
  const pickedSellers = sellerListOf(params);
  // RT-1: the orders in view are re-read in Sankhya when the list opens and when the tab returns.
  useRefreshOrdersInView((query.data?.items ?? []).map((item) => item.id));
  const [deleting, setDeleting] = useState<{ id: string; label: string } | null>(null);
  const [importing, setImporting] = useState(false);
  // K8: what the API applies now, not a cache until F5 — always revalidated on open and on tab focus.
  const submissionEnabled = useQuery({ ...orderEntryConfigurationQueryOptions(api), staleTime: 0, refetchOnWindowFocus: true }).data?.general.erpSubmissionEnabled;

  // Editing a list that has no dates (opened from a link) keeps it on every period instead of falling back to today.
  const change = (patch: Partial<OrdersSearch>) => {
    const next = { ...urlParams, page: undefined, ...patch };
    onSearchChange(compact({ ...next, period: next.from === undefined && next.to === undefined ? ("all" as const) : undefined }));
  };
  const [searchText, setSearchText] = useSearchBox(params.search, (search) => change({ search }));
  const selectedProducts = params.products ?? [];
  const group = params.group ?? "all";
  const hasPeriod = params.from !== undefined || params.to !== undefined;
  const detected = detectPreset(params.from, params.to, today);
  const [customMode, setCustomMode] = useState(false);
  const preset: PeriodPreset = customMode ? "custom" : detected;
  const headerFilterCount = [params.orderNumberFrom ?? params.orderNumberTo, params.totalFrom ?? params.totalTo, params.customerName].filter((value) => value !== undefined).length;
  const hasOtherFilters =
    params.search !== undefined || pickedStatuses.length > 0 || pickedStages.length > 0 || params.customerCode !== undefined || pickedSellers.length > 0 || selectedProducts.length > 0 || params.productSearch !== undefined || params.kind !== undefined || params.orderNumber !== undefined || params.invoiceNumber !== undefined || headerFilterCount > 0 || pickedTops.length > 0 || pickedCompanies.length > 0 || params.loadOrderFrom !== undefined || params.loadOrderTo !== undefined;
  const hasFilters = hasOtherFilters || hasPeriod;
  // Only the default day is on: an empty list says so and offers every period, instead of talking about filters the user never set.
  const onlyToday = preset === "today" && !hasOtherFilters;
  const showAllPeriods = () => onSearchChange(compact({ group: params.group, sort: params.sort, pageSize: params.pageSize, period: "all" as const }));
  // "Limpar" goes back to the default view: today, not every period.
  const clearAll = () => onSearchChange(compact({ group: params.group, sort: params.sort, pageSize: params.pageSize, ...presetRange("today", today) }));
  const sheetSections: FilterSheetSection[] = [
    { key: "group", label: "Pedidos", mode: "single", options: GROUP_OPTIONS },
    {
      key: "situation",
      label: "Situação",
      mode: "multiple",
      options: (draft) => {
        const picked = draft.group?.[0] ?? "all";
        if (picked === "all") {
          return [
            ...UNSENT_ORDER_STATUSES.map((status) => ({ value: status, label: orderStatusLabels[status].label })),
            ...SENT_ORDER_STAGES.map((code) => ({ value: code, label: stageText(code) })),
          ];
        }
        return picked === "sent"
          ? SENT_ORDER_STAGES.map((code) => ({ value: code, label: stageText(code) }))
          : UNSENT_ORDER_STATUSES.map((status) => ({ value: status, label: orderStatusLabels[status].label }));
      },
    },
    ...(withSellers ? [{ key: "seller", label: "Vendedor", mode: "multiple" as const, options: sellerOptions.map((seller) => ({ value: String(seller.code), label: seller.name })) }] : []),
    {
      key: "customer",
      label: "Cliente",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <CustomerFilter
          code={draft.customer?.[0] === undefined ? undefined : Number(draft.customer[0])}
          onChange={(code) => set("customer", code === undefined ? [] : [String(code)])}
        />
      ),
    },
    { key: "period", label: "Período", mode: "single", options: PERIOD_PRESET_OPTIONS },
    {
      key: "dateField",
      label: "Data usada no período",
      mode: "single",
      options: (draft) => ((draft.period?.[0] ?? "all") === "all" ? [] : ORDER_DATE_FIELDS.map((field) => ({ value: field, label: dateFieldLabels[field] }))),
    },
    {
      key: "from",
      label: "De",
      mode: "custom",
      options: [],
      hidden: (draft) => draft.period?.[0] !== "custom",
      render: ({ draft, set }) => (
        <DatePicker
          label="Data inicial"
          value={draft.from?.[0]}
          today={today}
          clearable
          onChange={(from) => {
            set("from", from === undefined ? [] : [from]);
            const to = draft.to?.[0];
            if (from !== undefined && to !== undefined && to < from) set("to", [from]);
          }}
        />
      ),
    },
    {
      key: "to",
      label: "Até",
      mode: "custom",
      options: [],
      hidden: (draft) => draft.period?.[0] !== "custom",
      render: ({ draft, set }) => (
        <DatePicker
          label="Data final"
          value={draft.to?.[0]}
          min={draft.from?.[0]}
          today={today}
          clearable
          onChange={(to) => {
            set("to", to === undefined ? [] : [to]);
            const from = draft.from?.[0];
            if (to !== undefined && from !== undefined && from > to) set("from", [to]);
          }}
        />
      ),
    },
    {
      key: "products",
      label: "Produtos",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <OrderProductFilter
          codes={(draft.products ?? []).map(Number)}
          match={draft.match?.[0] === "all" ? "all" : "any"}
          max={MAX_ORDER_PRODUCTS}
          onChange={(codes, match) => {
            set("products", codes.map(String));
            set("match", codes.length > 1 && match === "all" ? ["all"] : []);
          }}
        />
      ),
    },
    {
      key: "kind",
      label: "Tipo",
      mode: "single",
      options: [
        { value: "quote", label: "Orçamento" },
        { value: "order", label: "Pedido de venda" },
      ],
    },
    ...((filterOptions?.operations.length ?? 0) > 0
      ? [{ key: "tops", label: "Tipo de operação", mode: "multiple" as const, options: (filterOptions?.operations ?? []).map((operation) => ({ value: String(operation.code), label: operation.name })) }]
      : []),
    ...((filterOptions?.companies.length ?? 0) > 1
      ? [{ key: "companies", label: "Empresa", mode: "multiple" as const, options: (filterOptions?.companies ?? []).map((company) => ({ value: String(company.code), label: company.name })) }]
      : []),
    {
      key: "loadOrder",
      label: "Ordem de carga",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <div className="flex gap-2">
          <SearchInput size="md" value={draft.loadOrderFrom?.[0] ?? ""} onValueChange={(text) => set("loadOrderFrom", /^\d+$/.test(text.trim()) ? [text.trim()] : [])} placeholder="De" aria-label="Ordem de carga, de" />
          <SearchInput size="md" value={draft.loadOrderTo?.[0] ?? ""} onValueChange={(text) => set("loadOrderTo", /^\d+$/.test(text.trim()) ? [text.trim()] : [])} placeholder="Até" aria-label="Ordem de carga, até" />
        </div>
      ),
    },
    {
      key: "orderNumber",
      label: "Nº do pedido",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <SearchInput size="md" value={draft.orderNumber?.[0] ?? ""} onValueChange={(text) => set("orderNumber", /^\d+$/.test(text.trim()) ? [text.trim()] : [])} placeholder="Ex.: 12345" aria-label="Nº do pedido" />
      ),
    },
    {
      key: "invoiceNumber",
      label: "Nº da nota",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <SearchInput size="md" value={draft.invoiceNumber?.[0] ?? ""} onValueChange={(text) => set("invoiceNumber", /^\d+$/.test(text.trim()) ? [text.trim()] : [])} placeholder="Ex.: 6789" aria-label="Nº da nota" />
      ),
    },
    { key: "match", label: "Correspondência dos produtos", mode: "single", options: (draft) => ((draft.products?.length ?? 0) > 1 ? PRODUCT_MATCH_OPTIONS : []) },
    {
      key: "productSearch",
      label: "Descrição do produto",
      mode: "custom",
      options: [],
      render: ({ draft, set }) => (
        <SearchInput
          size="md"
          value={draft.productSearch?.[0] ?? ""}
          onValueChange={(text) => set("productSearch", text === "" ? [] : [text])}
          placeholder="Ex.: cabo flexível"
          aria-label="Buscar pedidos por descrição do produto"
        />
      ),
    },
  ];
  const sheetValue: FilterSheetValues = {
    customer: params.customerCode === undefined ? [] : [String(params.customerCode)],
    dateField: [params.dateField ?? "createdAt"],
    from: params.from === undefined ? [] : [params.from],
    to: params.to === undefined ? [] : [params.to],
    products: selectedProducts.map(String),
    productSearch: params.productSearch === undefined ? [] : [params.productSearch],
    group: [group],
    situation: group === "sent" ? pickedStages : group === "unsent" ? pickedStatuses : [...pickedStatuses, ...pickedStages],
    seller: pickedSellers.map(String),
    period: [preset],
    match: [params.productMatch ?? "any"],
    kind: params.kind === undefined ? [] : [params.kind],
    orderNumber: params.orderNumber === undefined ? [] : [String(params.orderNumber)],
    invoiceNumber: params.invoiceNumber === undefined ? [] : [String(params.invoiceNumber)],
    tops: pickedTops.map(String),
    companies: pickedCompanies.map(String),
    loadOrderFrom: params.loadOrderFrom === undefined ? [] : [String(params.loadOrderFrom)],
    loadOrderTo: params.loadOrderTo === undefined ? [] : [String(params.loadOrderTo)],
  };
  // The default view (Todos, todo o período, qualquer produto) is not a filter.
  const sheetCount =
    (group === "all" ? 0 : 1) +
    (pickedStatuses.length > 0 || pickedStages.length > 0 ? 1 : 0) +
    (preset === "all" ? 0 : 1) +
    (pickedSellers.length > 0 ? 1 : 0) +
    (params.customerCode !== undefined ? 1 : 0) +
    (selectedProducts.length > 0 || params.productSearch !== undefined ? 1 : 0) +
    (params.kind === undefined ? 0 : 1) +
    (params.orderNumber === undefined ? 0 : 1) +
    (params.invoiceNumber === undefined ? 0 : 1) +
    (pickedTops.length > 0 ? 1 : 0) +
    (pickedCompanies.length > 0 ? 1 : 0) +
    (params.loadOrderFrom !== undefined || params.loadOrderTo !== undefined ? 1 : 0);
  const applySheet = (next: FilterSheetValues) => {
    const nextGroup: "sent" | "unsent" | "all" = next.group?.[0] === "sent" ? "sent" : next.group?.[0] === "unsent" ? "unsent" : "all";
    const situation = next.situation ?? [];
    const nextStatuses = nextGroup !== "sent" ? situation.filter((value): value is (typeof ORDER_STATUSES)[number] => asOneOf(value, ORDER_STATUSES) !== undefined) : [];
    const nextStages = nextGroup !== "unsent" ? situation.filter((value): value is (typeof ORDER_STAGE_FILTERS)[number] => asOneOf(value, ORDER_STAGE_FILTERS) !== undefined) : [];
    const nextSellers = withSellers ? (next.seller ?? []).map(Number) : pickedSellers;
    const nextPreset = (next.period?.[0] ?? "all") as PeriodPreset;
    setCustomMode(nextPreset === "custom");
    const picked = { from: asDate(next.from?.[0]), to: asDate(next.to?.[0]) };
    // "Escolher datas" with both dates empty would be no period at all: it starts on today instead.
    const range = nextPreset === "custom" ? (picked.from === undefined && picked.to === undefined ? presetRange("today", today) : picked) : presetRange(nextPreset, today);
    const nextProducts = (next.products ?? []).map(Number).filter((code) => Number.isInteger(code));
    const nextCustomer = next.customer?.[0] === undefined ? undefined : Number(next.customer[0]);
    const nextDateField = next.dateField?.[0] === "updatedAt" ? ("updatedAt" as const) : undefined;
    onSearchChange(
      compact({
        ...params,
        page: undefined,
        group: nextGroup === "all" ? undefined : nextGroup,
        statuses: nextStatuses.length > 0 ? nextStatuses : undefined,
        stages: nextStages.length > 0 ? nextStages : undefined,
        sellerCode: nextSellers.length === 1 ? nextSellers[0] : undefined,
        sellerCodes: nextSellers.length > 1 ? nextSellers : undefined,
        from: range.from,
        to: range.to,
        period: nextPreset === "all" ? ("all" as const) : undefined,
        dateField: nextPreset === "all" ? undefined : nextDateField,
        customerCode: nextCustomer,
        products: nextProducts.length > 0 ? nextProducts : undefined,
        productMatch: nextProducts.length > 1 && next.match?.[0] === "all" ? ("all" as const) : undefined,
        productSearch: next.productSearch?.[0],
        kind: next.kind?.[0] === "quote" ? ("quote" as const) : next.kind?.[0] === "order" ? ("order" as const) : undefined,
        orderNumber: next.orderNumber?.[0] === undefined ? undefined : Number(next.orderNumber[0]),
        invoiceNumber: next.invoiceNumber?.[0] === undefined ? undefined : Number(next.invoiceNumber[0]),
        topCodes: (next.tops ?? []).length > 0 ? (next.tops ?? []).map(Number) : undefined,
        companyCodes: (next.companies ?? []).length > 0 ? (next.companies ?? []).map(Number) : undefined,
        loadOrderFrom: next.loadOrderFrom?.[0] === undefined ? undefined : Number(next.loadOrderFrom[0]),
        loadOrderTo: next.loadOrderTo?.[0] === undefined ? undefined : Number(next.loadOrderTo[0]),
      }),
    );
  };
  const currentSort = params.sort ?? "-updatedAt";
  const shownItems = query.data?.items ?? [];

  return (
    <>
      <PageHeader
        title="Vendas"
        count={query.data ? query.data.total.toLocaleString("pt-BR") : undefined}
        description={submissionEnabled === false ? "O envio ao Sankhya ainda não está habilitado nesta instalação." : undefined}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportButton resource="orders" query={{ search: params.search, customerCode: params.customerCode }} />
            <Button variant="secondary" onClick={() => setImporting(true)}>
              Importar planilha
            </Button>
            <Button asChild variant="primary" leftIcon={<Plus size={16} strokeWidth={1.75} aria-hidden="true" />}>
              <Link to="/pedidos/novo">Novo pedido</Link>
            </Button>
          </div>
        }
      />
      <ImportDialog open={importing} onOpenChange={setImporting} type="order_items" />

      <SearchFilterRow label="Busca de pedidos">
        <SearchPill value={searchText} onValueChange={setSearchText} aria-label="Buscar venda" />
        <FilterSheet sections={sheetSections} value={sheetValue} defaults={{ period: ["today"] }} count={sheetCount} onApply={applySheet} buttonClassName="rounded-full px-4" />
      </SearchFilterRow>


      <Card aria-busy={query.isFetching}>
        <Table label="Pedidos" cards>
          <TableCaption>Pedidos</TableCaption>
          <TableHeader>
            <TableRow>
              <SortMenuHead
                type="number"
                direction={sortDirection(currentSort, "nunota")}
                onSort={(dir) => change({ sort: sortValue("nunota", dir) })}
                filter={{ kind: "range", min: params.orderNumberFrom?.toString(), max: params.orderNumberTo?.toString(), onChange: (min, max) => change({ orderNumberFrom: asInt(min, 0), orderNumberTo: asInt(max, 0) }) }}
              >
                Pedido
              </SortMenuHead>
              <SortMenuHead
                type="text"
                direction={sortDirection(currentSort, "customer")}
                onSort={(dir) => change({ sort: sortValue("customer", dir) })}
                filter={{ kind: "text", value: params.customerName, onChange: (customerName) => change({ customerName }) }}
              >
                Cliente
              </SortMenuHead>
              <SortMenuHead type="date" direction={sortDirection(currentSort, "createdAt")} onSort={(dir) => change({ sort: sortValue("createdAt", dir) })}>
                Data
              </SortMenuHead>
              <SortMenuHead
                type="category"
                direction={sortDirection(currentSort, "stage")}
                onSort={(dir) => change({ sort: sortValue("stage", dir) })}
                filter={{
                  kind: "list",
                  options: SENT_ORDER_STAGES.map((code) => ({ value: code, label: stageText(code) })),
                  selected: pickedStages,
                  onChange: (values) => change({ stages: values.length > 0 ? values.filter((value): value is (typeof ORDER_STAGE_FILTERS)[number] => asOneOf(value, ORDER_STAGE_FILTERS) !== undefined) : undefined, group: values.length > 0 ? "sent" : params.group }),
                }}
              >
                Situação
              </SortMenuHead>
              <TableHead numeric>Nota</TableHead>
              <TableHead>Vendedor</TableHead>
              <TableHead>Tipo de negociação</TableHead>
              <SortMenuHead
                filter={{
                  kind: "list",
                  options: (filterOptions?.operations ?? []).map((operation) => ({ value: String(operation.code), label: operation.name })),
                  selected: pickedTops.map(String),
                  onChange: (values) => change({ topCodes: values.length > 0 ? values.map(Number) : undefined }),
                }}
              >
                Tipo de operação
              </SortMenuHead>
              <TableHead numeric>Itens</TableHead>
              <SortMenuHead type="number" numeric filter={{ kind: "range", min: params.totalFrom, max: params.totalTo, onChange: (min, max) => change({ totalFrom: asAmount(min), totalTo: asAmount(max) }) }}>
                Total
              </SortMenuHead>
              <SortMenuHead type="date" direction={sortDirection(currentSort, "updatedAt")} onSort={(dir) => change({ sort: sortValue("updatedAt", dir) })}>
                Atualizado em
              </SortMenuHead>
              <TableHead>
                <span className="sr-only">Ações</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <TableLoadingRows columns={COLUMNS} />
            ) : query.isError ? (
              <TableMessageRow colSpan={COLUMNS}>
                <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
              </TableMessageRow>
            ) : shownItems.length === 0 ? (
              <TableMessageRow colSpan={COLUMNS}>
                <EmptyState
                  compact
                  title={
                    onlyToday
                      ? group === "unsent"
                        ? "Nenhuma venda pendente hoje."
                        : group === "sent"
                          ? "Nenhuma venda enviada hoje."
                          : "Nenhuma venda hoje."
                      : hasFilters
                        ? "Nenhuma venda encontrada com esses filtros."
                        : group === "unsent"
                          ? "Nenhuma venda pendente."
                          : group === "sent"
                            ? "Nenhuma venda enviada ainda."
                            : "Nenhuma venda ainda."
                  }
                  action={
                    onlyToday ? (
                      <Button size="sm" variant="secondary" onClick={showAllPeriods}>
                        Ver todo o período
                      </Button>
                    ) : hasFilters ? (
                      <Button size="sm" variant="secondary" onClick={clearAll}>
                        Limpar filtros
                      </Button>
                    ) : (
                      <Button asChild size="sm" variant="primary">
                        <Link to="/pedidos/novo">Novo pedido</Link>
                      </Button>
                    )
                  }
                />
              </TableMessageRow>
            ) : (
              shownItems.map((order) => {
                return (
                  <TableRow key={order.id} interactive onActivate={() => onOpenOrder(order.id)}>
                    <TableCell label="Pedido">
                      <span className="font-medium">{referenceOf(order)}</span>
                      {order.topName ? <span className="block text-xs text-fg-muted">{order.topName}</span> : null}
                    </TableCell>
                    <TableCell wrap card="title" className="min-w-[10rem] max-sm:order-first">
                      {titleCase(order.customerName)}
                      {seesTeam && order.sellerCode !== null && sellerNames.has(order.sellerCode) ? (
                        <span className="mt-0.5 block text-xs font-normal text-fg-muted">Vendedor: {titleCase(sellerNames.get(order.sellerCode) ?? "")}</span>
                      ) : null}
                      <ItemPreview names={order.itemPreview} total={order.itemCount} />
                    </TableCell>
                    <TableCell card="hide">
                      <DateText value={order.createdAt} />
                    </TableCell>
                    <TableCell label="Situação">
                      {order.erpStage && order.status === "sent" ? <ErpStageChip stage={order.erpStage} variant="dot" /> : <OrderStatusBadge order={order} variant="dot" />}
                      {order.status === "rejected" && deliveryErrorText(order.erpDelivery) ? (
                        <span className="mt-0.5 block text-fg-muted">{deliveryErrorText(order.erpDelivery)}</span>
                      ) : null}
                      {order.review ? (
                        <span className="mt-0.5 block" title={orderReviewReasons[order.review.customerBlock]}>
                          <StatusDot tone="warning">{orderReviewLabel}</StatusDot>
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell numeric card="hide">{order.invoiceNumber ?? order.erpStatus?.invoiceNumber ?? "—"}</TableCell>
                    <TableCell card="hide">{order.sellerName ? titleCase(order.sellerName) : order.sellerCode !== null && sellerNames.has(order.sellerCode) ? titleCase(sellerNames.get(order.sellerCode) ?? "") : "—"}</TableCell>
                    <TableCell card="hide">{order.negotiationTypeName ?? "—"}</TableCell>
                    <TableCell card="hide">{order.topName ?? "—"}</TableCell>
                    <TableCell numeric card="hide">{formatCount(order.itemCount)}</TableCell>
                    <TableCell numeric label="Total">
                      <Money value={order.grandTotalEstimated ?? order.estimatedTotal} fallback="Sem valor" />
                      {order.isPartial ? <span className="ml-1 text-fg-muted">Valor parcial</span> : null}
                    </TableCell>
                    <TableCell card="hide">
                      <DateText value={order.updatedAt} withTime />
                    </TableCell>
                    <TableCell card="action">
                      <div className="flex items-center gap-1">
                        <PrintOrderButton
                          orderId={order.id}
                          label={referenceOf(order)}
                          size="sm"
                          variant="ghost"
                          disabled={order.itemCount === 0}
                          stopPropagation
                        />
                        {isOrderDeletable(order.status, order.erpNumber) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            aria-label={`Excluir ${referenceOf(order)}`}
                            leftIcon={<Trash2 size={13} aria-hidden="true" />}
                            onClick={(event) => {
                              event.stopPropagation();
                              setDeleting({ id: order.id, label: referenceOf(order) });
                            }}
                            onKeyDown={(event) => event.stopPropagation()}
                          >
                            Excluir
                          </Button>
                        ) : null}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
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

      <DeleteOrderDialog order={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}
