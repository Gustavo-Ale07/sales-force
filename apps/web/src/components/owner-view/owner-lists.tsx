import { regionState } from "@salesforce/domain";
import { Dialog, DialogContent, EmptyState, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, titleCase } from "@salesforce/ui";
import { money, monthName, NONE, percent, plainDecimal, previousMonthName } from "../../lib/management";
import { fullDate, type OwnerView } from "../../lib/owner-view";
import { PercentDelta } from "../management/pieces";

/** The list behind each number of the owner view. */
export type OwnerListKey =
  | "days"
  | "debtors"
  | "recentDebtors"
  | "coming"
  | "atRisk"
  | "production"
  | "outOfStock"
  | "states"
  | "incomplete"
  | "openOrders"
  | "quotes"
  | "overdueBuyers"
  | "dropped"
  | "dependency";

interface Column {
  label: string;
  numeric?: boolean;
}
interface List {
  title: string;
  columns: Column[];
  rows: { key: string; cells: React.ReactNode[] }[];
}

const text = (label: string): Column => ({ label });
const numeric = (label: string): Column => ({ label, numeric: true });
export const stateName = (uf: string): string => regionState(uf)?.name ?? uf;

type Named = { customerCode: number; name: string; value: string };

function customerList(title: string, items: readonly Named[] | undefined, valueLabel = "Valor"): List | null {
  if (!items) return null;
  return {
    title,
    columns: [text("Cliente"), numeric(valueLabel)],
    rows: items.map((item) => ({ key: String(item.customerCode), cells: [titleCase(item.name), money(item.value)] })),
  };
}

function listOf(key: OwnerListKey, view: OwnerView): List | null {
  switch (key) {
    case "days": {
      const forecast = view.forecast;
      if (!forecast?.outlook) return null;
      const cell = (value: string | null) => (value === null ? NONE : money(value));
      return {
        title: "Faturado por dia trabalhado",
        columns: [text("Dia"), numeric(titleCase(monthName(forecast.month))), numeric(titleCase(previousMonthName(forecast.month)))],
        rows: forecast.outlook.curve.map((point) => ({ key: String(point.workDay), cells: [`${point.workDay}º`, cell(point.current), cell(point.previous)] })),
      };
    }
    case "debtors":
      return view.receivables
        ? {
            title: "Quem deve",
            columns: [text("Cliente"), numeric("Dias"), numeric("Vencido")],
            rows: view.receivables.debtors.map((item) => ({ key: String(item.customerCode), cells: [titleCase(item.name), item.days, money(item.value)] })),
          }
        : null;
    case "recentDebtors":
      return customerList("Venceu nos últimos 30 dias", view.attention?.find((item) => item.kind === "overdue")?.customers, "Vencido");
    case "coming":
      return view.receivables
        ? {
            title: "A receber em 30 dias",
            columns: [text("Cliente"), numeric("Vencimento"), numeric("Valor")],
            rows: view.receivables.coming.map((item) => ({ key: String(item.customerCode), cells: [titleCase(item.name), fullDate(item.dueDate), money(item.value)] })),
          }
        : null;
    case "atRisk":
      return customerList("Clientes em risco", view.customers?.atRiskList, "Compra por mês");
    case "production":
    case "outOfStock":
      return view.production
        ? {
            title: key === "production" ? "O que produzir primeiro" : "Mais vendidos sem estoque",
            columns: [numeric("Posição"), text("Produto"), numeric("Livre"), numeric("Por dia"), numeric("Dura (dias)")],
            rows: view.production.items
              .filter((item) => key === "production" || item.state === "out")
              .map((item) => ({
                key: String(item.productCode),
                cells: [`${item.rank}º`, titleCase(item.name), plainDecimal(item.free), plainDecimal(item.perDay), plainDecimal(item.daysLeft)],
              })),
          }
        : null;
    case "states":
      return view.growth
        ? {
            title: "Onde estou crescendo?",
            columns: [text("Estado"), numeric("Valor"), numeric("Variação")],
            rows: view.growth.states.map((state) => ({ key: state.uf, cells: [stateName(state.uf), money(state.value), <PercentDelta key="d" value={state.changePercent} />] })),
          }
        : null;
    case "incomplete":
      return view.incomplete
        ? {
            title: "Produtos que mais faltaram",
            columns: [text("Produto"), numeric("Pedidos"), numeric("Valor sem IPI")],
            rows: view.incomplete.products.map((item) => ({
              key: String(item.productCode),
              cells: [item.discontinued ? `${titleCase(item.name)} (fora de linha)` : titleCase(item.name), item.orders, money(item.value)],
            })),
          }
        : null;
    case "openOrders":
      return customerList("Pedidos abertos", view.goalGap?.openOrdersList);
    case "quotes":
      return customerList("Orçamentos sem pedido", view.goalGap?.quotesList);
    case "overdueBuyers":
      // All of them; the goal card's list leaves out who already has an order or quotation open.
      return customerList("Já deviam ter comprado", view.attention?.find((item) => item.kind === "overdue_customers")?.customers ?? view.goalGap?.overdueList, "Pedido médio");
    case "dropped":
      return view.dropped
        ? {
            title: "Pararam de levar",
            columns: [text("Cliente"), text("Grupo"), numeric("Meses"), numeric("Por mês")],
            rows: view.dropped.items.map((item, index) => ({
              key: `${item.customerCode}-${index}`,
              cells: [titleCase(item.name), titleCase(item.group), item.months, money(item.value)],
            })),
          }
        : null;
    case "dependency":
      return view.dependency
        ? {
            title: "10 maiores clientes",
            columns: [text("Cliente"), numeric("Valor"), numeric("Parte")],
            rows: view.dependency.customers.map((item) => ({ key: String(item.customerCode), cells: [titleCase(item.name), money(item.value), percent(item.percent)] })),
          }
        : null;
  }
}

export function OwnerListDialog({ list, view, onClose }: { list: OwnerListKey | null; view: OwnerView; onClose: () => void }) {
  if (list === null) return null;
  const content = listOf(list, view);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent title={content?.title ?? "Sem dados agora"} className="max-w-2xl">
        {content === null ? (
          <EmptyState compact title="Sem dados agora" />
        ) : content.rows.length === 0 ? (
          <EmptyState compact title="Nada na lista" />
        ) : (
          <Table label={content.title} className="w-full" cards>
            <TableHeader>
              <TableRow>
                {content.columns.map((column) => (
                  <TableHead key={column.label} numeric={column.numeric}>
                    {column.label}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {content.rows.map((row) => (
                <TableRow key={row.key}>
                  {row.cells.map((cell, index) => (
                    <TableCell
                      key={content.columns[index]?.label ?? index}
                      numeric={content.columns[index]?.numeric}
                      wrap={!content.columns[index]?.numeric}
                      label={index === 0 ? undefined : content.columns[index]?.label}
                      card={index === 0 ? "title" : undefined}
                    >
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  );
}
