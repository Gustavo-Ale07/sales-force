import { renderLayout, renderParagraph, renderText, type RenderedEmail } from './layout.js';

export interface OrderCopyEmail {
  readonly companyName: string;
  readonly customerName: string;
  readonly kind: 'order' | 'quote';
  /** The seal of the attached document ("Não confirmado", "Pedido nº 1 · Faturado"...). */
  readonly statusLabel: string;
  readonly notice: string | null;
}

/** "Enviar para o cliente": the PDF attached, with a short covering text. */
export function renderOrderCopy(input: OrderCopyEmail): RenderedEmail {
  const thing = input.kind === 'quote' ? 'orçamento' : 'pedido';
  const subject = `Seu ${thing} - ${input.companyName}`;
  const paragraphs = [`Olá, ${input.customerName}.`, `Segue em anexo o PDF do seu ${thing}.`, `Situação: ${input.statusLabel}.`];
  return {
    subject,
    html: renderLayout({ companyName: input.companyName, heading: `Seu ${thing}`, bodyHtml: paragraphs.map(renderParagraph).join(''), notice: input.notice }),
    text: renderText({ companyName: input.companyName, notice: input.notice, blocks: paragraphs }),
  };
}
