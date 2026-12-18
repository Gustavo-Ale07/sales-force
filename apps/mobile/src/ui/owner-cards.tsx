import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { OwnerView } from "@salesforce/contracts";
import { goalAttainmentPercent } from "@salesforce/domain";
import { formatCount, titleCase } from "../data/display-format";
import { colors, control, dataColors, fontSize, radius, spacing } from "../theme";
import { FIT_ONE_LINE } from "./fit-text";
import { percentText } from "./goals-screen";
import { Icon, type IconName } from "./icons";
import { ForecastChart } from "./management-outlook";
import { barWidth, monthName, parts, previousMonth, shortMoney, variationText } from "./management-parts";
import { capitalized, changeColor, stateName, type OwnerListKey } from "./owner-list";

/** Summarized value; here zero is a real figure, not a missing one. */
export const ownerMoney = (value: string): string => (/^-?0+(\.0+)?$/.test(value) ? "R$ 0" : shortMoney(value));

export interface CardProps<K extends keyof OwnerView> {
  /** Never `undefined`: a card the server leaves out is not drawn. */
  readonly data: Exclude<OwnerView[K], undefined>;
  readonly onOpen: (list: OwnerListKey) => void;
  readonly onRetry: () => void;
}

const TONES = {
  accent: { color: colors.navy, background: dataColors.track },
  danger: { color: colors.red, background: colors.errorBackground },
  warn: { color: colors.amber, background: colors.amberBackground },
} as const;

function IconChip({ icon, tone }: { icon: IconName; tone: keyof typeof TONES }) {
  return (
    <View style={[styles.chip, { backgroundColor: TONES[tone].background }]}>
      <Icon name={icon} color={TONES[tone].color} size={16} />
    </View>
  );
}

/** A card of the screen. With `action` a touch anywhere on it opens what is behind its number. */
function OwnerCard({ title, icon, tone, action, children }: { title: string; icon: IconName; tone: keyof typeof TONES; action?: { label: string; onPress: () => void }; children: ReactNode }) {
  const body = (
    <>
      <View style={parts.line}>
        <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text>
        <IconChip icon={icon} tone={tone} />
      </View>
      {children}
      {action === undefined ? null : (
        <Pressable style={styles.action} onPress={action.onPress} accessibilityRole="button" accessibilityLabel={action.label}>
          <Text style={styles.actionText}>{action.label}</Text>
          <Icon name="chevronRight" color={colors.navy} size={16} />
        </Pressable>
      )}
    </>
  );
  if (action === undefined) return <View style={[parts.card, styles.card]}>{body}</View>;
  return (
    <Pressable style={[parts.card, styles.card]} onPress={action.onPress} accessible={false}>
      {body}
    </Pressable>
  );
}

/** A block the server could not read: it says so, never a zero in its place. */
export function NoData({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <View style={[parts.card, styles.card]}>
      <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text>
      <Text style={parts.label}>Sem dados agora</Text>
      <Pressable style={parts.retryTarget} onPress={onRetry} accessibilityRole="button" accessibilityLabel={`Tentar de novo: ${title}`}>
        <Text style={parts.retry}>Tentar de novo</Text>
      </Pressable>
    </View>
  );
}

const Headline = ({ children }: { children: ReactNode }) => <Text style={styles.headline} {...FIT_ONE_LINE}>{children}</Text>;
const Sub = ({ children }: { children: ReactNode }) => <Text style={parts.label}>{children}</Text>;

/** Label, optional colour key and value; with `onOpen` the line is its own button. */
function Line({ label, value, dot, onOpen }: { label: string; value: string; dot?: string; onOpen?: () => void }) {
  const content = (
    <>
      {dot === undefined ? null : <View style={[parts.swatch, { backgroundColor: dot }]} />}
      <Text style={styles.lineLabel} numberOfLines={1}>{label}</Text>
      <Text style={parts.rowValue}>{value}</Text>
    </>
  );
  if (onOpen === undefined) return <View style={styles.line}>{content}</View>;
  return (
    <Pressable style={[styles.line, styles.lineButton]} onPress={onOpen} accessibilityRole="button" accessibilityLabel={`${label} ${value}`}>
      {content}
      <Icon name="chevronRight" color={colors.navy} size={16} />
    </Pressable>
  );
}

/** Stacked bar; widths are drawing geometry only. */
function Stack({ label, pieces }: { label: string; pieces: readonly { key: string; value: number; color: string }[] }) {
  return (
    <View style={styles.stack} accessible accessibilityRole="image" accessibilityLabel={label}>
      {pieces.map((piece) => (piece.value > 0 ? <View key={piece.key} style={{ flexGrow: piece.value, flexBasis: 0, minWidth: 2, backgroundColor: piece.color }} /> : null))}
    </View>
  );
}

export function ForecastCard({ data, onOpen, onRetry }: CardProps<"forecast">) {
  const title = "O mês vai fechar bem?";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const outlook = data.outlook;
  if (outlook === null) {
    return (
      <OwnerCard title={title} icon="target" tone="accent">
        <Headline>{ownerMoney(data.invoiced)}</Headline>
        <Sub>{`faturados em ${monthName(data.month)}`}</Sub>
        <Text style={styles.empty}>Sem previsão ainda</Text>
      </OwnerCard>
    );
  }
  const reached = barWidth(goalAttainmentPercent(data.invoiced, data.goal));
  const expected = barWidth(outlook.goalPercent);
  return (
    <OwnerCard title={title} icon="target" tone="accent" action={{ label: "Ver dias", onPress: () => onOpen("days") }}>
      <Text style={styles.expected} {...FIT_ONE_LINE}>{ownerMoney(outlook.expected)}</Text>
      {outlook.low === null || outlook.high === null ? null : <Sub>{`Faixa provável: ${ownerMoney(outlook.low)} a ${ownerMoney(outlook.high)}`}</Sub>}
      {data.goal === null || outlook.goalPercent === null ? null : (
        <>
          <View style={styles.stack}>
            <View style={{ width: `${reached}%`, backgroundColor: dataColors.navy }} />
            <View style={{ width: `${Math.max(0, expected - reached)}%`, backgroundColor: dataColors.navyLight }} />
          </View>
          <Sub>{`${percentText(outlook.goalPercent)} do objetivo de ${ownerMoney(data.goal)}`}</Sub>
        </>
      )}
      <ForecastChart curve={outlook.curve} month={data.month} />
    </OwnerCard>
  );
}

type AttentionKind = NonNullable<OwnerView["attention"]>[number]["kind"];

export function AttentionCard({ data, month, onOpen, onRetry }: CardProps<"attention"> & { readonly month: string }) {
  const title = "Pede atenção hoje";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const rows: Record<AttentionKind, { label: string; detail: string; icon: IconName; tone: keyof typeof TONES; list: OwnerListKey; value: (raw: string) => string }> = {
    sales_below: { label: `Vendas abaixo de ${monthName(previousMonth(month))}`, detail: "Nos mesmos dias trabalhados", icon: "trendingDown", tone: "danger", list: "days", value: (raw) => `${raw.replace("-", "− ")}%` },
    out_of_stock: { label: "Mais vendidos sem estoque", detail: "Entre os 100 principais", icon: "products", tone: "danger", list: "outOfStock", value: (raw) => raw },
    overdue: { label: "Venceu e não foi pago", detail: "Nos últimos 30 dias", icon: "clock", tone: "warn", list: "recentDebtors", value: ownerMoney },
    overdue_customers: { label: "Já deviam ter comprado", detail: "Passaram do ritmo normal", icon: "cart", tone: "warn", list: "overdueBuyers", value: (raw) => raw },
  };
  return (
    <OwnerCard title={title} icon="bell" tone="danger">
      {data.length === 0 ? (
        <Text style={styles.empty}>Nada hoje</Text>
      ) : (
        data.map((item) => {
          const row = rows[item.kind];
          const value = row.value(item.value);
          return (
            <Pressable key={item.kind} style={styles.attention} onPress={() => onOpen(row.list)} accessibilityRole="button" accessibilityLabel={`${row.label} ${value}`}>
              <IconChip icon={row.icon} tone={row.tone} />
              <View style={parts.rowText}>
                <Text style={parts.rowTitle}>{row.label}</Text>
                <Text style={parts.label}>{row.detail}</Text>
              </View>
              <Text style={parts.rowValue}>{value}</Text>
            </Pressable>
          );
        })
      )}
    </OwnerCard>
  );
}

export function ReceivablesCard({ data, onOpen, onRetry }: CardProps<"receivables">) {
  const title = "Estão me pagando?";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const buckets = [
    { key: "over90", label: "Mais de 90 dias", value: data.over90, color: dataColors.bad },
    { key: "from31To90", label: "31 a 90 dias", value: data.from31To90, color: colors.amber },
    { key: "upTo30", label: "Até 30 dias", value: data.upTo30, color: dataColors.warn },
  ];
  return (
    <OwnerCard title={title} icon="receipt" tone="warn" action={{ label: "Ver quem deve", onPress: () => onOpen("debtors") }}>
      <Headline>{`${ownerMoney(data.overdue)} vencidos`}</Headline>
      <Stack label={buckets.map((bucket) => `${bucket.label}: ${ownerMoney(bucket.value)}`).join(", ")} pieces={buckets.map((bucket) => ({ key: bucket.key, value: Number(bucket.value), color: bucket.color }))} />
      {buckets.map((bucket) => (
        <Line key={bucket.key} label={bucket.label} dot={bucket.color} value={ownerMoney(bucket.value)} />
      ))}
      <Line label="A receber em 30 dias" value={ownerMoney(data.next30)} onOpen={() => onOpen("coming")} />
    </OwnerCard>
  );
}

export function CustomersCard({ data, onOpen, onRetry }: CardProps<"customers">) {
  const title = "Os clientes estão ficando?";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const balance = data.entered - data.stopped;
  const groups = [
    { key: "active", label: "Ativos", value: data.active, color: dataColors.good },
    { key: "atRisk", label: "Em risco", value: data.atRisk, color: dataColors.warn },
    { key: "stopped", label: "Parados", value: data.stoppedTotal, color: dataColors.bad },
  ];
  return (
    <OwnerCard title={title} icon="customers" tone="accent" action={{ label: "Ver clientes em risco", onPress: () => onOpen("atRisk") }}>
      <Headline>{`${balance > 0 ? "+ " : balance < 0 ? "− " : ""}${formatCount(Math.abs(balance))} no mês`}</Headline>
      <Sub>{`Entraram ${formatCount(data.entered)}, pararam ${formatCount(data.stopped)}`}</Sub>
      <Line label="Novos" value={formatCount(data.newCustomers)} />
      <Line label="Reativados" value={formatCount(data.reactivated)} />
      <Line label="Pararam no mês" value={formatCount(data.stopped)} />
      <Stack label={groups.map((group) => `${group.label}: ${formatCount(group.value)}`).join(", ")} pieces={groups} />
      {groups.map((group) => (
        <Line key={group.key} label={group.label} dot={group.color} value={formatCount(group.value)} />
      ))}
    </OwnerCard>
  );
}

export function ProductionCard({ data, onOpen, onRetry }: CardProps<"production">) {
  const title = "O que produzir primeiro";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const attention = data.out + data.short;
  return (
    <OwnerCard title={title} icon="products" tone="warn" action={{ label: "Ver produtos", onPress: () => onOpen("production") }}>
      <Headline>{`${formatCount(attention)} de ${formatCount(data.total)}`}</Headline>
      <Sub>mais vendidos em 90 dias</Sub>
      <View style={styles.grid} accessible accessibilityRole="image" accessibilityLabel={`${data.out} sem estoque, ${data.short} acabam em menos de 7 dias, de ${data.total}`}>
        {Array.from({ length: data.total }, (_, index) => (
          <View key={index} style={styles.cell}>
            <View style={[styles.square, { backgroundColor: index < data.out ? dataColors.bad : index < attention ? dataColors.warn : dataColors.track }]} />
          </View>
        ))}
      </View>
      <Line label="Sem estoque" dot={dataColors.bad} value={formatCount(data.out)} />
      <Line label="Acaba em menos de 7 dias" dot={dataColors.warn} value={formatCount(data.short)} />
    </OwnerCard>
  );
}

function Change({ percent }: { percent: string | null }) {
  return <Text style={[parts.rowValue, styles.change, { color: changeColor(percent) }]}>{variationText(percent)}</Text>;
}

export function GrowthCard({ data, onMap, onRetry }: { readonly data: OwnerView["growth"]; readonly onMap: () => void; readonly onRetry: () => void }) {
  const title = "Onde estou crescendo?";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  const first = data.states[0];
  return (
    <OwnerCard title={title} icon="mapPin" tone="accent" {...(first === undefined ? {} : { action: { label: "Abrir o mapa", onPress: onMap } })}>
      {first === undefined ? (
        <Text style={styles.empty}>Nenhuma venda</Text>
      ) : (
        <>
          <View style={parts.line}>
            <Text style={[styles.headline, styles.state]} {...FIT_ONE_LINE}>{stateName(first.uf)}</Text>
            <Change percent={first.changePercent} />
          </View>
          <Sub>{`${capitalized(monthName(data.month))} contra ${monthName(data.previous)}`}</Sub>
          {data.states.map((state) => (
            <View key={state.uf} style={styles.line}>
              <Text style={styles.lineLabel} numberOfLines={1}>{stateName(state.uf)}</Text>
              <Text style={parts.rowValue}>{ownerMoney(state.value)}</Text>
              <Change percent={state.changePercent} />
            </View>
          ))}
        </>
      )}
    </OwnerCard>
  );
}

export function IncompleteCard({ data, onOpen, onRetry }: CardProps<"incomplete">) {
  const title = "Pedidos que saíram incompletos";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  return (
    <OwnerCard title={title} icon="packageX" tone="danger" action={{ label: "Ver produtos que faltaram", onPress: () => onOpen("incomplete") }}>
      <Headline>{data.percent === null ? "Nenhum pedido" : `${data.percent.replace(".", ",")}%`}</Headline>
      <Sub>{`${data.missingOrders} de ${data.invoicedOrders} pedidos de ${monthName(data.month)}`}</Sub>
      <Line label="Faltou, sem IPI" value={ownerMoney(data.value)} />
      <Line label="Fora de linha" value={ownerMoney(data.discontinuedValue)} />
    </OwnerCard>
  );
}

export function GoalGapCard({ data, onOpen, onRetry }: CardProps<"goalGap">) {
  const title = "De onde vem o que falta para a meta";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  return (
    <OwnerCard title={title} icon="flag" tone="accent">
      <Headline>{`${ownerMoney(data.missing)} faltam`}</Headline>
      <Line label="Pedidos abertos" value={ownerMoney(data.openOrders)} onOpen={() => onOpen("openOrders")} />
      <Line label="Orçamentos sem pedido" value={ownerMoney(data.quotes)} onOpen={() => onOpen("quotes")} />
      <Line label="Já deviam ter comprado" value={ownerMoney(data.overdueCustomers)} onOpen={() => onOpen("overdueBuyers")} />
    </OwnerCard>
  );
}

export function DroppedCard({ data, onOpen, onRetry }: CardProps<"dropped">) {
  const title = "Pararam de levar";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  return (
    <OwnerCard title={title} icon="packageMinus" tone="warn" action={{ label: "Ver quem parou", onPress: () => onOpen("dropped") }}>
      <Headline>{formatCount(data.total)}</Headline>
      {data.items.slice(0, 3).map((item, index) => (
        <Line key={`${item.customerCode}-${index}`} label={`${titleCase(item.name)} · ${titleCase(item.group)}`} value={ownerMoney(item.value)} />
      ))}
    </OwnerCard>
  );
}

export function DependencyCard({ data, onOpen, onRetry }: CardProps<"dependency">) {
  const title = "Dependência";
  if (data === null) return <NoData title={title} onRetry={onRetry} />;
  return (
    <OwnerCard title={title} icon="pieChart" tone="accent" action={{ label: "Ver os 10 maiores", onPress: () => onOpen("dependency") }}>
      <Headline>{percentText(data.percent)}</Headline>
      <Sub>da receita nos 10 maiores clientes, 90 dias</Sub>
      <View style={styles.stack}>
        <View style={{ width: `${barWidth(data.percent)}%`, backgroundColor: dataColors.navy }} />
      </View>
    </OwnerCard>
  );
}

const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.sm },
  cardTitle: { flex: 1, fontSize: fontSize.body, color: colors.textMuted },
  chip: { width: 32, height: 32, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  headline: { fontSize: fontSize.headline, lineHeight: 32, fontWeight: "700", color: colors.text },
  expected: { fontSize: 36, lineHeight: 44, fontWeight: "700", color: colors.text },
  state: { flexShrink: 1 },
  empty: { fontSize: fontSize.body, color: colors.textMuted, paddingVertical: spacing.sm },
  action: { minHeight: control.height, flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: spacing.xs },
  actionText: { color: colors.navy, fontWeight: "700", fontSize: fontSize.body },
  line: { flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 24 },
  lineButton: { minHeight: control.height },
  lineLabel: { flex: 1, minWidth: 0, fontSize: fontSize.body, color: colors.textMuted },
  change: { minWidth: 64, textAlign: "right" },
  attention: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm },
  stack: { flexDirection: "row", height: 10, gap: 2, borderRadius: radius.pill, overflow: "hidden", backgroundColor: dataColors.track },
  grid: { flexDirection: "row", flexWrap: "wrap" },
  cell: { width: "5%", aspectRatio: 1, padding: 1.5 },
  square: { flex: 1, borderRadius: 3 },
});
