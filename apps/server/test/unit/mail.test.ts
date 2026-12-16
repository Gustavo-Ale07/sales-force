import { describe, expect, it } from 'vitest';
import { parseMailSettings } from '../../src/config/mail-env.js';
import { planDelivery } from '../../src/mail/delivery-plan.js';
import { classifyMailFailure, mailBackoffSeconds, MAX_MAIL_ATTEMPTS } from '../../src/mail/mail-errors.js';
import { isValidMailAddress, parseRecipients } from '../../src/mail/recipients.js';
import { renderButton } from '../../src/mail/templates/layout.js';
import { renderOrderConfirmed } from '../../src/mail/templates/order-confirmed.js';
import { renderOrderInvoiced } from '../../src/mail/templates/order-invoiced.js';
import { renderOrderReceived } from '../../src/mail/templates/order-received.js';

const COMPANY = 'Empresa Teste – Pedidos';
const FORBIDDEN = /CNPJ|CPF|custo|margem|desconto|endereço de entrega/i;

describe('recipients', () => {
  it('accepts plain addresses and refuses the strange ones', () => {
    for (const ok of ['a@b.co', 'compras.setor+x@empresa.com.br', 'x_y@sub.dominio.example']) expect(isValidMailAddress(ok), ok).toBe(true);
    for (const bad of ['', 'a@localhost', '@b.com', 'a@@b.com', 'a b@x.com', '"a"@b.com', 'a@-b.example', '.a@b.com', 'a.@b.com', 'a@b.com1', 'a@[10.0.0.1]', `${'x'.repeat(65)}@b.com`]) {
      expect(isValidMailAddress(bad), bad).toBe(false);
    }
  });

  it('splits on ; , and spaces, keeps the valid ones, lower-cased, de-duplicated, at most three', () => {
    expect(parseRecipients('A@x.com; b@x.com, a@X.com  c@x.com\nd@x.com')).toEqual(['a@x.com', 'b@x.com', 'c@x.com']);
    expect(parseRecipients('lixo; ;; nome <a@x.com>')).toEqual([]);
    expect(parseRecipients(null)).toEqual([]);
    expect(parseRecipients('   ')).toEqual([]);
  });
});

describe('failure classification and backoff', () => {
  it('classifies what the transport throws', () => {
    expect(classifyMailFailure({ responseCode: 451, code: 'EPROTOCOL' })).toEqual({ kind: 'transient', errorClass: 'smtp_4xx' });
    expect(classifyMailFailure({ code: 'ECONNECTION' })).toEqual({ kind: 'transient', errorClass: 'connection' });
    expect(classifyMailFailure({ code: 'EDNS' })).toEqual({ kind: 'transient', errorClass: 'connection' });
    expect(classifyMailFailure({ code: 'EAUTH', responseCode: 535 })).toEqual({ kind: 'transient', errorClass: 'smtp_auth' });
    expect(classifyMailFailure({ code: 'EENVELOPE', responseCode: 550 })).toEqual({ kind: 'permanent', errorClass: 'recipient_refused' });
    expect(classifyMailFailure({ responseCode: 554 })).toEqual({ kind: 'permanent', errorClass: 'smtp_5xx' });
    // The server may already have the message: never repeated automatically.
    expect(classifyMailFailure({ code: 'ETIMEDOUT', command: 'DATA' })).toEqual({ kind: 'unknown', errorClass: 'unknown' });
    expect(classifyMailFailure(new Error('x'))).toEqual({ kind: 'unknown', errorClass: 'unknown' });
    expect(classifyMailFailure(null)).toEqual({ kind: 'unknown', errorClass: 'unknown' });
  });

  it('backs off exponentially from one minute up to one hour; 8 attempts at most', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(mailBackoffSeconds)).toEqual([60, 120, 240, 480, 960, 1920, 3600, 3600]);
    expect(MAX_MAIL_ATTEMPTS).toBe(8);
  });
});

describe('staging redirect', () => {
  it('without redirect: the real recipients and the representative as Reply-To', () => {
    expect(planDelivery({ recipients: ['a@x.com'], replyTo: 'rep@x.com', redirectAllTo: null })).toEqual({ to: ['a@x.com'], replyTo: 'rep@x.com', subjectPrefix: '', notice: null });
  });

  it('with redirect: one internal address, marked subject, count of hidden addresses, no Reply-To', () => {
    const plan = planDelivery({ recipients: ['a@x.com', 'b@x.com'], replyTo: 'rep@x.com', redirectAllTo: 'qa@example.com' });
    expect(plan).toEqual({ to: ['qa@example.com'], replyTo: null, subjectPrefix: '[STAGING] ', notice: 'Destinatário original: 2 endereço(s) ocultado(s)' });
    expect(JSON.stringify(plan)).not.toContain('a@x.com');
  });
});

describe('environment', () => {
  const base = {
    MAIL_SMTP_HOST: 'smtp.example.com',
    MAIL_SMTP_PORT: '587',
    MAIL_SMTP_SECURITY: 'starttls',
    MAIL_SMTP_USER: 'u',
    MAIL_SMTP_PASSWORD: 'p',
    MAIL_FROM_NAME: 'Empresa Teste',
    MAIL_FROM_ADDRESS: 'pedidos@example.com',
    MAIL_PUBLIC_ORIGIN: 'https://force.example.com',
    SF_DEPLOY_ENVIRONMENT: 'development',
  };

  it('an unnamed environment or cleartext SMTP is refused where real customers can be reached', () => {
    const { SF_DEPLOY_ENVIRONMENT: _ignored, ...unnamed } = base;
    expect(parseMailSettings(unnamed).settings).toBeNull();
    expect(parseMailSettings(unnamed).problems[0]).toContain('SF_DEPLOY_ENVIRONMENT');
    const cleartext = parseMailSettings({ ...base, SF_DEPLOY_ENVIRONMENT: 'production', MAIL_SMTP_SECURITY: 'none' });
    expect(cleartext.settings).toBeNull();
    expect(cleartext.problems[0]).toContain('MAIL_SMTP_SECURITY');
    expect(parseMailSettings({ ...base, MAIL_SMTP_SECURITY: 'none' }).problems).toEqual([]);
  });

  it('no SMTP host = e-mail OFF, no problem', () => {
    expect(parseMailSettings({})).toEqual({ settings: null, problems: [] });
    expect(parseMailSettings({ MAIL_SMTP_HOST: '' })).toEqual({ settings: null, problems: [] });
  });

  it('a complete configuration parses; a missing piece is a clear problem naming the variable only', () => {
    expect(parseMailSettings(base).settings).toMatchObject({ fromAddress: 'pedidos@example.com', publicOrigin: 'https://force.example.com', redirectAllTo: null, smtp: { port: 587, security: 'starttls', name: 'force.example.com' } });
    // The automatic order e-mails have their own switch, OFF by default.
    expect(parseMailSettings(base).settings?.orderStatusEnabled).toBe(false);
    expect(parseMailSettings({ ...base, MAIL_ORDER_STATUS_ENABLED: 'true' }).settings?.orderStatusEnabled).toBe(true);
    const missing = parseMailSettings({ MAIL_SMTP_HOST: 'smtp.example.com', SF_DEPLOY_ENVIRONMENT: 'development' });
    expect(missing.settings).toBeNull();
    expect(missing.problems.map((p) => p.split(':')[0]).sort()).toEqual(['MAIL_FROM_ADDRESS', 'MAIL_FROM_NAME', 'MAIL_PUBLIC_ORIGIN', 'MAIL_SMTP_PASSWORD', 'MAIL_SMTP_USER']);
    expect(parseMailSettings({ ...base, MAIL_SMTP_PASSWORD: 'p' }).problems.join()).not.toContain('"p"');
    expect(parseMailSettings({ ...base, MAIL_PUBLIC_ORIGIN: 'https://force.example.com/app' }).problems).toHaveLength(1);
    expect(parseMailSettings({ ...base, MAIL_SMTP_SECURITY: 'ssl' }).problems).toHaveLength(1);
  });

  it('staging requires the redirect when SMTP is configured (the criterion of every staging gate: SF_DEPLOY_ENVIRONMENT)', () => {
    const refused = parseMailSettings({ ...base, SF_DEPLOY_ENVIRONMENT: 'staging' });
    expect(refused.settings).toBeNull();
    expect(refused.problems[0]).toContain('MAIL_REDIRECT_ALL_TO');
    expect(parseMailSettings({ ...base, SF_DEPLOY_ENVIRONMENT: 'staging', MAIL_REDIRECT_ALL_TO: 'Qa@Example.com' }).settings?.redirectAllTo).toBe('qa@example.com');
    expect(parseMailSettings({ ...base, SF_DEPLOY_ENVIRONMENT: 'production' }).problems).toEqual([]);
    // Staging with no SMTP at all is simply off.
    expect(parseMailSettings({ SF_DEPLOY_ENVIRONMENT: 'staging' })).toEqual({ settings: null, problems: [] });
  });
});

describe('templates', () => {
  it('received: subject, summary, partial total, no forbidden data', () => {
    const mail = renderOrderReceived({ companyName: COMPANY, customerName: 'Cliente <Teste>', createdAt: '2026-12-10T15:00:00Z', itemCount: 3, total: '1234.5', isPartial: false, hasAttachment: false, notice: null });
    expect(mail.subject).toBe('Recebemos seu pedido');
    expect(mail.html).toContain('R$ 1.234,50');
    expect(mail.html).toContain('10/12/2026');
    expect(mail.html).toContain('3 itens');
    expect(mail.html).toContain('Cliente &lt;Teste&gt;');
    expect(mail.html).not.toContain('<Teste>');
    expect(mail.html).toContain('conferir');
    expect(mail.html).not.toContain('anexo');
    expect(mail.html + mail.text).not.toMatch(FORBIDDEN);
    const partial = renderOrderReceived({ companyName: COMPANY, customerName: 'C', createdAt: '2026-12-10T15:00:00Z', itemCount: 1, total: '10', isPartial: true, hasAttachment: true, notice: null });
    expect(partial.html).toContain('Total parcial');
    expect(partial.text).toContain('Total parcial: R$ 10,00');
    expect(partial.html).toContain('anexo');
  });

  it('confirmed: the code in evidence, the button with the code in the link, the lookup page', () => {
    const mail = renderOrderConfirmed({
      companyName: COMPANY,
      customerName: 'C',
      orderNumber: 2501,
      trackingCode: 'PLC-7K4M2Q',
      trackUrl: 'https://force.example.com/acompanhar/PLC-7K4M2Q',
      lookupUrl: 'https://force.example.com/acompanhar',
      hasAttachment: false,
      notice: null,
    });
    expect(mail.subject).toBe('Seu pedido foi confirmado');
    expect(mail.html).toContain('PLC-7K4M2Q');
    expect(mail.html).toContain('href="https://force.example.com/acompanhar/PLC-7K4M2Q"');
    expect(mail.html).toContain('Acompanhar pedido');
    expect(mail.html).toContain('https://force.example.com/acompanhar</a>');
    expect(mail.html).toContain('border-radius:999px');
    expect(mail.html).toContain('v:roundrect');
    expect(mail.html).toContain('bgcolor="#FF0109"');
    expect(mail.html).toContain('#01136A');
    expect(mail.html).toMatch(/width="600"/);
    expect(mail.html).not.toMatch(/<script|<img/i);
    expect(mail.text).toContain('Código de acompanhamento: PLC-7K4M2Q');
    expect(mail.text).toContain('Acompanhar pedido: https://force.example.com/acompanhar/PLC-7K4M2Q');
    expect(mail.html + mail.text).not.toMatch(FORBIDDEN);
  });

  const invoicedBase = { companyName: COMPANY, customerName: 'C', orderNumber: 2501, invoiceNumber: 5001, carrierName: 'Transportes Exemplo', invoiceTotal: '1300', trackUrl: 'https://force.example.com/acompanhar/PLC-7K4M2Q', notice: null };

  it('invoiced: number, carrier, value; the box only when something is missing', () => {
    const full = renderOrderInvoiced({ ...invoicedBase, unbilled: [] });
    expect(full.subject).toBe('Seu pedido foi faturado');
    expect(full.html).toContain('5001');
    expect(full.html).toContain('Transportes Exemplo');
    expect(full.html).toContain('R$ 1.300,00');
    expect(full.html).not.toContain('Itens que não foram enviados');
    expect(full.text).not.toContain('Itens que não foram enviados');
    const partial = renderOrderInvoiced({ ...invoicedBase, unbilled: [{ description: 'Porca <travante>', quantity: '2.5' }] });
    expect(partial.html).toContain('Itens que não foram enviados');
    expect(partial.html).toContain('Porca &lt;travante&gt; — 2,5');
    expect(partial.text).toContain('Porca <travante> — 2,5');
    expect(partial.html + partial.text).not.toMatch(FORBIDDEN);
  });

  it('invoiced: missing number, carrier or value leave their lines out, with no error', () => {
    const mail = renderOrderInvoiced({ ...invoicedBase, invoiceNumber: null, carrierName: null, invoiceTotal: null, unbilled: [] });
    expect(mail.html).not.toContain('Nota fiscal');
    expect(mail.html).not.toContain('Transportadora');
    expect(mail.html).not.toContain('Valor da nota');
    expect(mail.html).toContain('Acompanhar pedido');
  });

  it('the staging notice shows at the top of both parts and a button refuses an unsafe URL', () => {
    const mail = renderOrderInvoiced({ ...invoicedBase, unbilled: [], notice: 'Destinatário original: 1 endereço(s) ocultado(s)' });
    expect(mail.html).toContain('Destinatário original: 1 endereço(s) ocultado(s)');
    expect(mail.text.startsWith('Destinatário original: 1 endereço(s) ocultado(s)')).toBe(true);
    expect(() => renderButton({ label: 'x', url: 'javascript:alert(1)' })).toThrow();
    expect(() => renderButton({ label: 'x', url: 'https://a.example/"onclick=' })).toThrow();
  });
});
