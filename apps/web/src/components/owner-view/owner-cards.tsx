import { goalAttainmentPercent } from "@salesforce/domain";
import { Card, cn, EmptyState, titleCase } from "@salesforce/ui";
import {
  Bell,
  ChevronRight,
  Clock,
  Flag,
  MapPin,
  Package,
  PackageMinus,
  PackageX,
  PieChart,
  Receipt,
  ShoppingCart,
  Target,
  TrendingDown,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { barWidth, monthName, percent, previousMonthName } from "../../lib/management";
import { ownerMoney, type OwnerView } from "../../lib/owner-view";
import { ForecastChart } from "../management/outlook-cards";
import { NoData } from "../management/no-data";
import { PercentDelta } from "../management/pieces";
import { count } from "../management/portfolio-pieces";
import { stateName, type OwnerListKey } from "./owner-lists";

type Block<K extends keyof OwnerView> = NonNullable<OwnerView[K]>;

export interface CardProps<K extends keyof OwnerView> {
  data: OwnerView[K];
  onOpen: (list: OwnerListKey) => void;
  onRetry: () => void;
  retrying: boolean;
}

const TONES = {
  accent: "bg-accent-weak text-accent",
  danger: "bg-danger-bg text-danger",
  warn: "bg-warn-bg text-warn",
} as const;

function IconChip({ icon: Icon, tone }: { icon: LucideIcon; tone: keyof typeof TONES }) {
  return (
    <span aria-hidden="true" className={cn("flex size-8 shrink-0 items-center justify-center rounded-full", TONES[tone])}>
      <Icon size={16} strokeWidth={1.75} />
    </span>
  );
}

/** A card of the screen. With `action` the whole card opens what is behind its number; inner controls sit above that hit area. */
function OwnerCard({
  title,
  icon,
  tone,
  action,
  children,
}: {
  title: string;
  icon: LucideIcon;
  tone: keyof typeof TONES;
  action?: { label: string; onClick: () => void };
  children: ReactNode;
}) {
  return (
    <Card aria-label={title} className="relative flex min-w-0 flex-col gap-3 p-5">
      <div className="flex items-center gap-3">
        <h2 className="m-0 flex-1 text-sm font-medium text-fg-muted">{title}</h2>
        <IconChip icon={icon} tone={tone} />
      </div>
      {children}
      {action ? (
        <button
          type="button"
          onClick={action.onClick}
          className="mt-auto inline-flex cursor-pointer items-center gap-1 self-start pt-1 text-sm font-semibold text-accent after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-accent"
        >
          {action.label}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      ) : null}
    </Card>
  );
}

const Headline = ({ children }: { children: ReactNode }) => (
  <p className="m-0 text-[26px] font-semibold leading-[34px] tracking-[-0.02em] tabular-nums">{children}</p>
);
const Sub = ({ children }: { children: ReactNode }) => <p className="m-0 -mt-2 text-sm text-fg-muted">{children}</p>;

/** Label, optional colour key and value; with `onOpen` the line is its own button. */
function Line({ label, value, dot, onOpen }: { label: string; value: ReactNode; dot?: string; onOpen?: () => void }) {
  const content = (
    <>
      {dot ? <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", dot)} /> : null}
      <span className="min-w-0 flex-1 text-left text-fg-muted">{label}</span>
      <span className="whitespace-nowrap font-semibold tabular-nums">{value}</span>
    </>
  );
  return (
    <li>
      {onOpen ? (
        <button type="button" aria-haspopup="dialog" onClick={onOpen} className="relative z-[2] flex w-full cursor-pointer items-center gap-2 py-1 hover:underline">
          {content}
        </button>
      ) : (
        <span className="flex items-center gap-2 py-1">{content}</span>
      )}
    </li>
  );
}
const Lines = ({ children }: { children: ReactNode }) => <ul className="m-0 flex list-none flex-col p-0 text-sm">{children}</ul>;

/** Stacked bar; widths are drawing geometry only. */
function Stack({ label, parts }: { label: string; parts: { key: string; value: number; colour: string }[] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div role="img" aria-label={label} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-data-track">
      {parts.map((part) => (part.value > 0 ? <span key={part.key} className={cn("h-full min-w-0.5", part.colour)} style={{ width: `${(part.value / total) * 100}%` }} /> : null))}
    </div>
  );
}

export function ForecastCard({ data, onOpen, onRetry, retrying }: CardProps<"forecast">) {
  const title = "O mês vai fechar bem?";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const forecast: Block<"forecast"> = data;
  const outlook = forecast.outlook;
  if (outlook === null) {
    return (
      <OwnerCard title={title} icon={Target} tone="accent">
        <Headline>{ownerMoney(forecast.invoiced)}</Headline>
        <Sub>faturados em {monthName(forecast.month)}</Sub>
        <EmptyState compact title="Sem previsão ainda" />
      </OwnerCard>
    );
  }
  const reached = barWidth(goalAttainmentPercent(forecast.invoiced, forecast.goal));
  const expected = barWidth(outlook.goalPercent);
  return (
    <OwnerCard title={title} icon={Target} tone="accent" action={{ label: "Ver dias", onClick: () => onOpen("days") }}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <span className="whitespace-nowrap text-[40px] font-semibold leading-[44px] tracking-[-0.02em] tabular-nums">{ownerMoney(outlook.expected)}</span>
        {outlook.low === null || outlook.high === null ? null : (
          <span className="text-sm text-fg-muted tabular-nums">{`Faixa provável: ${ownerMoney(outlook.low)} a ${ownerMoney(outlook.high)}`}</span>
        )}
      </div>
      {forecast.goal === null || outlook.goalPercent === null ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <div aria-hidden="true" className="flex h-2.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-data-track">
            <span className="h-full bg-accent" style={{ width: `${reached}%` }} />
            <span className="h-full bg-accent/40" style={{ width: `${Math.max(0, expected - reached)}%` }} />
          </div>
          <span className="text-sm text-fg-muted tabular-nums">{`${percent(outlook.goalPercent)} do objetivo de ${ownerMoney(forecast.goal)}`}</span>
        </div>
      )}
      <div className="relative z-[2] flex flex-col gap-2">
        <ForecastChart curve={outlook.curve} month={forecast.month} />
      </div>
    </OwnerCard>
  );
}

export function AttentionCard({ data, month, onOpen, onRetry, retrying }: CardProps<"attention"> & { month: string }) {
  const title = "Pede atenção hoje";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const rows: Record<Block<"attention">[number]["kind"], { label: string; detail: string; icon: LucideIcon; tone: keyof typeof TONES; list: OwnerListKey; value: (raw: string) => string }> = {
    sales_below: {
      label: `Vendas abaixo de ${previousMonthName(month)}`,
      detail: "Nos mesmos dias trabalhados",
      icon: TrendingDown,
      tone: "danger",
      list: "days",
      value: (raw) => `${raw.replace("-", "− ")}%`,
    },
    out_of_stock: { label: "Mais vendidos sem estoque", detail: "Entre os 100 principais", icon: Package, tone: "danger", list: "outOfStock", value: (raw) => raw },
    overdue: { label: "Venceu e não foi pago", detail: "Nos últimos 30 dias", icon: Clock, tone: "warn", list: "recentDebtors", value: ownerMoney },
    overdue_customers: { label: "Já deviam ter comprado", detail: "Passaram do ritmo normal", icon: ShoppingCart, tone: "warn", list: "overdueBuyers", value: (raw) => raw },
  };
  return (
    <OwnerCard title={title} icon={Bell} tone="danger">
      {data.length === 0 ? (
        <EmptyState compact title="Nada hoje" />
      ) : (
        <ul className="m-0 flex list-none flex-col divide-y divide-line p-0">
          {data.map((item) => {
            const row = rows[item.kind];
            return (
              <li key={item.kind}>
                <button type="button" aria-haspopup="dialog" onClick={() => onOpen(row.list)} className="flex w-full cursor-pointer items-center gap-3 py-3 text-left hover:bg-surface-2">
                  <IconChip icon={row.icon} tone={row.tone} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold">{row.label}</span>
                    <span className="block text-xs text-fg-muted">{row.detail}</span>
                  </span>
                  <span className="whitespace-nowrap font-semibold tabular-nums">{row.value(item.value)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </OwnerCard>
  );
}

export function ReceivablesCard({ data, onOpen, onRetry, retrying }: CardProps<"receivables">) {
  const title = "Estão me pagando?";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const buckets = [
    { key: "over90", label: "Mais de 90 dias", value: data.over90, colour: "bg-danger" },
    { key: "from31To90", label: "31 a 90 dias", value: data.from31To90, colour: "bg-warn" },
    { key: "upTo30", label: "Até 30 dias", value: data.upTo30, colour: "bg-data-warn" },
  ];
  return (
    <OwnerCard title={title} icon={Receipt} tone="warn" action={{ label: "Ver quem deve", onClick: () => onOpen("debtors") }}>
      <Headline>{`${ownerMoney(data.overdue)} vencidos`}</Headline>
      <Stack
        label={buckets.map((bucket) => `${bucket.label}: ${ownerMoney(bucket.value)}`).join(", ")}
        parts={buckets.map((bucket) => ({ key: bucket.key, value: Number(bucket.value), colour: bucket.colour }))}
      />
      <Lines>
        {buckets.map((bucket) => (
          <Line key={bucket.key} label={bucket.label} dot={bucket.colour} value={ownerMoney(bucket.value)} />
        ))}
        <Line label="A receber em 30 dias" value={ownerMoney(data.next30)} onOpen={() => onOpen("coming")} />
      </Lines>
    </OwnerCard>
  );
}

export function CustomersCard({ data, onOpen, onRetry, retrying }: CardProps<"customers">) {
  const title = "Os clientes estão ficando?";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const balance = data.entered - data.stopped;
  const groups = [
    { key: "active", label: "Ativos", value: data.active, colour: "bg-ok" },
    { key: "atRisk", label: "Em risco", value: data.atRisk, colour: "bg-data-warn" },
    { key: "stopped", label: "Parados", value: data.stoppedTotal, colour: "bg-danger" },
  ];
  return (
    <OwnerCard title={title} icon={Users} tone="accent" action={{ label: "Ver clientes em risco", onClick: () => onOpen("atRisk") }}>
      <Headline>{`${balance > 0 ? "+ " : balance < 0 ? "− " : ""}${count(Math.abs(balance))} no mês`}</Headline>
      <Sub>{`Entraram ${count(data.entered)}, pararam ${count(data.stopped)}`}</Sub>
      <Stack label={groups.map((group) => `${group.label}: ${count(group.value)}`).join(", ")} parts={groups} />
      <Lines>
        {groups.map((group) => (
          <Line key={group.key} label={group.label} dot={group.colour} value={count(group.value)} />
        ))}
      </Lines>
    </OwnerCard>
  );
}

export function ProductionCard({ data, onOpen, onRetry, retrying }: CardProps<"production">) {
  const title = "O que produzir primeiro";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const attention = data.out + data.short;
  return (
    <OwnerCard title={title} icon={Package} tone="warn" action={{ label: "Ver produtos", onClick: () => onOpen("production") }}>
      <Headline>{`${count(attention)} de ${count(data.total)}`}</Headline>
      <Sub>mais vendidos em 90 dias</Sub>
      <div role="img" aria-label={`${data.out} sem estoque, ${data.short} acabam em menos de 7 dias, de ${data.total}`} className="grid gap-1 [grid-template-columns:repeat(20,minmax(0,1fr))] sm:[grid-template-columns:repeat(25,minmax(0,1fr))]">
        {Array.from({ length: data.total }, (_, index) => (
          <span key={index} className={cn("aspect-square rounded-[3px]", index < data.out ? "bg-danger" : index < attention ? "bg-data-warn" : "bg-ok-bg")} />
        ))}
      </div>
      <Lines>
        <Line label="Sem estoque" dot="bg-danger" value={count(data.out)} />
        <Line label="Acaba em menos de 7 dias" dot="bg-data-warn" value={count(data.short)} />
      </Lines>
    </OwnerCard>
  );
}

export function GrowthCard({ data, onMap, onRetry, retrying }: Omit<CardProps<"growth">, "onOpen"> & { onMap: () => void }) {
  const title = "Onde estou crescendo?";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  const first = data.states[0];
  return (
    <OwnerCard title={title} icon={MapPin} tone="accent" action={first ? { label: "Abrir o mapa", onClick: onMap } : undefined}>
      {first === undefined ? (
        <EmptyState compact title="Nenhuma venda" />
      ) : (
        <>
          <Headline>
            <span className="inline-flex flex-wrap items-center gap-2">
              {stateName(first.uf)}
              <PercentDelta value={first.changePercent} />
            </span>
          </Headline>
          <Sub>{`${titleCase(monthName(data.month))} contra ${monthName(data.previous)}`}</Sub>
          <ul className="m-0 flex list-none flex-col divide-y divide-line p-0 text-sm">
            {data.states.map((state) => (
              <li key={state.uf} className="grid grid-cols-[minmax(0,1fr)_auto_80px] items-center gap-3 py-1.5">
                <span>{stateName(state.uf)}</span>
                <span className="font-semibold tabular-nums">{ownerMoney(state.value)}</span>
                <span className="text-right">
                  <PercentDelta value={state.changePercent} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </OwnerCard>
  );
}

export function LostCard({ data, onOpen, onRetry, retrying }: CardProps<"lost">) {
  const title = "Dava para ter vendido mais";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  return (
    <OwnerCard title={title} icon={PackageX} tone="danger" action={{ label: "Ver produtos perdidos", onClick: () => onOpen("lost") }}>
      <Headline>{ownerMoney(data.total)}</Headline>
      <Sub>{`em ${monthName(data.month)}`}</Sub>
      <Lines>
        <Line label="Ainda fabricados" value={ownerMoney(data.stillMade)} />
        <Line label="Fora de linha" value={ownerMoney(data.discontinued)} />
        <Line label="Não faturado" value={ownerMoney(data.notInvoiced)} />
        <Line label="Retirado antes de faturar" value={ownerMoney(data.removedBeforeInvoice)} />
      </Lines>
      {data.products.length === 0 ? null : (
        <ul aria-label="Produtos que mais pesaram" className="m-0 flex list-none flex-col border-t border-line p-0 pt-2 text-sm">
          {data.products.slice(0, 3).map((product) => (
            <li key={product.productCode} className="flex gap-3 py-0.5">
              <span className="min-w-0 flex-1 truncate">{titleCase(product.name)}</span>
              <span className="font-semibold tabular-nums">{ownerMoney(product.value)}</span>
            </li>
          ))}
        </ul>
      )}
    </OwnerCard>
  );
}

export function GoalGapCard({ data, onOpen, onRetry, retrying }: CardProps<"goalGap">) {
  const title = "De onde vem o que falta para a meta";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  return (
    <OwnerCard title={title} icon={Flag} tone="accent">
      <Headline>{`${ownerMoney(data.missing)} faltam`}</Headline>
      <Lines>
        <Line label="Pedidos abertos" value={ownerMoney(data.openOrders)} onOpen={() => onOpen("openOrders")} />
        <Line label="Orçamentos sem pedido" value={ownerMoney(data.quotes)} onOpen={() => onOpen("quotes")} />
        <Line label="Já deviam ter comprado" value={ownerMoney(data.overdueCustomers)} onOpen={() => onOpen("overdueBuyers")} />
      </Lines>
    </OwnerCard>
  );
}

export function DroppedCard({ data, onOpen, onRetry, retrying }: CardProps<"dropped">) {
  const title = "Pararam de levar";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  return (
    <OwnerCard title={title} icon={PackageMinus} tone="warn" action={{ label: "Ver quem parou", onClick: () => onOpen("dropped") }}>
      <Headline>{count(data.total)}</Headline>
      <ul className="m-0 flex list-none flex-col p-0 text-sm">
        {data.items.slice(0, 3).map((item, index) => (
          <li key={`${item.customerCode}-${index}`} className="flex gap-3 py-0.5">
            <span className="min-w-0 flex-1 truncate">{`${titleCase(item.name)} · ${titleCase(item.group)}`}</span>
            <span className="font-semibold tabular-nums">{ownerMoney(item.value)}</span>
          </li>
        ))}
      </ul>
    </OwnerCard>
  );
}

export function DependencyCard({ data, onOpen, onRetry, retrying }: CardProps<"dependency">) {
  const title = "Dependência";
  if (data === null) return <NoData title={title} onRetry={onRetry} retrying={retrying} />;
  return (
    <OwnerCard title={title} icon={PieChart} tone="accent" action={{ label: "Ver os 10 maiores", onClick: () => onOpen("dependency") }}>
      <Headline>{percent(data.percent)}</Headline>
      <Sub>da receita nos 10 maiores clientes, 90 dias</Sub>
      <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-data-track">
        <span className="block h-full bg-accent" style={{ width: `${barWidth(data.percent)}%` }} />
      </div>
    </OwnerCard>
  );
}
