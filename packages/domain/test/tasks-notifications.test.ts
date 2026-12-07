import { describe, expect, it } from 'vitest';
import {
  cancelTransition,
  canViewTask,
  completeTransition,
  customerNotification,
  isExpoPushToken,
  isReminderDue,
  normalizeTaskInput,
  ORDER_NOTIFICATION_BODIES,
  orderNotification,
  orderNotificationEventOfStage,
  pushMessageOf,
  reminderAt,
  taskReminderNotification,
} from '../src/index.js';

const base = { type: 'call', title: '  Ligar para o cliente ', description: null, dueAt: '2026-12-01T13:00:00.000Z', reminderLeadMinutes: 30 };

describe('normalizeTaskInput', () => {
  it('trims and accepts a valid task', () => {
    const r = normalizeTaskInput(base);
    expect(r.ok && r.value.title).toBe('Ligar para o cliente');
  });
  it('reports every problem', () => {
    const r = normalizeTaskInput({ ...base, type: 'x', title: ' ', dueAt: 'nope', reminderLeadMinutes: 7 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toEqual(['type_invalid', 'title_empty', 'due_at_invalid', 'reminder_invalid']);
  });
  it('blank description becomes null', () => {
    const r = normalizeTaskInput({ ...base, description: '   ' });
    expect(r.ok && r.value.description).toBeNull();
  });
});

describe('visibility', () => {
  const task = { assigneeAccountId: 'a1' };
  it('seller sees only own', () => {
    expect(canViewTask({ role: 'seller', accountId: 'a1' }, task)).toBe(true);
    expect(canViewTask({ role: 'seller', accountId: 'a2' }, task)).toBe(false);
  });
  it('manager and admin see all; technical and operations none', () => {
    expect(canViewTask({ role: 'manager', accountId: 'm' }, task)).toBe(true);
    expect(canViewTask({ role: 'admin', accountId: 'm' }, task)).toBe(true);
    expect(canViewTask({ role: 'technical', accountId: 'a1' }, task)).toBe(false);
    expect(canViewTask({ role: 'operations', accountId: 'a1' }, task)).toBe(false);
  });
});

describe('transitions', () => {
  it('complete is idempotent and refuses cancelled', () => {
    expect(completeTransition('pending')).toEqual({ ok: true, value: 'completed' });
    expect(completeTransition('completed')).toEqual({ ok: true, value: 'unchanged' });
    expect(completeTransition('cancelled').ok).toBe(false);
    expect(cancelTransition('completed').ok).toBe(false);
    expect(cancelTransition('cancelled')).toEqual({ ok: true, value: 'unchanged' });
  });
});

describe('reminders', () => {
  const due = new Date('2026-12-01T13:00:00.000Z');
  const task = { status: 'pending' as const, dueAt: due, reminderLeadMinutes: 30, remindedAt: null };
  it('fires from lead time until stale', () => {
    expect(reminderAt(due, 30)?.toISOString()).toBe('2026-12-01T12:30:00.000Z');
    expect(isReminderDue(task, new Date('2026-12-01T12:29:59Z'))).toBe(false);
    expect(isReminderDue(task, new Date('2026-12-01T12:30:00Z'))).toBe(true);
    expect(isReminderDue(task, new Date('2026-12-02T12:31:00Z'))).toBe(false);
  });
  it('never for done, already reminded or no reminder', () => {
    const now = new Date('2026-12-01T12:40:00Z');
    expect(isReminderDue({ ...task, status: 'completed' }, now)).toBe(false);
    expect(isReminderDue({ ...task, remindedAt: now }, now)).toBe(false);
    expect(isReminderDue({ ...task, reminderLeadMinutes: null }, now)).toBe(false);
  });
});

describe('notification content', () => {
  it('order events have stable dedupe keys and no money fields', () => {
    const e = orderNotification({ orderId: 'o1', draftNumber: 7, erpNumber: 900, customerName: 'ACME LTDA', event: 'send_failed' });
    expect(e.dedupeKey).toBe('order:o1:error');
    expect(e.title).toBe('Pedido 900 · ACME LTDA');
    expect(e.body).toBe('O pedido não foi aceito. Abra para ver o motivo.');
    const s = orderNotification({ orderId: 'o1', draftNumber: 7, erpNumber: null, customerName: 'X'.repeat(120), event: 'in_dispatch' });
    expect(s.dedupeKey).toBe('order:o1:stage:in_dispatch');
    expect(s.title.startsWith('Pedido 7 · ')).toBe(true);
    expect([...s.title].length).toBeLessThanOrEqual(60);
    expect(s.body).toBe('Seu pedido foi liberado e está na expedição.');
    expect(JSON.stringify([e, s])).not.toMatch(/custo|margem|R\$/i);
  });
  it('maps ERP stages to one notified event; received and in_review share the key; quotation and Force states never notify', () => {
    expect(orderNotificationEventOfStage('received')).toBe('sent');
    expect(orderNotificationEventOfStage('in_review')).toBe('sent');
    expect(orderNotificationEventOfStage('financial_check')).toBe('financial_check');
    expect(orderNotificationEventOfStage('barred')).toBe('barred');
    expect(orderNotificationEventOfStage('send_error')).toBe('send_failed');
    expect(orderNotificationEventOfStage('quotation')).toBeNull();
    expect(orderNotificationEventOfStage('sent_to_force')).toBeNull();
    expect(ORDER_NOTIFICATION_BODIES.invoiced).toBe('Parabéns! Seu pedido foi faturado.');
  });
  it('a quotation is called orçamento in the title and in every body', () => {
    const base = { orderId: 'o1', draftNumber: 7, erpNumber: 16638, customerName: 'ACME', kind: 'quote' as const };
    const removed = orderNotification({ ...base, event: 'removed' });
    expect(removed.title).toBe('Orçamento 16638 · ACME');
    expect(removed.body).toBe('Seu orçamento foi excluído no Sankhya.');
    expect(orderNotification({ ...base, event: 'sent' }).body).toBe('Orçamento enviado. Agora está em conferência.');
    for (const event of Object.keys(ORDER_NOTIFICATION_BODIES) as (keyof typeof ORDER_NOTIFICATION_BODIES)[]) {
      expect(orderNotification({ ...base, event }).body).not.toMatch(/pedido/i);
    }
    expect(orderNotification({ ...base, kind: 'order', event: 'removed' }).body).toBe('Seu pedido foi excluído no Sankhya.');
  });
  it('customer and task content', () => {
    expect(customerNotification({ registrationId: 'r', kind: 'rejected', customerName: 'ACME' }).title).toBe('Cliente recusado');
    const t = taskReminderNotification({ taskId: 't', title: 'Visita', dueAt: new Date('2026-12-01T13:00:00Z') });
    expect(t.dedupeKey).toBe('task:t:reminder:2026-12-01T13:00:00.000Z');
  });
  it('push message is clipped; token format', () => {
    expect(pushMessageOf({ title: 'a'.repeat(200), body: 'b'.repeat(500) }).body.length).toBeLessThanOrEqual(140);
    expect(isExpoPushToken('ExponentPushToken[abcdefgh12345]')).toBe(true);
    expect(isExpoPushToken('https://evil')).toBe(false);
  });
});
