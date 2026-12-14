/**
 * Who actually receives a message. In staging (`MAIL_REDIRECT_ALL_TO`) every recipient is replaced by one internal address, the
 * subject is marked, the body says that the original recipients were hidden (never listing them) and the Reply-To of the real
 * representative is dropped, so nothing a staging test sends can reach a real customer or representative.
 */
export interface DeliveryPlan {
  readonly to: readonly string[];
  readonly replyTo: string | null;
  readonly subjectPrefix: string;
  /** Small text shown at the top of the body; `null` = none. */
  readonly notice: string | null;
}

export const REDIRECT_SUBJECT_PREFIX = '[STAGING] ';

export function planDelivery(input: {
  readonly recipients: readonly string[];
  readonly replyTo: string | null;
  readonly redirectAllTo: string | null;
}): DeliveryPlan {
  if (input.redirectAllTo === null) {
    return { to: input.recipients, replyTo: input.replyTo, subjectPrefix: '', notice: null };
  }
  return {
    to: [input.redirectAllTo],
    replyTo: null,
    subjectPrefix: REDIRECT_SUBJECT_PREFIX,
    notice: `Destinatário original: ${input.recipients.length} endereço(s) ocultado(s)`,
  };
}
