import { factsText, renderButton, renderFacts, renderLayout, renderParagraph, renderText, type RenderedEmail } from './layout.js';

export interface OwnerDigestEmail {
  readonly companyName: string;
  /** Display text, already formatted. */
  readonly day: string;
  readonly facts: readonly { readonly label: string; readonly value: string }[];
  /** At most three sentences; never a customer name. */
  readonly points: readonly string[];
  readonly url: string;
  readonly notice: string | null;
}

/** The 7h summary of the owner view: short, readable on a phone, with a button to the Force. */
export function renderOwnerDigest(input: OwnerDigestEmail): RenderedEmail {
  const heading = `Resumo de ${input.day}`;
  const points = input.points.slice(0, 3);
  const body = [
    renderFacts(input.facts),
    ...(points.length === 0 ? [] : [renderParagraph('Pede atenção hoje:'), ...points.map((point) => renderParagraph(`• ${point}`))]),
    renderButton({ label: 'Abrir no Force', url: input.url }),
  ].join('');
  const text = renderText({
    companyName: input.companyName,
    notice: input.notice,
    blocks: [heading, factsText(input.facts), ...(points.length === 0 ? [] : [['Pede atenção hoje:', ...points.map((point) => `• ${point}`)].join('\n')]), `Abrir no Force: ${input.url}`],
  });
  return { subject: heading, html: renderLayout({ companyName: input.companyName, heading, bodyHtml: body, notice: input.notice }), text };
}
