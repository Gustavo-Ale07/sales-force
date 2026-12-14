/** At most this many addresses of the customer's registry receive the e-mail. */
export const MAX_RECIPIENTS = 3;

const MAX_ADDRESS_LENGTH = 254;
// Conservative on purpose: a plain dot-atom local part and a dotted host name with an alphabetic top-level label. Anything stranger
// (quoted local parts, IP literals, display names, comments) is not an address worth sending a business e-mail to.
const LOCAL_PART = /^[a-z0-9]+(?:[._%+-][a-z0-9]+)*$/;
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** True for an address the mail module accepts (see the comment above). */
export function isValidMailAddress(value: string): boolean {
  if (value.length === 0 || value.length > MAX_ADDRESS_LENGTH) return false;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at !== value.indexOf('@')) return false;
  const local = value.slice(0, at);
  const host = value.slice(at + 1);
  if (local.length > 64 || !LOCAL_PART.test(local)) return false;
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return false;
  return /^[a-z]{2,24}$/.test(labels[labels.length - 1] ?? '');
}

/**
 * The addresses of the customer's registry field. The ERP keeps one free-text field, so it may hold several addresses separated by
 * `;`, `,` or spaces. Valid ones only, lower-cased, de-duplicated, in the order written, at most {@link MAX_RECIPIENTS}.
 */
export function parseRecipients(raw: string | null | undefined): string[] {
  if (raw === null || raw === undefined) return [];
  const result: string[] = [];
  for (const part of raw.split(/[;,\s]+/)) {
    const address = part.trim().toLowerCase();
    if (address === '' || !isValidMailAddress(address) || result.includes(address)) continue;
    result.push(address);
    if (result.length === MAX_RECIPIENTS) break;
  }
  return result;
}
