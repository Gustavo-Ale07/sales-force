/** A message is tried at most this many times; the 8th failure ends it as `failed`. */
export const MAX_MAIL_ATTEMPTS = 8;

const BACKOFF_BASE_SECONDS = 60;
const BACKOFF_CAP_SECONDS = 3600;

/** Seconds to wait after the `attempt`-th failed attempt (1-based): 60 s, doubling, capped at one hour. */
export function mailBackoffSeconds(attempt: number): number {
  const exponent = Math.max(0, Math.min(attempt - 1, 20));
  return Math.min(BACKOFF_BASE_SECONDS * 2 ** exponent, BACKOFF_CAP_SECONDS);
}

export type MailFailureKind = 'transient' | 'permanent' | 'unknown';

export interface MailFailure {
  readonly kind: MailFailureKind;
  /** Short, stable label stored with the row and logged. Never a message: provider texts can carry addresses. */
  readonly errorClass: string;
}

const NETWORK_CODES: ReadonlySet<string> = new Set(['ECONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'ESOCKET', 'EDNS', 'EAI_AGAIN', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'ETLS']);

/**
 * Classifies what a transport threw (the shape nodemailer uses: `code`, `responseCode`, `command`). Same contract as
 * `worker/retry.ts` (only transient failures are retried; everything unclassified is surfaced, never repeated blindly), kept here
 * because SMTP has its own vocabulary.
 *
 * - SMTP 4xx, connection and DNS failures, authentication failures (an operator can fix the account) -> transient.
 * - SMTP 5xx (recipient or message refused) -> permanent.
 * - A timeout or reset while the message body was being transferred (`DATA`) -> unknown: the server may have accepted the message,
 *   so repeating it could deliver it twice. Never retried automatically.
 */
export function classifyMailFailure(error: unknown): MailFailure {
  if (typeof error !== 'object' || error === null) return { kind: 'unknown', errorClass: 'unknown' };
  const { code, responseCode, command } = error as { code?: unknown; responseCode?: unknown; command?: unknown };
  const label = typeof code === 'string' ? code : '';
  if (typeof responseCode === 'number') {
    if (responseCode >= 400 && responseCode < 500) return { kind: 'transient', errorClass: 'smtp_4xx' };
    if (responseCode >= 500 && responseCode < 600) {
      if (label === 'EAUTH') return { kind: 'transient', errorClass: 'smtp_auth' };
      return { kind: 'permanent', errorClass: label === 'EENVELOPE' ? 'recipient_refused' : 'smtp_5xx' };
    }
  }
  if (label === 'EAUTH') return { kind: 'transient', errorClass: 'smtp_auth' };
  if (label === 'EENVELOPE') return { kind: 'permanent', errorClass: 'recipient_refused' };
  if (label === 'EMESSAGE') return { kind: 'permanent', errorClass: 'message_rejected' };
  if (NETWORK_CODES.has(label)) {
    if (command === 'DATA') return { kind: 'unknown', errorClass: 'unknown' };
    return { kind: 'transient', errorClass: 'connection' };
  }
  return { kind: 'unknown', errorClass: 'unknown' };
}
