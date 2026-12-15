import {
  Card,
  ClearTableFilters,
  ColumnHead,
  type ColumnDef,
  SearchableTitle,
  useTableControls,
  cn,
  EmptyState,
  formatPercent,
  LoadingPanel,
  Pagination,
  SegmentedControl,
  StatTile,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHeader,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { amountCell, money, monthName, type ProductsPeriod } from "../../lib/management";
import type { ApiSchema } from "@salesforce/contracts/client";
import { sellerLabel } from "../../routes/metas";
import { CustomerPicker, type PickedCustomer } from "../customer-picker";
import { FilterSheet } from "../filter-sheet";
import { QueryError } from "../query-error";
import { useOpenDetail } from "./open-detail";
import { CardHit } from "./pieces";
import { count } from "./portfolio-pieces";
import { FillPane } from "./split-pane";

type Products = ApiSchema<"ManagementProducts">;

const PAGE_SIZE = 50;
const PERIODS: { value: ProductsPeriod; label: string }[] = [
  { value: "month", label: "Mês" },
  { value: "quarter", label: "Trimestre" },
  { value: "semester", label: "Semestre" },
  { value: "year", label: "Ano" },
];
const CARDS = { A: "abcA", B: "abcB", C: "abcC" } as const;
const cell = "px-3 last:pr-5";

export interface ProductsSelection {
  produtoGrupo?: number;
  produtoSubgrupo?: number;
  produtoVendedor?: number;
  cliente?: number;
}

const one = (value: number | undefined): string[] => (value === undefined ? [] : [String(value)]);
const first = (values: readonly string[] | undefined): number | undefined => (values?.[0] === undefined ? undefined : Number(values[0]));

/** The tab's single "Filtro": product group and subgroup, representative and customer. */
export function ProductsFilter({ data, value, onApply }: { data: Products; value: ProductsSelection; onApply: (next: ProductsSelection) => void }) {
  const [picked, setPicked] = useState<PickedCustomer>();
  const customerOf = (code: string | undefined): PickedCustomer | null => {
    if (code === undefined) return null;
    if (picked && String(picked.code) === code) return picked;
    return { code: Number(code), name: String(value.cliente) === code ? (data.customerName ?? "") : "" };
  };
  return (
    <FilterSheet
      sections={[
        { key: "grupo", label: "Grupo", mode: "single", options: data.productGroups.map((group) => ({ value: String(group.code), label: titleCase(group.name) })) },
        {
          key: "subgrupo",
          label: "Subgrupo",
          mode: "single",
          options: (draft) =>
            data.productSubgroups
              .filter((item) => draft.grupo?.[0] === undefined || String(item.groupCode) === draft.grupo[0])
              .map((item) => ({ value: String(item.code), label: titleCase(item.name) })),
        },
        { key: "representante", label: "Representante", mode: "single", options: data.sellers.map((seller) => ({ value: String(seller.code), label: sellerLabel(seller.name, seller.code) })) },
        {
          key: "cliente",
          label: "Cliente",
          mode: "custom",
          options: [],
          render: ({ draft, set }) => (
            <CustomerPicker
              anySeller
              aria-labelledby="filter-sheet-cliente"
              selected={customerOf(draft.cliente?.[0])}
              onSelect={(customer) => {
                setPicked(customer ?? undefined);
                set("cliente", customer ? [String(customer.code)] : []);
              }}
            />
          ),
        },
      ]}
      value={{ grupo: one(value.produtoGrupo), subgrupo: one(value.produtoSubgrupo), representante: one(value.produtoVendedor), cliente: one(value.cliente) }}
      onApply={(next) =>
        onApply({
          produtoGrupo: first(next.grupo),
          produtoSubgrupo: first(next.subgrupo),
          produtoVendedor: first(next.representante),
          cliente: first(next.cliente),
        })
      }
    />
  );
}

/** "novembro de 2026" or "junho a novembro de 2026": the months actually covered. */
function covered(from: string, to: string): string {
  const end = `${monthName(to)} de ${to.slice(0, 4)}`;
  if (from === to) return end;
  return from.slice(0, 4) === to.slice(0, 4) ? `${monthName(from)} a ${end}` : `${monthName(from)} de ${from.slice(0, 4)} a ${end}`;
}

type ProductRow = Products["items"][number];
const PRODUCT_COLUMNS: ColumnDef<ProductRow>[] = [
  { key: "product", type: "text", value: (row) => `${titleCase(row.name)} ${row.productCode}` },
  { key: "value", type: "number", value: (row) => row.value },
  { key: "share", type: "number", value: (row) => row.share },
  { key: "cumulative", type: "number", value: (row) => row.cumulative },
  { key: "abc", type: "category", value: (row) => row.abc },
];
const productSearchText = (row: ProductRow) => `${row.name} ${row.productCode}`;

function ProductsTable({ data }: { data: Products }) {
  const [requested, setPage] = useState(1);
  const controls = useTableControls(data.items, { columns: PRODUCT_COLUMNS, searchText: productSearchText });
  const page = Math.min(requested, Math.max(1, Math.ceil(controls.rows.length / PAGE_SIZE)));
  const rows = controls.rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <FillPane>
    <Card className="min-w-0 overflow-hidden lg:flex lg:h-full lg:flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
        <h2 className="m-0 text-[15px] font-semibold">
          <SearchableTitle title="Produtos" label="Buscar produto" value={controls.search} onChange={controls.setSearch} />
        </h2>
        <span className="flex-1" />
        <ClearTableFilters controls={controls} />
        <span className="text-sm text-fg-faint">{`${covered(data.from, data.to)} · R$`}</span>
      </div>
      <Table label="Curva ABC" className="w-full min-w-[640px]" containerClassName="lg:min-h-0 lg:flex-1">
        <TableCaption>Curva ABC</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-surface">
            <ColumnHead controls={controls} column="product" className="pl-5 pr-3">
              Produto
            </ColumnHead>
            {(
              [
                ["value", "Valor"],
                ["share", "Participação"],
                ["cumulative", "Acumulada"],
              ] as const
            ).map(([key, header]) => (
              <ColumnHead key={key} controls={controls} column={key} numeric className={cell}>
                {header}
              </ColumnHead>
            ))}
            <ColumnHead controls={controls} column="abc" className={cell}>
              Classe
            </ColumnHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.productCode}>
              <th scope="row" className="border-b border-line py-2 pl-5 pr-3 text-left font-normal [tr:last-child>&]:border-b-0">
                <span className="line-clamp-2 block break-words font-semibold">{titleCase(row.name)}</span>
                <span className="block text-xs text-fg-faint">{row.productCode}</span>
              </th>
              <TableCell numeric className={cell}>
                {amountCell(row.value)}
              </TableCell>
              <TableCell numeric className={cell}>
                {formatPercent(row.share, 2)}
              </TableCell>
              <TableCell numeric className={cell}>
                {formatPercent(row.cumulative, 2)}
              </TableCell>
              <TableCell className={cn(cell, "font-semibold")}>{row.abc}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {controls.rows.length > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={controls.rows.length} onPageChange={setPage} /> : null}
    </Card>
    </FillPane>
  );
}

export function ProductsTab({ query, period, onPeriod }: { query: UseQueryResult<Products>; period: ProductsPeriod; onPeriod: (next: ProductsPeriod) => void }) {
  const open = useOpenDetail();
  const periods = <SegmentedControl aria-label="Período" className="max-w-[420px] self-start" value={period} onValueChange={onPeriod} options={PERIODS} />;
  if (query.isPending) return <LoadingPanel title="Carregando produtos…" lines={6} />;
  if (query.isError) {
    return (
      <Card>
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
      </Card>
    );
  }
  const data = query.data;
  return (
    <div aria-busy={query.isPlaceholderData} className={cn("flex min-w-0 flex-col gap-4", query.isPlaceholderData && "opacity-70")}>
      {periods}
      {data.items.length === 0 ? (
        <Card>
          <EmptyState title={data.syncedAt === null ? "Sem dados ainda" : "Sem vendas no período"} />
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-4">
            {data.classes.map((item) => (
              <StatTile
                key={item.abc}
                label={
                  <>
                    {`Classe ${item.abc}`}
                    <CardHit label={`Classe ${item.abc}`} value={money(item.value)} onOpen={() => open({ detalhe: CARDS[item.abc] })} />
                  </>
                }
                value={money(item.value)}
                hint={`${count(item.count)} ${item.count === 1 ? "produto" : "produtos"} · ${formatPercent(item.share)}`}
              />
            ))}
          </div>
          {/* A new filter or period starts again from the first page. */}
          <ProductsTable key={`${data.from}|${data.to}|${data.total}|${data.items.length}`} data={data} />
        </>
      )}
    </div>
  );
}
