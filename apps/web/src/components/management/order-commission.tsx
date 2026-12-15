import { Button, Card, SkeletonLines, Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow, titleCase } from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useApi, useAppServices } from "../../lib/app-context";
import { sessionQueryOptions } from "../../lib/auth-client";
import { errorStatus } from "../../lib/http-error";
import { money, orderCommissionQueryOptions, ratePercent } from "../../lib/management";
import { sellerLabel } from "../../routes/metas";
import { QueryError } from "../query-error";

const cell = "px-3 last:pr-5";

function Block({ orderId, version }: { orderId: string; version: number }) {
  const api = useApi();
  const query = useQuery(orderCommissionQueryOptions(api, orderId, version));
  if (query.isPending) {
    return (
      <Card className="p-5">
        <SkeletonLines lines={2} label="Carregando comissão…" />
      </Card>
    );
  }
  if (query.isError) {
    return errorStatus(query.error) === 403 ? null : (
      <Card aria-label="Comissão">
        <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} title="Não foi possível carregar a comissão" />
      </Card>
    );
  }
  const data = query.data;
  // Commission calculated outside the Force: the server answers available=false.
  if (!data.available || data.outsideForce) return null;
  return (
    <Card aria-label="Comissão" className="min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[15px] font-semibold">Comissão</h2>
          {data.sellerCode === null ? null : <span className="text-sm text-fg-faint">{sellerLabel(data.sellerName ?? "", data.sellerCode)}</span>}
        </div>
        <span className="whitespace-nowrap text-xl font-semibold tabular-nums">{money(data.commission)}</span>
        <Button asChild variant="secondary" size="sm">
          <Link to="/gestao" search={{ aba: "simulador", pedido: orderId }}>
            Simular
          </Link>
        </Button>
      </div>
      <Table label="Comissão por item" className="w-full min-w-[640px]">
        <TableCaption>Comissão por item</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-surface">
            <TableHead className="pl-5 pr-3">Produto</TableHead>
            {["Desconto", "Base", "Comissão (%)", "Comissão"].map((header) => (
              <TableHead key={header} numeric className={cell}>
                {header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.lines.map((line, index) => (
            <TableRow key={`${line.productCode}-${index}`}>
              <th scope="row" className="border-b border-line py-2 pl-5 pr-3 text-left font-normal [tr:last-child>&]:border-b-0">
                <span className="block font-semibold">{titleCase(line.productName)}</span>
                {line.ruleName ? <span className="block text-xs text-fg-faint">{line.ruleName}</span> : null}
              </th>
              <TableCell numeric className={cell}>
                {ratePercent(line.discountPercent)}
              </TableCell>
              <TableCell numeric className={cell}>
                {money(line.base)}
              </TableCell>
              <TableCell numeric className={cell}>
                {ratePercent(line.ratePercent)}
              </TableCell>
              <TableCell numeric className={cell}>
                {money(line.commission)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}

/**
 * Commission an order or quotation generates, for the manager with panel access only: for anyone else nothing is requested.
 * The server enforces the access; this only avoids asking.
 */
export function OrderCommission({ orderId, version }: { orderId: string; version: number }) {
  const { authClient } = useAppServices();
  const session = useQuery(sessionQueryOptions(authClient)).data;
  if (session?.managementPanel !== true || session.role !== "manager") return null;
  return <Block orderId={orderId} version={version} />;
}
