/**
 * Document kind (J3, D-T): the header TOP decides whether a seller is working on a quote ("orçamento") or an
 * order ("pedido"). Pure; the TOP lists come only from configuration.
 */
export type DocumentKind = 'order' | 'quote';

export interface DocumentTopRules {
  /** `sales.quoteTopCodes` (group ORÇAMENTO). */
  readonly quoteTopCodes?: readonly number[] | undefined;
  /** `sales.quotationTopCode`. */
  readonly quotationTopCode?: number | null | undefined;
}

export function documentKindOf(topCode: number | null | undefined, rules: DocumentTopRules): DocumentKind {
  if (topCode === null || topCode === undefined) return 'order';
  if (rules.quoteTopCodes?.includes(topCode) === true) return 'quote';
  if (rules.quotationTopCode !== null && rules.quotationTopCode !== undefined && rules.quotationTopCode === topCode) return 'quote';
  return 'order';
}

export interface DocumentVocabulary {
  readonly save: string;
  readonly send: string;
  /** "Pedido nº N" / "Orçamento nº N". */
  readonly title: string;
  /** Upper-case variant for the printed document. */
  readonly heading: string;
  readonly notSent: string;
}

export function documentVocabulary(kind: DocumentKind, number: number | string | null): DocumentVocabulary {
  const suffix = number === null ? '' : ` nº ${number}`;
  const noun = kind === 'quote' ? 'Orçamento' : 'Pedido';
  return {
    save: kind === 'quote' ? 'Confirmar orçamento' : 'Confirmar pedido',
    send: kind === 'quote' ? 'Enviar orçamento ao Sankhya' : 'Enviar ao Sankhya',
    title: `${noun}${suffix}`,
    heading: `${noun.toUpperCase()}${suffix.toUpperCase()}`,
    notSent: 'não enviado',
  };
}

/**
 * The ONE rule of what a document is called, on every screen and notification: its CURRENT operation decides. The stage read from
 * Sankhya is used only while the operation or the quote operations are not known (old drafts, configuration not loaded).
 */
export function documentKindOfOrder(topCode: number | null | undefined, rules: DocumentTopRules | null | undefined, stage?: string | null): DocumentKind {
  const known = rules != null && ((rules.quoteTopCodes?.length ?? 0) > 0 || (rules.quotationTopCode ?? null) !== null);
  if (known && topCode !== null && topCode !== undefined) return documentKindOf(topCode, rules);
  return stage === 'quotation' ? 'quote' : 'order';
}
