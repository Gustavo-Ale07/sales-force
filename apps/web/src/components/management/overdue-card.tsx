import {
  Button,
  Card,
  EmptyState,
  LoadingPanel,
  normalizeSearch,
  SearchableTitle,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { callApi } from "../../lib/api";
import { useApi } from "../../lib/app-context";
import { money, NONE, type ManagementMonthParams } from "../../lib/management";
import { NoData } from "./no-data";
import { count } from "./portfolio-pieces";

const TITLE = "Já devia ter comprado";
const VISIBLE = 10;

const dateBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Customers past their own buying interval, largest delay first (server order). */
export function OverdueCard({ params }: { params: ManagementMonthParams }) {
  const api = useApi();
  const [expanded, setExpanded] = useState(false);
  const [search, setSearch] = useState("");
  const query = useQuery({
    queryKey: ["management", "overdue", params] as const,
    queryFn: () => callApi(() => api.GET("/management/overdue", { params: { query: params } })),
    placeholderData: keepPreviousData,
  });
  if (query.isPending) return <LoadingPanel title="Carregando…" lines={4} />;
  if (query.isError) return <NoData title={TITLE} onRetry={() => void query.refetch()} retrying={query.isRefetching} />;

  const { items, total } = query.data;
  const needle = normalizeSearch(search);
  const matching = needle === "" ? items : items.filter((item) => normalizeSearch(`${item.name} ${item.customerCode} ${item.city ?? ""} ${item.sellerName ?? ""}`).includes(needle));
  const rows = expanded || needle !== "" ? matching : matching.slice(0, VISIBLE);
  return (
    <Card aria-label={TITLE} className="min-w-0 overflow-hidden">
      <div className="flex min-h-14 items-center gap-3 border-b border-line px-5 py-3">
        <h2 className="m-0 text-[15px] font-semibold">
          <SearchableTitle title={TITLE} label={`Buscar em ${TITLE}`} value={search} onChange={setSearch} />
        </h2>
        <span className="text-fg-muted tabular-nums">{count(total)}</span>
      </div>
      {rows.length === 0 ? (
        <EmptyState compact title="Nenhum cliente" />
      ) : (
        <Table label="Clientes atrasados" className="w-full min-w-[760px]" containerClassName="max-h-[520px]">
          <TableCaption>{TITLE}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Cliente</TableHead>
              <TableHead>Cidade</TableHead>
              <TableHead>Representante</TableHead>
              <TableHead numeric>Dias de atraso</TableHead>
              <TableHead numeric>Pedido médio</TableHead>
              <TableHead numeric className="pr-5">
                Última compra
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((item) => (
              <TableRow key={item.customerCode}>
                <th scope="row" className="border-b border-line py-2 pl-5 pr-3 text-left font-semibold">
                  <Link to="/clientes/$code" params={{ code: String(item.customerCode) }} className="text-accent underline-offset-2 hover:underline">
                    {titleCase(item.name)}
                  </Link>
                </th>
                <TableCell>{item.city ? titleCase(item.city) : NONE}</TableCell>
                <TableCell>{item.sellerName ?? NONE}</TableCell>
                <TableCell numeric>{count(item.lateDays)}</TableCell>
                <TableCell numeric>{money(item.averageOrder)}</TableCell>
                <TableCell numeric className="pr-5">
                  {dateBr(item.lastPurchase)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {items.length > VISIBLE && needle === "" ? (
        <div className="flex items-center justify-center gap-3 border-t border-line px-5 py-2.5">
          <Button variant="ghost" size="sm" aria-expanded={expanded} aria-label={`${expanded ? "Ver menos" : "Ver todos"}: ${TITLE}`} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Ver menos" : "Ver todos"}
          </Button>
          {expanded && total > items.length ? <span className="text-xs text-fg-faint tabular-nums">{`${count(items.length)} de ${count(total)}`}</span> : null}
        </div>
      ) : null}
    </Card>
  );
}
