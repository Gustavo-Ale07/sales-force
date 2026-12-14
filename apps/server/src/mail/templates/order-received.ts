import { formatDocumentDate, formatDocumentMoney } from '@salesforce/domain';
import { factsText, renderFacts, renderLayout, renderParagraph, renderText, type RenderedEmail } from './layout.js';

export interface OrderReceivedEmail {
  readonly companyName: string;
  readonly customerName: string;
  /** ISO instant the customer sent the order. */
  readonly createdAt: string;
  readonly itemCount: number;
  /** Total of the order the customer built (decimal string), the same figure the order document shows. */
  readonly total: string;
  /** Some item has no price ("Sem preço"): the total is partial, as in the document. */
  readonly isPartial: boolean;
  readonly hasAttachment: boolean;
  readonly notice: string | null;
}

/** E-mail 1: "Recebemos seu pedido". */
export function renderOrderReceived(input: OrderReceivedEmail): RenderedEmail {
  const subject = 'Recebemos seu pedido';
  const items = input.itemCount === 1 ? '1 item' : `${input.itemCount} itens`;
  const facts = [
    { label: 'Cliente', value: input.customerName },
    { label: 'Data', value: formatDocumentDate(input.createdAt) },
    { label: 'Itens', value: items },
    { label: input.isPartial ? 'Total parcial' : 'Total', value: formatDocumentMoney(input.total) },
  ];
  const intro = 'Recebemos o seu pedido. O seu representante vai conferir os itens e, em seguida, você receberá a confirmação com o código para acompanhar o pedido.';
  const partial = input.isPartial ? 'Alguns itens ainda não têm preço definido; por isso o total é parcial e será confirmado na conferência.' : null;
  const attachment = input.hasAttachment ? 'O resumo do pedido segue em anexo (PDF).' : null;
  const body = [
    renderParagraph(`Olá, ${input.customerName}.`),
    renderParagraph(intro),
    renderFacts(facts),
    ...(partial === null ? [] : [renderParagraph(partial)]),
    ...(attachment === null ? [] : [renderParagraph(attachment)]),
  ].join('');
  const text = renderText({
    companyName: input.companyName,
    notice: input.notice,
    blocks: [`Olá, ${input.customerName}.`, intro, factsText(facts), ...(partial === null ? [] : [partial]), ...(attachment === null ? [] : [attachment])],
  });
  return { subject, html: renderLayout({ companyName: input.companyName, heading: subject, bodyHtml: body, notice: input.notice }), text };
}
