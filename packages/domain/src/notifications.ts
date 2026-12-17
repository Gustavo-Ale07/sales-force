/**
 * Notificações (RF-NOT-1/2): the content of each event, built ONLY from the fields listed here. Nothing that is
 * cost, margin, price or another user's data can reach a notification (or the push body) because no builder takes
 * such a field (P-20, P-21). The recipient is always decided by the server from the owner of the thing.
 */

import type { DocumentKind } from './document-kind.js';

export const NOTIFICATION_CATEGORIES = ['order', 'customer', 'task', 'owner'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export type NotificationRefType = 'order' | 'customer_registration' | 'task' | 'owner_view';

/** Summarized money of the owner view: "R$ 1,27M", "R$ 533K", "R$ 850". */
export function summarizedMoney(value: string | number): string {
  const amount = Number(value);
  const abs = Math.abs(amount);
  const format = (n: number, digits: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: digits });
  if (abs >= 999_500) return `R$ ${format(amount / 1_000_000, 2)}M`;
  if (abs >= 1_000) return `R$ ${format(amount / 1_000, 0)}K`;
  return `R$ ${format(amount, 0)}`;
}

export interface OwnerAttention {
  readonly kind: 'sales_below' | 'out_of_stock' | 'overdue' | 'overdue_customers';
  readonly value: string;
}

/** One point of attention as a sentence; counts and money only, never a customer. */
export function ownerAttentionSentence(attention: OwnerAttention): string {
  switch (attention.kind) {
    case 'sales_below':
      return `Vendas ${attention.value}% contra o mês anterior`;
    case 'out_of_stock':
      return `${attention.value} mais vendidos sem estoque`;
    case 'overdue':
      return `${summarizedMoney(attention.value)} venceram em 30 dias`;
    case 'overdue_customers':
      return `${attention.value} clientes já deviam ter comprado`;
  }
}

/** The 7h summary of the owner view: last worked day, month forecast and the first point of attention. One per day. */
export function ownerDigestNotification(facts: {
  readonly day: string;
  readonly lastDaySales: string;
  readonly forecast: string | null;
  readonly attention: OwnerAttention | null;
}): NotificationContent {
  const point = facts.attention === null ? null : ownerAttentionSentence(facts.attention);
  const parts = [
    `Último dia: ${summarizedMoney(facts.lastDaySales)}`,
    facts.forecast === null ? null : `Previsão do mês: ${summarizedMoney(facts.forecast)}`,
    point,
  ].filter((part): part is string => part !== null);
  return {
    category: 'owner',
    refType: 'owner_view',
    refId: facts.day,
    title: 'Resumo do dia',
    body: clip(parts.join(' · '), PUSH_BODY_MAX),
    dedupeKey: `owner:${facts.day}`,
  };
}

export interface NotificationContent {
  readonly category: NotificationCategory;
  readonly title: string;
  readonly body: string;
  readonly refType: NotificationRefType;
  readonly refId: string;
  /** Unique per recipient: the same event never creates two notifications (idempotent generation). */
  readonly dedupeKey: string;
}

export const PUSH_TITLE_MAX = 60;
export const PUSH_BODY_MAX = 140;

function clip(text: string, max: number): string {
  const chars = [...text.trim().replace(/\s+/g, ' ')];
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

/**
 * One notification per order STEP change (owner decision 2026-12-03). The event is the target step; the dedupe key is
 * order + target step, so a step is notified at most once per order (received and in_review share `sent`).
 */
export type OrderNotificationEvent =
  | 'sent'
  | 'financial_check'
  | 'in_dispatch'
  | 'in_invoicing'
  | 'invoiced'
  | 'barred'
  | 'send_failed'
  | 'removed';

export const ORDER_NOTIFICATION_BODIES: Readonly<Record<OrderNotificationEvent, string>> = {
  sent: 'Pedido enviado. Agora está em conferência.',
  financial_check: 'Seu pedido passou pela conferência e está na conferência financeira.',
  in_dispatch: 'Seu pedido foi liberado e está na expedição.',
  in_invoicing: 'Seu pedido está no faturamento.',
  invoiced: 'Parabéns! Seu pedido foi faturado.',
  barred: 'A liberação do seu pedido foi reprovada. Abra para ver.',
  send_failed: 'O pedido não foi aceito. Abra para ver o motivo.',
  removed: 'Seu pedido foi excluído no Sankhya.',
};

/** Same sentences for a quotation (owner 2026-12-07): "orçamento" is masculine like "pedido", so only the noun changes. */
export function orderNotificationBody(event: OrderNotificationEvent, kind: DocumentKind): string {
  const body = ORDER_NOTIFICATION_BODIES[event];
  return kind === 'quote' ? body.replace('Pedido', 'Orçamento').replace('pedido', 'orçamento') : body;
}

/** Keys kept compatible with the notifications created before this rule (`invoiced`, `error`), so none is repeated. */
const ORDER_EVENT_KEY: Readonly<Record<OrderNotificationEvent, string>> = {
  sent: 'stage:sent',
  financial_check: 'stage:financial_check',
  in_dispatch: 'stage:in_dispatch',
  in_invoicing: 'stage:in_invoicing',
  invoiced: 'invoiced',
  barred: 'stage:barred',
  send_failed: 'error',
  removed: 'removed',
};

/** Notified event of an ERP stage code; `null` = the stage never notifies (Force-side states, quotation). */
export function orderNotificationEventOfStage(stage: string): OrderNotificationEvent | null {
  switch (stage) {
    case 'received':
    case 'in_review':
      return 'sent';
    case 'financial_check':
    case 'in_dispatch':
    case 'in_invoicing':
    case 'invoiced':
    case 'barred':
      return stage;
    case 'send_error':
      return 'send_failed';
    default:
      return null;
  }
}

export interface OrderNotificationFacts {
  readonly orderId: string;
  /** Draft number shown to the seller; the ERP number when known. */
  readonly draftNumber: number;
  readonly erpNumber: number | null;
  readonly customerName: string;
  readonly event: OrderNotificationEvent;
  /** Quotation or order, from the document's TOP (`documentKindOf`); absent = order. */
  readonly kind?: DocumentKind;
}

export function orderNotification(facts: OrderNotificationFacts): NotificationContent {
  const kind = facts.kind ?? 'order';
  const prefix = `${kind === 'quote' ? 'Orçamento' : 'Pedido'} ${facts.erpNumber ?? facts.draftNumber}`;
  const name = clip(facts.customerName, Math.max(8, PUSH_TITLE_MAX - [...prefix].length - 3));
  return {
    category: 'order',
    refType: 'order',
    refId: facts.orderId,
    title: clip(name === '' ? prefix : `${prefix} · ${name}`, PUSH_TITLE_MAX),
    body: orderNotificationBody(facts.event, kind),
    dedupeKey: `order:${facts.orderId}:${ORDER_EVENT_KEY[facts.event]}`,
  };
}

const SHARE_ORDER_PHRASE = ' enviou um pedido pelo link';

/**
 * The customer sent an order through the share link. Takes the order id and the customer's name only: no price or amount
 * ever reaches this notification. The name is clipped BEFORE the phrase, so the phrase always survives the push limit.
 */
export function shareOrderNotification(facts: { readonly orderId: string; readonly customerName: string }): NotificationContent {
  const name = clip(facts.customerName, PUSH_BODY_MAX - [...SHARE_ORDER_PHRASE].length);
  return {
    category: 'order',
    refType: 'order',
    refId: facts.orderId,
    title: 'Pedido pelo link',
    body: `${name}${SHARE_ORDER_PHRASE}`,
    dedupeKey: `share_order:${facts.orderId}`,
  };
}

export type CustomerNotificationKind ='confirmed' | 'rejected';

export function customerNotification(facts: {
  readonly registrationId: string;
  readonly kind: CustomerNotificationKind;
  readonly customerName: string;
}): NotificationContent {
  const name = clip(facts.customerName, 80);
  const base = { category: 'customer' as const, refType: 'customer_registration' as const, refId: facts.registrationId };
  return facts.kind === 'confirmed'
    ? { ...base, title: 'Cliente confirmado', body: clip(`${name} foi cadastrado no Sankhya.`, PUSH_BODY_MAX), dedupeKey: `customer:${facts.registrationId}:confirmed` }
    : { ...base, title: 'Cliente recusado', body: clip(`${name} foi recusado pelo Sankhya.`, PUSH_BODY_MAX), dedupeKey: `customer:${facts.registrationId}:rejected` };
}

export function taskReminderNotification(facts: { readonly taskId: string; readonly title: string; readonly dueAt: Date }): NotificationContent {
  return {
    category: 'task',
    refType: 'task',
    refId: facts.taskId,
    title: 'Tarefa a vencer',
    body: clip(facts.title, PUSH_BODY_MAX),
    dedupeKey: `task:${facts.taskId}:reminder:${facts.dueAt.toISOString()}`,
  };
}

/** The push shows exactly the stored title and body, clipped; it never carries more than the notification row. */
export function pushMessageOf(content: { readonly title: string; readonly body: string }): { readonly title: string; readonly body: string } {
  return { title: clip(content.title, PUSH_TITLE_MAX), body: clip(content.body, PUSH_BODY_MAX) };
}

/** Expo push tokens look like `ExponentPushToken[...]` / `ExpoPushToken[...]`. */
export function isExpoPushToken(value: string): boolean {
  return /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{8,}\]$/.test(value);
}
