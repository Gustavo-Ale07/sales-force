import {
  computeNetUnitPrice,
  customerRegistryLines,
  formatDocumentDate,
  formatDocumentDateTime,
  formatDocumentMoney,
  formatDocumentPercent,
  formatDocumentQuantity,
  type OrderDocumentModel,
} from '@salesforce/domain';
import PDFDocument from 'pdfkit';

/**
 * The order document as a real PDF, without a browser (the API image has no Chromium). Same blocks, order and figures as the HTML
 * template of the domain (`renderOrderHtml`): brand and identity, customer / conditions / carrier, items, totals, notes, footer; A4
 * landscape. It prints only fields of the allow-listed model (never cost, margin or the customer's tax id).
 */

const BLUE = '#01136A';
const RED = '#FF0109';
const TEXT = '#1a1a1a';
const MUTED = '#555555';
const RULE = '#dddddd';
const DASH = '—';
const MARGIN = 34;
const FOOTER_SPACE = 28;

/** Column widths as shares of the content width; the description takes the largest one. */
const COLUMNS = [
  { title: 'Item', share: 0.035, right: false },
  { title: 'Código', share: 0.055, right: false },
  { title: 'EAN', share: 0.1, right: false },
  { title: 'Descrição', share: 0.25, right: false },
  { title: 'Un.', share: 0.035, right: false },
  { title: 'Qtde.', share: 0.06, right: true },
  { title: 'Preço unit.', share: 0.095, right: true },
  { title: 'Desc.', share: 0.055, right: true },
  { title: 'Com desconto', share: 0.11, right: true },
  { title: 'IPI %', share: 0.055, right: true },
  { title: 'Total', share: 0.15, right: true },
] as const;

export interface OrderPdfOptions {
  /** Brand printed as the wordmark. */
  readonly brandName: string;
  readonly issuedAt: string;
}

export function orderPdfRows(model: OrderDocumentModel): string[][] {
  return model.items.map((item) => [
    String(item.lineNo),
    String(item.productCode),
    item.barcode ?? '',
    item.productDescription,
    item.unit,
    formatDocumentQuantity(item.quantity),
    item.unitListPrice === null ? 'Sem preço' : formatDocumentMoney(item.unitListPrice),
    formatDocumentPercent(item.discountPercent),
    item.unitListPrice === null ? 'Sem preço' : formatDocumentMoney(computeNetUnitPrice(item.unitListPrice, item.discountPercent)),
    item.ipiPercent === undefined || item.ipiPercent === null ? DASH : formatDocumentPercent(item.ipiPercent),
    item.estimatedLineTotal === null ? 'Sem preço' : formatDocumentMoney(item.estimatedLineTotal),
  ]);
}

export function renderOrderPdf(model: OrderDocumentModel, options: OrderPdfOptions): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: MARGIN, bufferPages: true });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;
  const bottom = () => doc.page.height - MARGIN - FOOTER_SPACE;
  const quote = model.kind === 'quote';
  const noun = quote ? 'Orçamento' : 'Pedido';
  const title = model.erpNumber === null ? noun : `${noun} nº ${model.erpNumber}`;
  doc.info.Title = title;

  const text = (value: string, x: number, y: number, w: number, font: 'Helvetica' | 'Helvetica-Bold', size: number, color: string, align: 'left' | 'right' = 'left') => {
    doc.font(font).fontSize(size).fillColor(color).text(value, x, y, { width: w, align, lineBreak: true });
  };
  const heightOf = (value: string, w: number, font: 'Helvetica' | 'Helvetica-Bold', size: number): number => doc.font(font).fontSize(size).heightOfString(value === '' ? ' ' : value, { width: w });

  // ---- header
  text(`${options.brandName}.`, MARGIN, MARGIN, width / 2, 'Helvetica-Bold', 22, BLUE);
  text(quote ? 'ORÇAMENTO' : 'PEDIDO', MARGIN + width / 2, MARGIN, width / 2, 'Helvetica-Bold', 9, RED, 'right');
  text(title, MARGIN + width / 2, MARGIN + 12, width / 2, 'Helvetica-Bold', 15, BLUE, 'right');
  text(`Data ${formatDocumentDate(model.createdAt)}`, MARGIN + width / 2, MARGIN + 31, width / 2, 'Helvetica', 9.5, MUTED, 'right');
  const sealWidth = doc.font('Helvetica-Bold').fontSize(10).widthOfString(model.statusLabel) + 18;
  const sealX = MARGIN + width - sealWidth;
  doc.roundedRect(sealX, MARGIN + 45, sealWidth, 17, 8).lineWidth(1).strokeColor(RED).stroke();
  text(model.statusLabel, sealX, MARGIN + 49, sealWidth - 9, 'Helvetica-Bold', 10, RED, 'right');
  let y = MARGIN + 68;
  doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(2).strokeColor(BLUE).stroke();
  y += 10;

  // ---- customer, conditions, carrier
  const boxes = [
    {
      share: 0.5,
      title: 'CLIENTE',
      lines: [model.customerName, `Cliente ${model.customerCode}`, ...customerRegistryLines(model.customerRegistry).map((line) => `${line.label}: ${line.value}`)],
    },
    { share: 0.25, title: 'CONDIÇÕES', lines: (model.conditions ?? []).length === 0 ? [DASH] : (model.conditions ?? []).map((c) => `${c.label}: ${c.value}`) },
    { share: 0.25, title: 'TRANSPORTADORA', lines: [model.carrierName === undefined || model.carrierName === null || model.carrierName.trim() === '' ? DASH : model.carrierName] },
  ];
  const gap = 8;
  const boxWidths = boxes.map((box) => (width - gap * (boxes.length - 1)) * box.share);
  const boxHeight = Math.max(...boxes.map((box, i) => 22 + box.lines.reduce((sum, line) => sum + heightOf(line, (boxWidths[i] ?? 0) - 12, 'Helvetica', 9), 0)));
  let x = MARGIN;
  boxes.forEach((box, i) => {
    const w = boxWidths[i] ?? 0;
    doc.rect(x, y, w, boxHeight).lineWidth(0.5).strokeColor(RULE).stroke();
    text(box.title, x + 6, y + 6, w - 12, 'Helvetica-Bold', 9, BLUE);
    let lineY = y + 19;
    box.lines.forEach((line) => {
      text(line, x + 6, lineY, w - 12, 'Helvetica', 9, TEXT);
      lineY = doc.y;
    });
    x += w + gap;
  });
  y += boxHeight + 12;

  // ---- items
  const columnWidths = COLUMNS.map((column) => width * column.share);
  const header = () => {
    doc.rect(MARGIN, y, width, 16).fillColor(BLUE).fill();
    let cx = MARGIN;
    COLUMNS.forEach((column, i) => {
      const w = columnWidths[i] ?? 0;
      text(column.title, cx + 3, y + 5, w - 6, 'Helvetica-Bold', 7.5, '#ffffff', column.right ? 'right' : 'left');
      cx += w;
    });
    y += 16;
  };
  header();
  for (const row of orderPdfRows(model)) {
    const rowHeight = Math.max(...row.map((cell, i) => heightOf(cell, (columnWidths[i] ?? 0) - 6, 'Helvetica', 8))) + 7;
    if (y + rowHeight > bottom()) {
      doc.addPage();
      y = MARGIN;
      header();
    }
    let cx = MARGIN;
    row.forEach((cell, i) => {
      const w = columnWidths[i] ?? 0;
      text(cell, cx + 3, y + 4, w - 6, 'Helvetica', 8, TEXT, COLUMNS[i]?.right === true ? 'right' : 'left');
      cx += w;
    });
    y += rowHeight;
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.5).strokeColor(RULE).stroke();
  }

  const room = (needed: number) => {
    if (y + needed > bottom()) {
      doc.addPage();
      y = MARGIN;
    }
  };
  // ---- totals
  room(64);
  y += 8;
  const total = (value: string) => {
    text(value, MARGIN, y, width, 'Helvetica-Bold', 12, BLUE, 'right');
    y = doc.y + 2;
  };
  total(`Total: ${formatDocumentMoney(model.totals.estimatedTotal)}`);
  if (model.totals.isPartial) {
    text(`Valor parcial: ${model.totals.unpricedLineCount} item(ns) sem preço.`, MARGIN, y, width, 'Helvetica', 8.5, MUTED, 'right');
    y = doc.y + 2;
  }
  if (model.ipi !== undefined) {
    total(`IPI: ${formatDocumentMoney(model.ipi.ipiEstimated)}`);
    total(`Total com IPI: ${formatDocumentMoney(model.ipi.grandTotalEstimated)}`);
  }

  // ---- notes
  const notes = model.notes ?? '';
  room(Math.min(heightOf(notes, width - 12, 'Helvetica', 9) + 40, 200));
  y += 8;
  text('OBSERVAÇÕES', MARGIN, y, width, 'Helvetica-Bold', 9, BLUE);
  y = doc.y + 3;
  const notesHeight = Math.max(30, heightOf(notes, width - 12, 'Helvetica', 9) + 12);
  doc.rect(MARGIN, y, width, Math.min(notesHeight, bottom() - y)).lineWidth(0.5).strokeColor(RULE).stroke();
  text(notes, MARGIN + 6, y + 6, width - 12, 'Helvetica', 9, TEXT);

  // ---- footer and seal on every page
  const pages = doc.bufferedPageRange().count;
  for (let page = 0; page < pages; page += 1) {
    doc.switchToPage(page);
    // Writing inside the bottom margin must not open a new page.
    doc.page.margins.bottom = 0;
    const footerY = doc.page.height - MARGIN - 12;
    doc.moveTo(MARGIN, footerY - 4).lineTo(MARGIN + width, footerY - 4).lineWidth(0.5).strokeColor(RED).stroke();
    text(`Emitido pelo Force em ${formatDocumentDateTime(options.issuedAt)} · ${model.statusLabel}`, MARGIN, footerY, width / 2, 'Helvetica', 7.5, MUTED);
    text(`página ${page + 1} de ${pages}`, MARGIN + width / 2, footerY, width / 2, 'Helvetica', 7.5, MUTED, 'right');
  }
  doc.end();
  return done;
}
