/**
 * Shared frame of the customer e-mails: plain table layout, inline styles, 600 px, no script, no remote image. Pure functions.
 * Never put cost, margin, tax id, address or a discount rule in a message: the callers hand over display text only.
 */
const NAVY = '#01136A';
const RED = '#FF0109';
const TEXT = '#1a1a1a';
const MUTED = '#555555';

export interface RenderedEmail {
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Only an http(s) URL without whitespace or markup characters can become a link target. */
export function safeUrl(url: string): string {
  if (!/^https?:\/\/[^\s"'<>]+$/.test(url)) throw new Error('unsafe URL in an e-mail');
  return url;
}

export interface EmailButton {
  readonly label: string;
  readonly url: string;
}

/** Red pill button: a styled link, with a VML rounded rectangle for Outlook and `bgcolor` as the last fallback. */
export function renderButton(button: EmailButton): string {
  const href = escapeHtml(safeUrl(button.url));
  const label = escapeHtml(button.label);
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px 0;"><tr>',
    `<td align="center" bgcolor="${RED}" style="border-radius:999px;background-color:${RED};">`,
    '<!--[if mso]>',
    `<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${href}" style="height:46px;v-text-anchor:middle;width:240px;" arcsize="50%" stroke="f" fillcolor="${RED}">`,
    `<w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:15px;font-weight:bold;">${label}</center></v:roundrect>`,
    '<![endif]-->',
    '<!--[if !mso]><!-- -->',
    `<a href="${href}" target="_blank" style="display:inline-block;padding:14px 32px;border-radius:999px;background-color:${RED};color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;text-decoration:none;">${label}</a>`,
    '<!--<![endif]-->',
    '</td></tr></table>',
  ].join('');
}

/** A label/value table (summary of the order). Empty list renders nothing. */
export function renderFacts(facts: readonly { readonly label: string; readonly value: string }[]): string {
  if (facts.length === 0) return '';
  const rows = facts
    .map(
      (fact) =>
        `<tr><td style="padding:6px 12px 6px 0;color:${MUTED};font-size:14px;white-space:nowrap;vertical-align:top;">${escapeHtml(fact.label)}</td>` +
        `<td style="padding:6px 0;color:${TEXT};font-size:14px;font-weight:bold;">${escapeHtml(fact.value)}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0;">${rows}</table>`;
}

export function renderParagraph(text: string): string {
  return `<p style="margin:0 0 14px 0;color:${TEXT};font-size:15px;line-height:22px;">${escapeHtml(text)}</p>`;
}

export interface LayoutInput {
  /** Name of the company shown in the header and footer (installation configuration; never a literal here). */
  readonly companyName: string;
  readonly heading: string;
  /** HTML of the content, already escaped by the render helpers. */
  readonly bodyHtml: string;
  /** Small line above the header (staging redirect); `null` = none. */
  readonly notice: string | null;
}

export function renderLayout(input: LayoutInput): string {
  const initial = escapeHtml(Array.from(input.companyName.trim())[0]?.toUpperCase() ?? '');
  const company = escapeHtml(input.companyName);
  const notice =
    input.notice === null
      ? ''
      : `<tr><td style="padding:0 0 8px 0;color:${MUTED};font-size:11px;font-family:Arial,Helvetica,sans-serif;">${escapeHtml(input.notice)}</td></tr>`;
  return [
    '<!DOCTYPE html><html lang="pt-BR" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head>',
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(input.heading)}</title></head>`,
    `<body style="margin:0;padding:0;background-color:#f2f3f7;font-family:Arial,Helvetica,sans-serif;">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f2f3f7"><tr><td align="center" style="padding:24px 12px;">',
    '<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">',
    notice,
    // header: navy with a red bottom border, the initial in a block (no image)
    `<tr><td bgcolor="${NAVY}" style="background-color:${NAVY};border-bottom:4px solid ${RED};padding:18px 24px;">`,
    '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>',
    `<td width="44" height="44" align="center" valign="middle" bgcolor="${RED}" style="background-color:${RED};color:#ffffff;font-size:26px;font-weight:bold;font-family:Georgia,'Times New Roman',serif;width:44px;height:44px;">${initial}</td>`,
    `<td style="padding-left:14px;color:#ffffff;font-size:20px;font-weight:bold;font-family:Arial,Helvetica,sans-serif;">${company}</td>`,
    '</tr></table></td></tr>',
    `<tr><td bgcolor="#ffffff" style="background-color:#ffffff;padding:28px 24px 24px 24px;">`,
    `<h1 style="margin:0 0 16px 0;color:${NAVY};font-size:22px;line-height:28px;">${escapeHtml(input.heading)}</h1>`,
    input.bodyHtml,
    '</td></tr>',
    `<tr><td style="padding:16px 24px;color:${MUTED};font-size:12px;line-height:18px;">${company}<br>Esta é uma mensagem automática.</td></tr>`,
    '</table></td></tr></table></body></html>',
  ].join('');
}

/** Plain-text twin of a message: heading, paragraphs and facts separated by blank lines. */
export function renderText(input: { readonly companyName: string; readonly notice: string | null; readonly blocks: readonly string[] }): string {
  const parts = [...(input.notice === null ? [] : [input.notice]), ...input.blocks, `${input.companyName}\nEsta é uma mensagem automática.`];
  return `${parts.join('\n\n')}\n`;
}

export function factsText(facts: readonly { readonly label: string; readonly value: string }[]): string {
  return facts.map((fact) => `${fact.label}: ${fact.value}`).join('\n');
}
