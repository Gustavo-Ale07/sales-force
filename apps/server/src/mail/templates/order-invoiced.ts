import { formatDocumentMoney, formatDocumentQuantity } from '@salesforce/domain';
import { escapeHtml, factsText, renderButton, renderFacts, renderLayout, renderParagraph, renderText, type RenderedEmail } from './layout.js';

export interface OrderInvoicedEmail {
  readonly companyName: string;
  readonly customerName: string;
  readonly orderNumber: number;
  /** Absent = the line is omitted. */
  readonly invoiceNumber: number | null;
  readonly carrierName: string | null;
  /** Value of the invoice (decimal string); absent = the line is omitted. */
  readonly invoiceTotal: string | null;
  /** Products of the order that the invoice does not cover (domain `unbilledProducts`); empty = no box. */
  readonly unbilled: readonly { readonly description: string; readonly quantity: string }[];
  readonly trackUrl: string;
  readonly notice: string | null;
}

/** E-mail 3: "Seu pedido foi faturado". The invoice itself (DANFE) is never attached. */
export function renderOrderInvoiced(input: OrderInvoicedEmail): RenderedEmail {
  const subject = 'Seu pedido foi faturado';
  const intro = `O pedido nº ${input.orderNumber} foi faturado.`;
  const facts = [
    ...(input.invoiceNumber === null ? [] : [{ label: 'Nota fiscal', value: String(input.invoiceNumber) }]),
    ...(input.carrierName === null || input.carrierName.trim() === '' ? [] : [{ label: 'Transportadora', value: input.carrierName }]),
    ...(input.invoiceTotal === null ? [] : [{ label: 'Valor da nota', value: formatDocumentMoney(input.invoiceTotal) }]),
  ];
  const lines = input.unbilled.map((item) => `${item.description} — ${formatDocumentQuantity(item.quantity)}`);
  const box =
    lines.length === 0
      ? ''
      : `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;"><tr>` +
        `<td style="border:1px solid #FF0109;border-left:4px solid #FF0109;padding:12px 16px;color:#1a1a1a;font-size:14px;line-height:21px;">` +
        `<strong style="color:#01136A;">Itens que não foram enviados</strong><br>` +
        lines.map((line) => escapeHtml(line)).join('<br>') +
        `</td></tr></table>`;
  const body = [
    renderParagraph(`Olá, ${input.customerName}.`),
    renderParagraph(intro),
    renderFacts(facts),
    box,
    renderButton({ label: 'Acompanhar pedido', url: input.trackUrl }),
  ].join('');
  const text = renderText({
    companyName: input.companyName,
    notice: input.notice,
    blocks: [
      `Olá, ${input.customerName}.`,
      intro,
      ...(facts.length === 0 ? [] : [factsText(facts)]),
      ...(lines.length === 0 ? [] : [`Itens que não foram enviados:\n${lines.join('\n')}`]),
      `Acompanhar pedido: ${input.trackUrl}`,
    ],
  });
  return { subject, html: renderLayout({ companyName: input.companyName, heading: subject, bodyHtml: body, notice: input.notice }), text };
}
