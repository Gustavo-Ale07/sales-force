import { escapeHtml, renderButton, renderFacts, renderLayout, renderParagraph, renderText, factsText, type RenderedEmail } from './layout.js';

export interface OrderConfirmedEmail {
  readonly companyName: string;
  readonly customerName: string;
  /** Order number in the ERP. */
  readonly orderNumber: number;
  /** `PLC-XXXXXX`: a bearer secret of the public page, shown only to the customer. */
  readonly trackingCode: string;
  /** `<origin>/acompanhar/<code>` */
  readonly trackUrl: string;
  /** `<origin>/acompanhar` (the page where the code is typed). */
  readonly lookupUrl: string;
  readonly hasAttachment: boolean;
  readonly notice: string | null;
}

/** E-mail 2: "Seu pedido foi confirmado". */
export function renderOrderConfirmed(input: OrderConfirmedEmail): RenderedEmail {
  const subject = 'Seu pedido foi confirmado';
  const intro = `Seu pedido nº ${input.orderNumber} foi conferido e confirmado. Use o código abaixo para acompanhar cada etapa.`;
  const lookup = `Você também pode digitar o código em ${input.lookupUrl}`;
  const attachment = input.hasAttachment ? 'O pedido conferido segue em anexo (PDF).' : null;
  const facts = [{ label: 'Pedido', value: String(input.orderNumber) }];
  const code =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;"><tr>` +
    `<td style="border:2px solid #01136A;padding:14px 24px;text-align:center;">` +
    `<div style="color:#555555;font-size:12px;letter-spacing:1px;font-family:Arial,Helvetica,sans-serif;">CÓDIGO DE ACOMPANHAMENTO</div>` +
    `<div style="color:#01136A;font-size:30px;font-weight:bold;letter-spacing:3px;font-family:'Courier New',monospace;">${escapeHtml(input.trackingCode)}</div>` +
    `</td></tr></table>`;
  const body = [
    renderParagraph(`Olá, ${input.customerName}.`),
    renderParagraph(intro),
    renderFacts(facts),
    code,
    renderButton({ label: 'Acompanhar pedido', url: input.trackUrl }),
    `<p style="margin:12px 0 14px 0;color:#555555;font-size:13px;line-height:20px;">Você também pode digitar o código em <a href="${escapeHtml(input.lookupUrl)}" style="color:#01136A;">${escapeHtml(input.lookupUrl)}</a></p>`,
    ...(attachment === null ? [] : [renderParagraph(attachment)]),
  ].join('');
  const text = renderText({
    companyName: input.companyName,
    notice: input.notice,
    blocks: [
      `Olá, ${input.customerName}.`,
      intro,
      factsText(facts),
      `Código de acompanhamento: ${input.trackingCode}`,
      `Acompanhar pedido: ${input.trackUrl}`,
      lookup,
      ...(attachment === null ? [] : [attachment]),
    ],
  });
  return { subject, html: renderLayout({ companyName: input.companyName, heading: subject, bodyHtml: body, notice: input.notice }), text };
}
