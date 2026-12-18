import type { ApiSchema } from "@salesforce/contracts/client";
import {
  Card,
  CardBody,
  DateText,
  EmptyState,
  LoadingPanel,
  Money,
  PageHeader,
  StatGrid,
  StatTile,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import { useQuery } from "@tanstack/react-query";
import { QueryError } from "../components/query-error";
import { goalsQueryOptions } from "../lib/api-queries";
import { formatCount } from "../lib/labels";
import { useApi } from "../lib/app-context";

type GoalFigure = ApiSchema<"GoalFigure">;
type Positivation = ApiSchema<"PositivationFigure">;

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const NONE = "—";

export function monthLabel(month: string): string {
  const [year, number] = month.split("-");
  return `${MONTHS[Number(number) - 1] ?? month} de ${year}`;
}

function percentText(percent: string | null): string {
  return percent === null ? NONE : `${percent.replace(".", ",")}%`;
}

function MoneyOrNone({ value }: { value: string | null }) {
  return value === null ? <span>{NONE}</span> : <Money value={value} />;
}

function QuantityText({ value }: { value: string | null }) {
  if (value === null) return <span>{NONE}</span>;
  return <span>{Number(value).toLocaleString("pt-BR", { maximumFractionDigits: 3 })}</span>;
}

/** The ERP names the seller-less bucket "<SEM VENDEDOR>"; the screen says "Sem vendedor". */
export function sellerLabel(name: string | null, code: number | string): string {
  const clean = (name ?? "").replace(/[<>]/g, "").trim();
  if (clean === "") return `Vendedor ${code}`;
  if (/^sem vendedor$/i.test(clean)) return "Sem vendedor";
  return titleCase(clean);
}

function positivationText(figure: Positivation | null): string {
  return figure === null ? NONE : `${formatCount(figure.positivated)} de ${formatCount(figure.total)}`;
}

/** "12 de 40 (30%)"; a lone dash when there is no figure, never "— (—)". */
function positivationWithPercent(figure: Positivation | null): string {
  return figure === null ? NONE : `${positivationText(figure)} (${percentText(figure.percent ?? null)})`;
}

/** Metas e positivação do mês (W-23, RF-GOL-1/2): meta e realizado vêm do espelho do ERP; o vendedor vê o próprio resultado, gerente e administrador veem a equipe. */
export function MetasPage({ embedded = false }: { embedded?: boolean } = {}) {
  const api = useApi();
  const query = useQuery(goalsQueryOptions(api));

  return (
    <>
      {embedded ? (
        query.data ? <p className="m-0 text-sm text-fg-muted">{monthLabel(query.data.month)}</p> : null
      ) : (
        <PageHeader title="Metas" description={query.data ? <span>{monthLabel(query.data.month)}</span> : undefined} />
      )}
      {query.isPending ? (
        <LoadingPanel title="Carregando metas…" lines={5} />
      ) : query.isError ? (
        <Card>
          <QueryError error={query.error} onRetry={() => void query.refetch()} retrying={query.isRefetching} />
        </Card>
      ) : (
        <>
          <StatGrid variant="tiles" className="sm:grid-cols-4">
            <StatTile label="Meta do mês" value={<MoneyOrNone value={query.data.total.revenue.target} />} />
            <StatTile label="Faturado no mês (sem IPI)" value={<MoneyOrNone value={query.data.total.revenue.realized} />} />
            <StatTile label="Atingido" value={percentText(query.data.total.revenue.percent)} />
            <StatTile
              label="Positivação"
              value={positivationWithPercent(query.data.total.positivation)}
            />
          </StatGrid>
          {query.data.salesParts ? (
            <Card className="mt-4 max-w-md">
              <CardBody>
                <section aria-label={`Vendido em ${MONTHS[Number(query.data.month.slice(5)) - 1] ?? ""} (sem IPI)`}>
                  <h2 className="m-0 text-base font-semibold text-fg">{`Vendido em ${MONTHS[Number(query.data.month.slice(5)) - 1] ?? ""} (sem IPI)`}</h2>
                  <dl className="m-0 mt-2 flex flex-col gap-1 text-sm">
                    {[
                      ["Faturado", query.data.salesParts.invoiced],
                      ["+ Pedidos na empresa", query.data.salesParts.openOrders],
                      ["− Saldo anterior", query.data.salesParts.previousBalance],
                    ].map(([label, value]) => (
                      <div key={label} className="flex justify-between gap-4">
                        <dt className="text-fg-muted">{label}</dt>
                        <dd className="m-0 tabular-nums">
                          <MoneyOrNone value={value!} />
                        </dd>
                      </div>
                    ))}
                    <div className="flex justify-between gap-4 border-t border-line pt-1 font-semibold">
                      <dt>Total</dt>
                      <dd className="m-0 tabular-nums">
                        <MoneyOrNone value={query.data.salesParts.sold} />
                      </dd>
                    </div>
                  </dl>
                </section>
              </CardBody>
            </Card>
          ) : null}
          {query.data.goalsSyncedAt !== null || query.data.salesSyncedAt !== null ? (
            <p className="mt-2 text-xs text-muted-foreground">
              {query.data.goalsSyncedAt !== null ? (
                <>
                  Metas atualizadas em <DateText value={query.data.goalsSyncedAt} withTime />
                </>
              ) : null}
              {query.data.goalsSyncedAt !== null && query.data.salesSyncedAt !== null ? " · " : null}
              {query.data.salesSyncedAt !== null ? (
                <>
                  Vendas em <DateText value={query.data.salesSyncedAt} withTime />
                </>
              ) : null}
            </p>
          ) : null}
          {query.data.bySeller.length === 0 ? (
            query.data.total.revenue.target === null ? (
              <Card className="mt-4">
                <EmptyState title="Sem meta no mês" />
              </Card>
            ) : null
          ) : (
            <Card className="mt-4">
              <CardBody>
                <Table label="Metas por vendedor">
                  <TableCaption>Metas por vendedor</TableCaption>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Vendedor</TableHead>
                      <TableHead>Meta</TableHead>
                      <TableHead>Faturado</TableHead>
                      <TableHead>Atingido</TableHead>
                      <TableHead>Meta (quantidade)</TableHead>
                      <TableHead>Positivação</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {query.data.bySeller.map((row) => (
                      <TableRow key={row.sellerCode}>
                        <TableCell>{sellerLabel(row.sellerName, row.sellerCode)}</TableCell>
                        <TableCell>
                          <MoneyOrNone value={(row.revenue as GoalFigure).target} />
                        </TableCell>
                        <TableCell>
                          <MoneyOrNone value={row.revenue.realized} />
                        </TableCell>
                        <TableCell>{percentText(row.revenue.percent)}</TableCell>
                        <TableCell>
                          <QuantityText value={row.quantity.target} />
                        </TableCell>
                        <TableCell>
                          {positivationWithPercent(row.positivation)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardBody>
            </Card>
          )}
        </>
      )}
    </>
  );
}
