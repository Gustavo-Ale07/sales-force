import {
  Button,
  Card,
  cn,
  EmptyState,
  StatTile,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableMessageRow,
  TableRow,
  titleCase,
} from "@salesforce/ui";
import { CalendarDays, History, Package, TrendingUp } from "lucide-react";
import { useState } from "react";
import {
  amountCell,
  attainmentTone,
  barWidth,
  dayMonth,
  money,
  monthName,
  NONE,
  percent,
  previousMonthName,
  reachedGoal,
  type ManagementDetailCard,
  type ManagementFigures,
  type ManagementMonth,
} from "../../lib/management";
import { useOpenDetail } from "./open-detail";
import { CardHit, GoalReached, sellerName, sellerPlace, SplitBar } from "./pieces";

const VISIBLE_ROWS = 14;

function Legend({ swatch, label, value }: { swatch: string; label: string; value: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1.5 text-sm text-fg-muted">
        <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", swatch)} />
        {label}
      </span>
      <span className="text-[15px] font-semibold tabular-nums">{value}</span>
    </div>
  );
}

function InvoicedCard({ month, total }: { month: string; total: ManagementFigures }) {
  const title = `Faturado em ${monthName(month)}`;
  const open = useOpenDetail();
  return (
    <Card aria-label={title} className="relative flex flex-[2_1_520px] flex-col justify-between gap-5 p-6 hover:border-line-strong">
      <CardHit label={title} value={money(total.invoiced)} onOpen={() => open({ detalhe: "invoiced" })} />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div className="flex flex-auto flex-col gap-0.5">
          <h2 className="m-0 text-sm font-medium text-fg-muted">{title}</h2>
          <span className="whitespace-nowrap text-[26px] font-semibold leading-[34px] tracking-[-0.02em]">{money(total.invoiced)}</span>
          <span className="text-sm text-fg-faint">{`Objetivo ${money(total.goal)}`}</span>
        </div>
        <span className="text-[44px] font-semibold leading-[1.1] tracking-[-0.03em] sm:text-[56px]">{percent(total.invoicedPercent)}</span>
      </div>
      <SplitBar
        invoiced={total.invoicedPercent}
        open={total.openPercent}
        className="h-3"
        label={`Do objetivo: ${percent(total.invoicedPercent)} faturado, ${percent(total.openPercent)} em pedidos na empresa, falta ${percent(total.missingPercent)}`}
      />
      <div className="flex flex-wrap gap-x-10 gap-y-3">
        <Legend swatch="bg-accent" label="Faturado" value={percent(total.invoicedPercent)} />
        <Legend swatch="bg-data-2" label="Pedidos na empresa" value={`${money(total.openOrders)} · ${percent(total.openPercent)}`} />
        <Legend swatch="bg-data-track" label="Falta" value={`${money(total.missing)} · ${percent(total.missingPercent)}`} />
      </div>
    </Card>
  );
}

function GroupsCard({ groups }: { groups: ManagementMonth["groups"] }) {
  const open = useOpenDetail();
  return (
    <Card aria-label="Grupos" className="flex flex-[1_1_320px] flex-col gap-5 p-6">
      <h2 className="m-0 text-[15px] font-semibold">Grupos</h2>
      {groups.map(({ code, name, figures }) => {
        const label = titleCase(name);
        return (
          <div key={code} className="relative flex flex-col gap-2 rounded-lg">
            <CardHit label={label} value={money(figures.invoiced)} onOpen={() => open({ detalhe: "invoiced", detalheGrupo: code })} />
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{label}</span>
              {reachedGoal(figures.invoicedPercent) ? <GoalReached /> : null}
              <span className="text-xl font-semibold tabular-nums">{percent(figures.invoicedPercent)}</span>
            </div>
            <SplitBar
              invoiced={figures.invoicedPercent}
              open={figures.openPercent}
              label={`${label}: ${percent(figures.invoicedPercent)} faturado, ${percent(figures.openPercent)} em pedidos na empresa`}
            />
            <div className="flex flex-wrap justify-between gap-x-3 text-sm text-fg-faint tabular-nums">
              <span>{money(figures.invoiced)}</span>
              <span>{`de ${money(figures.goal)}`}</span>
            </div>
          </div>
        );
      })}
    </Card>
  );
}

const meterTone = { bad: "bg-danger", warn: "bg-data-warn", good: "bg-ok" } as const;

function Meter({ value }: { value: string | null }) {
  if (value === null) return <span className="text-fg-faint">{NONE}</span>;
  return (
    <div className="flex items-center justify-end gap-2.5">
      {reachedGoal(value) ? <GoalReached /> : null}
      <span aria-hidden="true" className="block h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-3">
        <span data-tone={attainmentTone(value)} className={cn("block h-full", meterTone[attainmentTone(value)])} style={{ width: `${barWidth(value)}%` }} />
      </span>
      <span className="min-w-[58px] font-semibold">{percent(value)}</span>
    </div>
  );
}

const cell = "px-3 last:pr-5";
// On phones the pinned name wraps in a narrow column so the figures keep most of the width.
const stickyCell = "sticky left-0 z-[1] border-b border-line py-2 pl-5 pr-3 text-left max-sm:max-w-[150px] max-sm:pl-4 [tr:last-child>&]:border-b-0";

function Amount({ value, share }: { value: string | null; share?: string | null }) {
  const text = amountCell(value);
  return (
    <TableCell numeric className={cn(cell, text === NONE && "text-fg-faint")}>
      {text}
      {share === undefined ? null : <span className="block text-xs font-medium text-fg-faint">{percent(share)}</span>}
    </TableCell>
  );
}

function FigureCells({ figures }: { figures: ManagementFigures }) {
  return (
    <>
      <Amount value={figures.goal} />
      <Amount value={figures.week} />
      <Amount value={figures.invoiced} share={figures.invoicedPercent} />
      <Amount value={figures.openOrders} />
      <Amount value={figures.total} share={figures.totalPercent} />
      <Amount value={figures.previousBalance} />
      <Amount value={figures.monthSales} />
      <TableCell numeric className={cell}>
        <Meter value={figures.attainedPercent} />
      </TableCell>
    </>
  );
}

function TotalRow({ name, figures }: { name: string; figures: ManagementFigures }) {
  return (
    <TableRow className="bg-surface-2 font-semibold">
      <th scope="row" className={cn(stickyCell, "bg-surface-2 font-semibold")}>
        {name}
      </th>
      <FigureCells figures={figures} />
    </TableRow>
  );
}

function SellersTable({ data }: { data: ManagementMonth }) {
  const [all, setAll] = useState(false);
  const rows = all ? data.sellers : data.sellers.slice(0, VISIBLE_ROWS);
  const headers: (string | { label: string; below: string })[] = [
    "Objetivo",
    "Semana",
    "Faturado",
    "Na empresa",
    "Total",
    { label: "Saldo anterior", below: `pedidos até ${previousMonthName(data.month)}` },
    `Vendas de ${monthName(data.month)}`,
    "Atingido",
  ];
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <h2 className="m-0 flex-1 text-[15px] font-semibold">Representantes</h2>
        <span className="text-sm text-fg-faint">Valores em R$</span>
      </div>
      <Table label="Representantes" className="w-full min-w-[1180px]">
        <TableCaption>Representantes</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-surface">
            <TableHead className="sticky left-0 z-[1] bg-surface pl-5 pr-3">Representante</TableHead>
            {headers.map((header) => {
              const label = typeof header === "string" ? header : header.label;
              return (
                <TableHead key={label} numeric className={cell}>
                  {label}
                  {typeof header === "string" ? null : <span className="block text-xs font-normal text-fg-faint">{header.below}</span>}
                </TableHead>
              );
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TotalRow name="Geral" figures={data.total} />
          {data.groups.map((group) => (
            <TotalRow key={group.code} name={titleCase(group.name)} figures={group.figures} />
          ))}
          {rows.length === 0 ? (
            <TableMessageRow colSpan={headers.length + 1}>
              <EmptyState compact title="Nenhum representante" />
            </TableMessageRow>
          ) : (
            rows.map((row) => {
              const place = sellerPlace(row);
              return (
                <TableRow key={row.sellerCode}>
                  <th scope="row" className={cn(stickyCell, "bg-surface font-normal group-hover:bg-surface-2 sm:whitespace-nowrap")}>
                    <span className="block font-semibold">{sellerName(row)}</span>
                    {place ? <span className="block text-xs text-fg-faint">{place}</span> : null}
                  </th>
                  <FigureCells figures={row.figures} />
                </TableRow>
              );
            })
          )}
        </TableBody>
      </Table>
      {data.sellers.length > VISIBLE_ROWS ? (
        <div className="flex justify-center border-t border-line px-5 py-2.5">
          <Button variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll((value) => !value)}>
            {all ? "Ver menos" : "Ver todos"}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

export function MonthTab({ data }: { data: ManagementMonth }) {
  const { month, total } = data;
  const previous = previousMonthName(month);
  const open = useOpenDetail();
  const tile = (label: string, value: string, detalhe: ManagementDetailCard) => (
    <>
      {label}
      <CardHit label={label} value={value} onOpen={() => open({ detalhe })} />
    </>
  );
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-wrap gap-4">
        <InvoicedCard month={month} total={total} />
        {data.groups.length > 0 ? <GroupsCard groups={data.groups} /> : null}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-4">
        <StatTile
          label={tile("Faturado na semana", money(total.week), "invoicedWeek")}
          value={money(total.week)}
          hint={`semana de ${dayMonth(data.weekStart)}`}
          tone="accent"
          icon={<CalendarDays size={15} aria-hidden="true" />}
        />
        <StatTile
          label={tile("Pedidos na empresa", money(total.openOrders), "openOrders")}
          value={money(total.openOrders)}
          hint={`em ${dayMonth(data.referenceDate)}`}
          tone="warning"
          icon={<Package size={15} aria-hidden="true" />}
        />
        <StatTile
          label={tile("Saldo anterior", money(total.previousBalance), "previousBalance")}
          value={money(total.previousBalance)}
          hint={`pedidos até ${previous}`}
          icon={<History size={15} aria-hidden="true" />}
        />
        <StatTile
          label={tile(`Vendas de ${monthName(month)}`, money(total.monthSales), "monthSales")}
          value={money(total.monthSales)}
          hint={`${percent(total.attainedPercent)} do objetivo`}
          tone="success"
          icon={<TrendingUp size={15} aria-hidden="true" />}
        />
      </div>
      <SellersTable data={data} />
    </div>
  );
}
