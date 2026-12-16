import { computeNetUnitPrice, normalizeDecimalString } from './money.js';

/**
 * Order document (D-J): ONE HTML template with the installation brand, shared by web (print / PDF) and mobile (share PDF).
 * Pure functions, no DOM, no Node built-ins, no clock. The model carries ONLY what the order screen already shows:
 * never cost, margin, the customer's document, seller, price table or approval details (P-20). `toOrderDocument` is the
 * single allow-list that copies fields; the renderer reads only the model's own fields.
 */

const BRAND_BLUE = '#01136A';
const BRAND_RED = '#FF0109';
const DASH = '—';

/** What the callers may hand over: structural, so server order details and local drafts both fit. Extra properties are ignored. */
export interface OrderDocumentSource {
  /** TOP kind (J3): quote or order. Absent = order. */
  readonly kind?: 'order' | 'quote';
  /** Commercial conditions already labelled by the caller (payment condition, negotiation type…); never financial/credit data. */
  readonly conditions?: readonly { readonly label: string; readonly value: string }[];
  /** Sankhya order number once the order exists there. */
  readonly erpNumber: number | null;
  readonly customerCode: number;
  readonly customerName: string;
  /** Registry data of the customer for the seller to double-check when sending; absent = every field shows a dash. */
  readonly customerRegistry?: OrderDocumentCustomerRegistry;
  /** Carrier name already resolved with `resolveDocumentCarrier`; absent/null = a dash. */
  readonly carrierName?: string | null;
  /** Human state label chosen by the caller (user text says "Sankhya", never "ERP": D-L). */
  readonly statusLabel: string;
  readonly createdAt: string;
  readonly notes: string | null;
  readonly items: readonly {
    readonly lineNo: number;
    readonly productCode: number;
    readonly productDescription: string;
    readonly unit: string;
    /** Decimal string, up to 4 decimal places. */
    readonly quantity: string;
    /** `null` = "Sem preço". */
    readonly unitListPrice: string | null;
    readonly discountPercent: string;
    readonly estimatedLineTotal: string | null;
    /** Estimated IPI rate in percent when known; absent/null = shown as a dash, never zero. */
    readonly ipiPercent?: string | null;
    /** Product barcode (EAN) as registered in the ERP; absent/null = the cell stays empty. Not restricted data. */
    readonly barcode?: string | null;
  }[];
  readonly totals: {
    readonly estimatedTotal: string;
    readonly isPartial: boolean;
    readonly unpricedLineCount: number;
  };
  /** Estimated IPI (D-D); absent = the document shows no IPI lines. */
  readonly ipi?: {
    readonly ipiEstimated: string;
    readonly grandTotalEstimated: string;
    readonly isPartial: boolean;
  };
}

export type OrderDocumentModel = OrderDocumentSource;

/** Registry data printed in the customer block. Every field may be missing (null/undefined/blank = a dash). */
export interface OrderDocumentCustomerRegistry {
  /** 8 digits or already masked. */
  readonly postalCode?: string | null;
  readonly street?: string | null;
  readonly number?: string | null;
  readonly complement?: string | null;
  readonly neighborhood?: string | null;
  readonly city?: string | null;
  readonly state?: string | null;
  readonly mobile?: string | null;
  readonly phone?: string | null;
  readonly email?: string | null;
}

function clean(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text === '' || text === 'null' || text === 'undefined' ? null : text;
}

function formatPostalCode(value: string | null | undefined): string {
  const text = clean(value);
  if (text === null) return DASH;
  const digits = text.replace(/\D/g, '');
  return digits.length === 8 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : text;
}

/** Formats a plain Brazilian number (10 or 11 digits, optional 55); anything else is kept as typed. */
function formatPhone(value: string | null | undefined): string | null {
  const text = clean(value);
  if (text === null) return null;
  const digits = text.replace(/\D/g, '');
  const national = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
  if (!/^\d{10,11}$/.test(national) || text.replace(/[\d\s().+-]/g, '') !== '') return text;
  const split = national.length === 11 ? 7 : 6;
  return `(${national.slice(0, 2)}) ${national.slice(2, split)}-${national.slice(split)}`;
}

/** Carrier of the document: the order's own carrier, else the customer's default (Sankhya), else null (a dash). */
export function resolveDocumentCarrier(orderCarrierName: string | null | undefined, customerDefaultCarrierName: string | null | undefined): string | null {
  return clean(orderCarrierName) ?? clean(customerDefaultCarrierName);
}

/** Labelled lines of the customer block: CEP, street (number, complement), neighborhood, city, UF, cell phone (else phone), e-mail. Never empty text. */
export function customerRegistryLines(registry: OrderDocumentCustomerRegistry | undefined): { label: string; value: string }[] {
  const r = registry ?? {};
  const street = clean(r.street);
  const number = clean(r.number);
  const complement = clean(r.complement);
  const streetLine =
    street === null && number === null && complement === null
      ? DASH
      : [street ?? DASH, number === null ? null : `nº ${number}`, complement].filter((part): part is string => part !== null).join(', ');
  const mobile = formatPhone(r.mobile);
  const phone = formatPhone(r.phone);
  return [
    { label: 'CEP', value: formatPostalCode(r.postalCode) },
    { label: 'Endereço', value: streetLine },
    { label: 'Bairro', value: clean(r.neighborhood) ?? DASH },
    { label: 'Cidade', value: clean(r.city) ?? DASH },
    { label: 'UF', value: clean(r.state)?.toUpperCase() ?? DASH },
    { label: mobile === null && phone !== null ? 'Telefone' : 'Celular', value: mobile ?? phone ?? DASH },
    { label: 'E-mail', value: clean(r.email) ?? DASH },
  ];
}

/** Status seal printed on the order document, by Force order status; one wording for web and mobile (PAR-1). */
export const documentStatusLabels = {
  draft: 'Não enviado',
  awaiting_approval: 'Aguardando aprovação',
  approved: 'Desconto aprovado',
  approval_rejected: 'Desconto reprovado',
  queued: 'Aguardando envio',
  sent: 'Enviado ao Sankhya',
  rejected: 'Precisa de correção',
  unknown: 'Conferindo envio',
  /** The document of an order still being assembled, sent to the customer to read (owner 2026-12-15). */
  unconfirmed: 'Não confirmado',
} as const;

/**
 * The situation as the CUSTOMER reads it on the document sent to them (owner 2026-12-16): neutral words, never an internal reason
 * such as "Barrado" or "Conferência financeira". `stage` is the Sankhya stage code; without one the Force status decides.
 */
export function customerSituationLabel(stage: string | null | undefined, status: string | null | undefined): string {
  if (stage === 'invoiced') return 'Faturado';
  if (stage === 'in_dispatch' || stage === 'in_invoicing') return 'Em separação';
  if (stage === 'in_review' || stage === 'financial_check' || stage === 'barred' || stage === 'send_error') return 'Em análise';
  if (stage === null || stage === undefined) return status === 'rejected' || status === 'unknown' || status === 'approval_rejected' ? 'Em análise' : 'Recebido';
  return 'Recebido';
}

/** Freight type texts of the "Condições" box; one wording for web and mobile (PAR-1). */
export const documentFreightLabels = {
  CIF: 'CIF (frete por conta de quem vende)',
  FOB: 'FOB (frete por conta do cliente)',
  SEM_FRETE: 'Sem frete',
} as const;

/**
 * IPI rate of a line for the document column: only a known rate (`estimated` from the server, `rate` from a local reference)
 * is shown; exempt, tariff, unavailable or absent give `null` (a dash), never zero.
 */
export function documentIpiPercent(ipi: { readonly status: string; readonly percentual?: string } | null | undefined): string | null {
  if (ipi === null || ipi === undefined) return null;
  return (ipi.status === 'estimated' || ipi.status === 'rate') && ipi.percentual !== undefined ? ipi.percentual : null;
}

/**
 * Entries of the "Condições" box: negotiation type (label from the installation configuration; its code when the label is not
 * known) and freight. Absent values are not listed; nothing is invented.
 */
export function orderDocumentConditions(input: {
  readonly negotiationTypeCode: number | null;
  readonly negotiationTypes?: readonly { readonly code: number; readonly label: string }[];
  readonly freightLabel?: string | null;
}): { readonly label: string; readonly value: string }[] {
  const out: { label: string; value: string }[] = [];
  if (input.negotiationTypeCode !== null) {
    const found = input.negotiationTypes?.find((type) => type.code === input.negotiationTypeCode);
    out.push({ label: 'Tipo de negociação', value: found?.label ?? `Código ${input.negotiationTypeCode}` });
  }
  if (input.freightLabel !== undefined && input.freightLabel !== null) out.push({ label: 'Frete', value: input.freightLabel });
  return out;
}

export function toOrderDocument(source: OrderDocumentSource): OrderDocumentModel {
  return {
    ...(source.kind === undefined ? {} : { kind: source.kind }),
    ...(source.conditions === undefined
      ? {}
      : { conditions: source.conditions.map((c) => ({ label: c.label, value: c.value })) }),
    erpNumber: source.erpNumber,
    customerCode: source.customerCode,
    customerName: source.customerName,
    ...(source.customerRegistry === undefined ? {} : { customerRegistry: { ...source.customerRegistry } }),
    ...(source.carrierName === undefined ? {} : { carrierName: source.carrierName }),
    statusLabel: source.statusLabel,
    createdAt: source.createdAt,
    notes: source.notes,
    items: source.items.map((item) => ({
      lineNo: item.lineNo,
      productCode: item.productCode,
      productDescription: item.productDescription,
      unit: item.unit,
      quantity: item.quantity,
      unitListPrice: item.unitListPrice,
      discountPercent: item.discountPercent,
      estimatedLineTotal: item.estimatedLineTotal,
      ...(item.ipiPercent === undefined ? {} : { ipiPercent: item.ipiPercent }),
      ...(item.barcode === undefined || item.barcode === null ? {} : { barcode: item.barcode }),
    })),
    totals: {
      estimatedTotal: source.totals.estimatedTotal,
      isPartial: source.totals.isPartial,
      unpricedLineCount: source.totals.unpricedLineCount,
    },
    ...(source.ipi === undefined
      ? {}
      : {
          ipi: {
            ipiEstimated: source.ipi.ipiEstimated,
            grandTotalEstimated: source.ipi.grandTotalEstimated,
            isPartial: source.ipi.isPartial,
          },
        }),
  };
}

/* ---------- pt-BR formatting on decimal strings (never `number`) ---------- */

function split(value: string): { integer: string; fraction: string } | null {
  let plain: string;
  try {
    plain = normalizeDecimalString(value);
  } catch {
    return null;
  }
  const [integer = '0', fraction = ''] = plain.split('.');
  return { integer: integer.replace(/\B(?=(\d{3})+(?!\d))/g, '.'), fraction };
}

/** `R$ 1.234,50`; unit prices keep their own extra decimals (`R$ 12,3456`). */
export function formatDocumentMoney(value: string): string {
  const parts = split(value);
  return parts === null ? DASH : `R$ ${parts.integer},${parts.fraction.padEnd(2, '0')}`;
}

/** `1.250,5`; no trailing zeros, up to the 4 places the quantity allows. */
export function formatDocumentQuantity(value: string): string {
  const parts = split(value);
  return parts === null ? DASH : parts.fraction === '' ? parts.integer : `${parts.integer},${parts.fraction}`;
}

/** `10,5%`; a zero discount is shown as a dash. */
export function formatDocumentPercent(value: string): string {
  const parts = split(value);
  if (parts === null || (parts.integer === '0' && parts.fraction === '')) return DASH;
  return `${parts.fraction === '' ? parts.integer : `${parts.integer},${parts.fraction}`}%`;
}

const BUSINESS_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

/** `dd/mm/aaaa` in the business time zone (America/Sao_Paulo, UTC-3 with no daylight saving since 2019). */
export function formatDocumentDate(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return DASH;
  const local = new Date(time - BUSINESS_UTC_OFFSET_MS);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${pad(local.getUTCDate())}/${pad(local.getUTCMonth() + 1)}/${local.getUTCFullYear()}`;
}

/** `dd/mm/aaaa hh:mm` in the business time zone. */
export function formatDocumentDateTime(iso: string): string {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return DASH;
  const local = new Date(time - BUSINESS_UTC_OFFSET_MS);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${formatDocumentDate(iso)} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/* ---------- HTML ---------- */

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only an embedded PNG/JPEG or an http(s) URL with plain characters is accepted as logo; anything else falls back to the wordmark. */
function safeLogoSrc(src: string | undefined): string | null {
  if (src === undefined) return null;
  if (/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(src)) return src;
  if (/^https?:\/\/[A-Za-z0-9._~:/?#[\]@!$&()*+,;=%-]+$/.test(src)) return src;
  return null;
}

export interface OrderHtmlOptions {
  /** Absolute URL or data URI of the brand logo (data URI on mobile: it works offline). Without it a text wordmark is used. */
  readonly logoSrc?: string;
  /** Brand name shown as the text wordmark and the logo alt text; supplied by the app (installation configuration), never a literal here. */
  readonly brandName?: string;
  /** Document title (browser tab / file name). */
  readonly title?: string;
  /** Moment of issue (the caller's clock; the domain has none). Absent = the footer omits the moment. */
  readonly issuedAt?: string;
  /** Seller shown in the footer. */
  readonly sellerName?: string;
  /** Company data from the installation brand configuration. Only the supplied fields are printed; none is invented. */
  readonly company?: OrderDocumentCompany;
}

export interface OrderDocumentCompany {
  readonly legalName?: string;
  readonly cnpj?: string;
  readonly address?: string;
  readonly phone?: string;
  readonly email?: string;
}

const STYLE = `
@page { size: A4 landscape; margin: 12mm; @bottom-right { content: "página " counter(page) " de " counter(pages); font-size: 8pt; color: #555; } }
* { box-sizing: border-box; }
body { margin: 0; font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #1a1a1a; }
header { display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid ${BRAND_BLUE}; padding-bottom: 8px; }
header img { height: 44px; }
.wordmark { font-size: 26px; font-weight: 800; color: ${BRAND_BLUE}; letter-spacing: 1px; }
.wordmark span { color: ${BRAND_RED}; }
.company { margin-top: 4px; font-size: 9pt; color: #444; }
.kind { font-size: 9pt; font-weight: 800; letter-spacing: 1px; color: ${BRAND_RED}; text-align: right; }
h1 { margin: 0; font-size: 16pt; color: ${BRAND_BLUE}; text-align: right; }
.meta { text-align: right; color: #444; margin-top: 2px; }
.badge { display: inline-block; margin-top: 4px; padding: 1px 8px; border: 1px solid ${BRAND_RED}; color: ${BRAND_RED}; border-radius: 10px; font-weight: 700; }
section { margin-top: 12px; }
.cols { display: flex; gap: 12px; }
.cols { break-inside: avoid; page-break-inside: avoid; padding-right: 1px; }
.cols > div { flex: 1; min-width: 0; border: 1px solid #ddd; padding: 6px; overflow-wrap: anywhere; word-break: break-word; }
.cols > div.wide { flex: 2; }
.reg { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; margin-top: 4px; }
.reg > div { min-width: 0; }
.reg > div.full { grid-column: 1 / -1; }
h2 { margin: 0 0 4px; font-size: 10.5pt; color: ${BRAND_BLUE}; text-transform: uppercase; letter-spacing: .5px; }
table { width: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
th { background: ${BRAND_BLUE}; color: #fff; text-align: left; padding: 5px 5px; font-size: 8.5pt; white-space: nowrap; }
td { padding: 5px 5px; border-bottom: 1px solid #ddd; vertical-align: top; font-size: 9pt; white-space: nowrap; }
td.d { white-space: normal; width: 100%; }
th.n, td.n { text-align: right; white-space: nowrap; }
tr { page-break-inside: avoid; }
.total { margin-top: 10px; text-align: right; font-size: 13pt; font-weight: 800; color: ${BRAND_BLUE}; }
.hint { color: #555; font-size: 9pt; margin-top: 2px; text-align: right; }
.notes { white-space: pre-wrap; border: 1px solid #ddd; padding: 6px; min-height: 40px; }
footer { margin-top: 16px; border-top: 1px solid ${BRAND_RED}; padding-top: 6px; color: #555; font-size: 8pt; }
`;

function companyBlock(company: OrderDocumentCompany | undefined): string {
  if (company === undefined) return '';
  const lines = [
    company.legalName,
    company.cnpj === undefined ? undefined : `CNPJ ${company.cnpj}`,
    company.address,
    company.phone === undefined ? undefined : `Tel. ${company.phone}`,
    company.email,
  ].filter((line): line is string => line !== undefined && line.trim() !== '');
  return lines.length === 0 ? '' : `<div class="company">${lines.map((line) => escapeHtml(line)).join('<br>')}</div>`;
}

export function renderOrderHtml(model: OrderDocumentModel, options: OrderHtmlOptions = {}): string {
  const logo = safeLogoSrc(options.logoSrc);
  const brandName = escapeHtml(options.brandName ?? '');
  const brand = logo === null ? `<div class="wordmark">${brandName}<span>.</span></div>` : `<img src="${escapeHtml(logo)}" alt="${brandName}">`;
  const isQuote = model.kind === 'quote';
  const noun = isQuote ? 'Orçamento' : 'Pedido';
  // Identity is the Sankhya number only (owner rule 2026-11-23); the internal Force number is not part of the model.
  const forceNumber = model.erpNumber === null ? noun : `${noun} nº ${escapeHtml(model.erpNumber)}`;
  const title = options.title ?? (model.erpNumber === null ? noun : `${noun} ${model.erpNumber}`);

  const rows = model.items
    .map((item) => {
      const price = item.unitListPrice === null ? 'Sem preço' : formatDocumentMoney(item.unitListPrice);
      const total = item.estimatedLineTotal === null ? 'Sem preço' : formatDocumentMoney(item.estimatedLineTotal);
      const ipi = item.ipiPercent === undefined || item.ipiPercent === null ? DASH : formatDocumentPercent(item.ipiPercent);
      const netPrice = item.unitListPrice === null ? 'Sem preço' : formatDocumentMoney(computeNetUnitPrice(item.unitListPrice, item.discountPercent));
      const barcode = item.barcode === undefined || item.barcode === null ? '' : escapeHtml(item.barcode);
      return `<tr><td>${escapeHtml(item.lineNo)}</td><td>${escapeHtml(item.productCode)}</td><td>${barcode}</td><td class="d">${escapeHtml(item.productDescription)}</td><td>${escapeHtml(item.unit)}</td><td class="n">${escapeHtml(formatDocumentQuantity(item.quantity))}</td><td class="n">${escapeHtml(price)}</td><td class="n">${escapeHtml(formatDocumentPercent(item.discountPercent))}</td><td class="n">${escapeHtml(netPrice)}</td><td class="n">${escapeHtml(ipi)}</td><td class="n">${escapeHtml(total)}</td></tr>`;
    })
    .join('');

  const partial = model.totals.isPartial
    ? `<div class="hint">Valor parcial: ${escapeHtml(model.totals.unpricedLineCount)} item(ns) sem preço.</div>`
    : '';
  const ipiBlock =
    model.ipi === undefined
      ? ''
      : `<div class="total">IPI: ${escapeHtml(formatDocumentMoney(model.ipi.ipiEstimated))}</div><div class="total">Total com IPI: ${escapeHtml(formatDocumentMoney(model.ipi.grandTotalEstimated))}</div>`;
  const conditions = (model.conditions ?? [])
    .map((c) => `<div>${escapeHtml(c.label)}: <strong>${escapeHtml(c.value)}</strong></div>`)
    .join('');
  const registry = customerRegistryLines(model.customerRegistry)
    .map((line) => `<div${line.label === 'Endereço' || line.label === 'E-mail' ? ' class="full"' : ''}>${escapeHtml(line.label)}: ${escapeHtml(line.value)}</div>`)
    .join('');
  const issued =
    options.issuedAt === undefined
      ? 'Emitido pelo Force'
      : `Emitido pelo Force em ${escapeHtml(formatDocumentDateTime(options.issuedAt))}`;
  const seller = options.sellerName === undefined || options.sellerName.trim() === '' ? '' : ` · ${escapeHtml(options.sellerName)}`;

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${STYLE}</style></head>
<body>
<header>
<div>${brand}${companyBlock(options.company)}</div>
<div><div class="kind">${isQuote ? 'ORÇAMENTO' : 'PEDIDO'}</div><h1>${forceNumber}</h1><div class="meta">Data ${escapeHtml(formatDocumentDate(model.createdAt))}</div><div class="badge">${escapeHtml(model.statusLabel)}</div></div>
</header>
<section class="cols">
<div class="wide"><h2>Cliente</h2><div><strong>${escapeHtml(model.customerName)}</strong></div><div>Cliente ${escapeHtml(model.customerCode)}</div><div class="reg">${registry}</div></div>
<div><h2>Condições</h2>${conditions === '' ? DASH : conditions}</div>
<div><h2>Transportadora</h2><div><strong>${escapeHtml(model.carrierName === undefined || model.carrierName === null || model.carrierName.trim() === '' ? DASH : model.carrierName)}</strong></div></div>
</section>
<section><h2>Itens</h2>
<table><thead><tr><th>Item</th><th>Código</th><th>EAN</th><th>Descrição</th><th>Un.</th><th class="n">Quantidade</th><th class="n">Preço unit.</th><th class="n">Desconto</th><th class="n">Valor com desconto</th><th class="n">IPI %</th><th class="n">Total</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="total">Total: ${escapeHtml(formatDocumentMoney(model.totals.estimatedTotal))}</div>${partial}${ipiBlock}
</section>
<section><h2>Observações</h2><div class="notes">${model.notes === null ? '' : escapeHtml(model.notes)}</div></section>
<footer>${issued}${seller}</footer>
</body></html>`;
}
