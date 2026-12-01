import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Alert,
  Card,
  Drawer,
  DrawerContent,
  EmptyState,
  FilterBar,
  KeyValue,
  KeyValueList,
  PageHeader,
  Pagination,
  SegmentedControl,
  StatusDot,
  SkeletonLines,
  SortableHead,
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
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { LayoutGrid, List } from "lucide-react";
import { useState } from "react";
import { SearchFilterRow, SearchPill } from "../components/search-pill";
import { FilterSheet, countSelected, type FilterSheetSection, type FilterSheetValues } from "../components/filter-sheet";
import { groupCodesOfSheet, NO_GROUP_VALUE, sheetSelectionOf } from "../components/group-cascade-filter";
import { CustomerPicker } from "../components/customer-picker";
import { PriceCell } from "../components/price-cell";
import { ProductGrid } from "../components/product-grid";
import { ProductImage } from "../components/product-image";
import { QueryError } from "../components/query-error";
import {
  customerQueryOptions,
  productGroupsQueryOptions,
  productQueryOptions,
  productsQueryOptions,
  type ProductsParams,
} from "../lib/api-queries";
import { useApi } from "../lib/app-context";
import { priceContextSourceLabels } from "../lib/labels";
import type { ProductsSearch } from "../lib/route-search";
import { compact } from "../lib/search-params";
import { ExportButton } from "../components/export-button";
import { useSearchBox } from "../lib/use-search-box";


function sortDirection(sort: ProductsSearch["sort"], field: "description" | "code"): SortDirection | null {
  if (sort === field) return "asc";
  if (sort === `-${field}`) return "desc";
  return null;
}

function toggleSort(sort: ProductsSearch["sort"], field: "description" | "code"): ApiSchema<"ProductSort"> {
  return sort === field ? (`-${field}` as ApiSchema<"ProductSort">) : field;
}

function ProductDetailPanel({ code, customerCode }: { code: number; customerCode?: number }) {
  const api = useApi();
  const query = useQuery(productQueryOptions(api, code, customerCode));
  if (query.isPending) {
    return (
      <div aria-busy="true">
        <SkeletonLines lines={6} label="Carregando produto…" />
      </div>
    );
  }
  if (query.isError) {
    return <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar o produto" compact />;
  }
  const product = query.data;
  const context = product.priceContext;
  return (
    <div className="flex flex-col gap-3">
      <ProductImage image={product.image} description={product.description} variant="full" className="self-center" />
      <KeyValueList>
        <KeyValue label="Situação">{product.active ? "Ativo" : "Inativo"}</KeyValue>
        <KeyValue label="Código">{product.code}</KeyValue>
        <KeyValue label="Unidade">{product.unit}</KeyValue>
        <KeyValue label="Marca">{product.brand ?? "—"}</KeyValue>
        <KeyValue label="Referência">{product.reference ?? "—"}</KeyValue>
        <KeyValue label="Grupo">{product.groupName ?? "—"}</KeyValue>
        <KeyValue label="Uso">{product.usageCode ?? "—"}</KeyValue>
        <KeyValue label="Preço de lista">
          <PriceCell price={product.listPrice} />
        </KeyValue>
        <KeyValue label="Origem do preço">
          {context.tableCode === null
            ? priceContextSourceLabels[context.source]
            : `Tabela ${context.tableCode}${context.tableName ? ` — ${context.tableName}` : ""} (${priceContextSourceLabels[context.source]})`}
        </KeyValue>
      </KeyValueList>
    </div>
  );
}

export interface ProductsPageProps {
  params: ProductsSearch;
  onSearchChange: (next: ProductsSearch) => void;
}

const COLUMNS = 6;

type ProductsView = "list" | "grid";

export function ProductsPage({ params, onSearchChange }: ProductsPageProps) {
  const api = useApi();
  // Display mode only (not a filter): plain component state, no persistence.
  const [view, setView] = useState<ProductsView>("list");
  const { product: openProduct, groups: groupCodes, ...filters } = params;
  // The catalog lists only sellable products, like the app (decision of the owner 25/11); no filter for it.
  const apiParams: ProductsParams = { ...filters, ...(groupCodes ? { groups: groupCodes.join(",") } : {}), sellable: "true", page: params.page ?? 1, pageSize: params.pageSize ?? 25, sort: params.sort ?? "description" };
  const query = useQuery(productsQueryOptions(api, apiParams));
  const groups = useQuery(productGroupsQueryOptions(api));
  const pricingCustomer = useQuery({
    ...customerQueryOptions(api, params.customerCode ?? 0),
    enabled: params.customerCode !== undefined,
  });

  const openDetail = useQuery({ ...productQueryOptions(api, openProduct ?? 0, params.customerCode), enabled: openProduct !== undefined });
  const change = (patch: Partial<ProductsSearch>) => onSearchChange(compact({ ...params, page: undefined, ...patch }));
  const [searchText, setSearchText] = useSearchBox(params.search, (search) => change({ search }));

  const groupItems = groups.data?.items ?? [];
  const selectedCodes = groupCodes ?? (params.group === undefined ? undefined : [params.group]);
  // Grupo / Subgrupo sheet: searchable multi-selection; the API expands each chosen code to its subtree.
  const filterSections: FilterSheetSection[] = [
    {
      key: "group",
      label: "Grupo",
      mode: "search",
      options: [
        ...groupItems.filter((item) => item.parentCode === null).map((item) => ({ value: String(item.code), label: item.name })),
        ...(groups.data?.hasUngrouped ? [{ value: NO_GROUP_VALUE, label: "Sem grupo" }] : []),
      ],
    },
    {
      key: "subgroup",
      label: "Subgrupo",
      mode: "search",
      options: (draft) => {
        const parents = draft.group ?? [];
        return groupItems
          .filter((item) => item.parentCode !== null && (parents.length === 0 ? groupItems.some((top) => top.code === item.parentCode && top.parentCode === null) : parents.includes(String(item.parentCode))))
          .map((item) => ({ value: String(item.code), label: item.name }));
      },
    },
  ];
  const sheetValue: FilterSheetValues = { ...sheetSelectionOf(groupItems, selectedCodes) };
  const applySheet = (next: FilterSheetValues) => {
    const codes = groupCodesOfSheet(next);
    change({ group: codes.length === 1 ? codes[0] : undefined, groups: codes.length > 1 ? codes : undefined });
  };
  const hasGroupFilter = selectedCodes !== undefined;
  const hasFilters = params.search !== undefined || hasGroupFilter || params.customerCode !== undefined;
  const context = query.data?.priceContext;
  const filtersBeyondSearch = hasGroupFilter || params.customerCode !== undefined;
  const emptyTitle = params.search
    ? `Nenhum produto encontrado para “${params.search}”${filtersBeyondSearch ? " com estes filtros" : ""}.`
    : hasFilters
      ? "Nenhum produto com estes filtros."
      : "Nenhum produto disponível";

  return (
    <>
      <PageHeader
        title="Catálogo"
        count={query.data ? query.data.total.toLocaleString("pt-BR") : undefined}
        actions={<ExportButton resource="products" query={{ search: params.search, group: params.group, groups: groupCodes?.join(",") }} />}
      />

      <SearchFilterRow label="Busca do catálogo">
        <SearchPill value={searchText} onValueChange={setSearchText} aria-label="Buscar produto por descrição ou código" />
        {groupItems.length > 0 || groups.data?.hasUngrouped ? (
          <FilterSheet
            sections={filterSections}
            value={sheetValue}
            count={hasGroupFilter ? Math.max(1, countSelected(sheetValue)) : 0}
            onApply={applySheet}
            buttonClassName="rounded-full px-4"
          />
        ) : null}
      </SearchFilterRow>

      <FilterBar aria-label="Filtros do catálogo" grid>
        <div className="flex min-w-0 flex-col gap-1 lg:col-span-6">
          <span id="products-customer-label" className="text-xs font-medium text-fg-muted">
            Preços para o cliente
          </span>
          <CustomerPicker
            aria-labelledby="products-customer-label"
            selected={
              params.customerCode === undefined
                ? null
                : { code: params.customerCode, name: pricingCustomer.data?.name ?? `Cliente ${params.customerCode}` }
            }
            onSelect={(customer) => change({ customerCode: customer?.code })}
          />
        </div>
      </FilterBar>

      {context?.source === "none" ? (
        <Alert tone="warning" title="Origem dos preços">
          Nenhuma tabela de preço se aplica a esta consulta; os produtos aparecem como “Sem preço”.
        </Alert>
      ) : null}

      <div className="flex justify-end">
        <SegmentedControl<ProductsView>
          aria-label="Visualização"
          value={view}
          onValueChange={setView}
          className="w-auto"
          options={[
            { value: "grid", label: <span className="inline-flex items-center gap-1.5"><LayoutGrid size={14} aria-hidden="true" />Grade</span>},
            { value: "list", label: <span className="inline-flex items-center gap-1.5"><List size={14} aria-hidden="true" />Lista</span>},
          ]}
        />
      </div>

      <Card aria-busy={query.isFetching}>
        {view === "grid" ? (
          query.isPending ? (
            <div aria-busy="true" className="p-4">
              <SkeletonLines lines={6} label="Carregando produtos…" />
            </div>
          ) : query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
          ) : query.data.items.length === 0 ? (
            <EmptyState
              compact
              title={emptyTitle}
              description={params.search ? "Confira a descrição ou o código." : undefined}
            />
          ) : (
            <ProductGrid items={query.data.items} onOpen={(code) => onSearchChange(compact({ ...params, product: code }))} />
          )
        ) : (
        <Table label="Produtos" cards>
          <TableCaption>Catálogo</TableCaption>
          <TableHeader>
            <TableRow>
              <SortableHead direction={sortDirection(params.sort, "code")} onSort={() => change({ sort: toggleSort(params.sort, "code") })}>
                Código
              </SortableHead>
              <SortableHead
                direction={sortDirection(params.sort ?? "description", "description")}
                onSort={() => change({ sort: toggleSort(params.sort ?? "description", "description") })}
              >
                Descrição
              </SortableHead>
              <TableHead>Grupo</TableHead>
              <TableHead>Un.</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead numeric>Preço de lista</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {query.isPending ? (
              <TableLoadingRows columns={COLUMNS} />
            ) : query.isError ? (
              <TableMessageRow colSpan={COLUMNS}>
                <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} compact />
              </TableMessageRow>
            ) : query.data.items.length === 0 ? (
              <TableMessageRow colSpan={COLUMNS}>
                <EmptyState
                  compact
                  title={emptyTitle}
              description={params.search ? "Confira a descrição ou o código." : undefined}
                />
              </TableMessageRow>
            ) : (
              query.data.items.map((product) => (
                <TableRow key={product.code} interactive onActivate={() => onSearchChange(compact({ ...params, product: product.code }))}>
                  <TableCell label="Código" className="tabular-nums text-fg-muted">{product.code}</TableCell>
                  <TableCell wrap card="title" className="min-w-[12rem] max-sm:order-first">
                    <span className="flex items-center gap-2">
                      <ProductImage image={product.image} description={product.description} decorative />
                      <span className="min-w-0">
                        <span className="font-medium">{product.description}</span>
                        {product.reference ? <span className="block text-fg-muted">Ref. {product.reference}</span> : null}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell card="hide">{product.groupName ?? "—"}</TableCell>
                  <TableCell label="Unidade">{product.unit}</TableCell>
                  <TableCell label="Situação">{product.active ? "Ativo" : <StatusDot tone="neutral">Inativo</StatusDot>}</TableCell>
                  <TableCell numeric label="Preço de lista">
                    <PriceCell price={product.listPrice} />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        )}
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

      <Drawer open={openProduct !== undefined} onOpenChange={(open) => !open && onSearchChange(compact({ ...params, product: undefined }))}>
        <DrawerContent title={openDetail.data?.description ?? `Produto ${openProduct ?? ""}`.trim()} description="Detalhes do produto e origem do preço">
          <div className="p-4">
            {openProduct !== undefined ? <ProductDetailPanel code={openProduct} customerCode={params.customerCode} /> : null}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}
