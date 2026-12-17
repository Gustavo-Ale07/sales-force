import { monthKey } from '../sales-history.js';
import type {
  ManagementCommissionBilling,
  ManagementCommissionLine,
  ManagementCustomerProductMonth,
  ManagementItemSale,
  ManagementProductName,
  ManagementPurchaseMonth,
  ManagementDocument,
  ManagementProductBucket,
  ManagementSellerConfig,
  ManagementSellerProfile,
} from '../management.js';
import type { OwnerExcludedItem, OwnerOrderLine,OwnerSoldProduct, OwnerStock } from '../owner.js';
import { discardRow, type EntitySpec, type RowReader } from './mapping.js';

/**
 * Management panel queries (rules validated read-only in production, 2026-12-08, docs/sankhya-spike.md). SELECT only,
 * aggregated in the ERP
 * (invoices, orders and commission at document grain: their sums are derived from those rows). Every interpolated value comes from the validators of `../management.js`.
 * Amounts are rounded to cents in the ERP (the source columns are floating point). Aggregates are never negative.
 */

/** Invoiced note: a released, not cancelled sale whose operation version (TOP + DHALTER) updates the financial. Returns are not deducted. */
const INVOICED_FROM = 'TGFCAB C INNER JOIN TGFTOP T ON T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER';
const INVOICED_RULE = "C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S'";
const invoicedWhere = (since: string): string => `${INVOICED_RULE} AND C.DTNEG >= TO_DATE('${since}', 'YYYY-MM-DD')`;
const ITEM_VALUE = 'NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)';
const NOTE_VALUE = 'NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0)';
const cents = (expression: string): string => `GREATEST(ROUND(SUM(${expression}), 2), 0)`;

function month(row: RowReader, column: string): string {
  const value = row.text(column);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : row.reject(column, 'is not a YYYY-MM month');
}

/** Columns of one panel document, in the order of both document reads. */
const DOCUMENT_COLUMNS = ['NUNOTA', 'NUMNOTA', 'CODVEND', 'CODPARC', 'DIA', 'MES', 'SEMANA', 'VLR'] as const;
const documentColumns = (alias: string): string =>
  `${alias}.NUNOTA AS NUNOTA, NVL(${alias}.NUMNOTA, 0) AS NUMNOTA, NVL(${alias}.CODVEND, 0) AS CODVEND, NVL(${alias}.CODPARC, 0) AS CODPARC,` +
  ` TO_CHAR(${alias}.DTNEG, 'YYYY-MM-DD') AS DIA, TO_CHAR(${alias}.DTNEG, 'YYYY-MM') AS MES,` +
  ` TO_CHAR(TRUNC(${alias}.DTNEG, 'IW'), 'YYYY-MM-DD') AS SEMANA, ROUND(NVL(${alias}.VLRNOTA, 0) - NVL(${alias}.VLRIPI, 0), 2) AS VLR`;

function day(row: RowReader, column: string): string {
  const value = row.text(column);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : row.reject(column, 'is not a YYYY-MM-DD date');
}

function documentOf(row: RowReader): Omit<ManagementDocument, 'orderId' | 'fromEarlier' | 'billedMonth'> {
  return {
    documentId: row.int('NUNOTA'),
    number: row.int('NUMNOTA'),
    sellerCode: row.int('CODVEND'),
    customerCode: row.int('CODPARC'),
    date: day(row, 'DIA'),
    month: month(row, 'MES'),
    weekStart: day(row, 'SEMANA'),
    amount: row.signedDecimal('VLR'),
  };
}

/** One row per invoiced note, with the order it came from (the smallest origin when there are several). */
export function managementInvoicedSpec(since: string): EntitySpec<ManagementDocument> {
  const origin = 'FROM TGFVAR R INNER JOIN TGFCAB P ON P.NUNOTA = R.NUNOTAORIG WHERE R.NUNOTA = C.NUNOTA AND P.TIPMOV = \'P\'';
  const inner =
    `SELECT ${documentColumns('C')},` +
    ` CASE WHEN EXISTS (SELECT 1 ${origin} AND P.DTNEG < TRUNC(C.DTNEG, 'MM')) THEN 1 ELSE 0 END AS ANTERIOR,` +
    ` (SELECT MIN(R.NUNOTAORIG) ${origin}) AS NUPEDIDO,` +
    ` (SELECT TO_CHAR(MIN(P.DTNEG), 'YYYY-MM-DD') ${origin}) AS DIAPEDIDO FROM ${INVOICED_FROM} WHERE ${invoicedWhere(since)}`;
  const columns = [...DOCUMENT_COLUMNS, 'ANTERIOR', 'NUPEDIDO', 'DIAPEDIDO'];
  return {
    entity: 'managementInvoiced',
    table: `(${inner}) X`,
    select: columns,
    columns,
    orderBy: 'NUNOTA',
    map: (row) => ({ ...documentOf(row), orderId: row.nullableInt('NUPEDIDO'), orderDate: row.nullableText('DIAPEDIDO'), fromEarlier: row.int('ANTERIOR') === 1, billedMonth: null }),
    keyOf: (r) => [r.documentId],
  };
}

const RELEASED_NOTE = "N.TIPMOV = 'V' AND N.STATUSNOTA = 'L' AND NVL(N.CANCELADO, 'N') <> 'S'";
const UNRELEASED_NOTE = "N.TIPMOV = 'V' AND N.STATUSNOTA <> 'L' AND NVL(N.CANCELADO, 'N') <> 'S'";

/**
 * Quantity of the order item `I` still in the company, `order` being the alias of its header: what was ordered less what released
 * notes attended while the item is pending (a cut item is gone); otherwise what only unreleased notes hold. The one rule for
 * "Pedidos na empresa" and for its forecast commission.
 */
function openQuantity(order: string): string {
  const attended = (rule: string): string =>
    'NVL((SELECT SUM(R.QTDATENDIDA) FROM TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA' +
    ` WHERE R.NUNOTAORIG = I.NUNOTA AND R.SEQUENCIAORIG = I.SEQUENCIA AND ${rule}), 0)`;
  return (
    `CASE WHEN NVL(I.PENDENTE, 'N') = 'S' AND NVL(${order}.PENDENTE, 'N') = 'S' THEN GREATEST(NVL(I.QTDNEG, 0) - ${attended(RELEASED_NOTE)}, 0)` +
    ` ELSE LEAST(${attended(UNRELEASED_NOTE)}, NVL(I.QTDNEG, 0)) END`
  );
}

/**
 * Orders not invoiced in their own month, in parts (owner 2026-12-11): one row for the value invoiced in each later month and one
 * for what is still open, so a partly invoiced order only counts what was invoiced. The invoiced part of an order is its share
 * of each note, by item value; the open part is the order's value in proportion to the items not attended yet (cut items are
 * gone). An attendance by a note that is not released still counts as open. Open orders come in whatever their age; the inner
 * bound (pending, or placed up to a year before the window) only avoids scanning the whole order history for notes.
 */
export function managementOrderSpec(topCodes: readonly number[], since: string): EntitySpec<ManagementDocument> {
  const orders =
    `P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (${topCodes.join(', ')})` +
    ` AND (NVL(P.PENDENTE, 'N') = 'S' OR P.DTNEG >= ADD_MONTHS(TO_DATE('${since}', 'YYYY-MM-DD'), -12))`;
  const noteValue = (alias: string): string => `NVL(${alias}.VLRNOTA, 0) - NVL(${alias}.VLRIPI, 0)`;
  const itemValue = (alias: string): string => `NVL(${alias}.VLRTOT, 0) - NVL(${alias}.VLRDESC, 0)`;
  const billed =
    'SELECT L.NUPED, L.MESFAT, SUM(L.VLNOTA * L.PARTE / NULLIF(L.TOTAL, 0)) AS VLR FROM (' +
    `SELECT R.NUNOTAORIG AS NUPED, TRUNC(N.DTNEG, 'MM') AS MESFAT, ${noteValue('N')} AS VLNOTA,` +
    ` (${itemValue('I')}) * NVL(R.QTDATENDIDA, 0) / NULLIF(SUM(NVL(R.QTDATENDIDA, 0)) OVER (PARTITION BY R.NUNOTA, R.SEQUENCIA), 0) AS PARTE,` +
    ` (SELECT SUM(${itemValue('J')}) FROM TGFITE J WHERE J.NUNOTA = N.NUNOTA) AS TOTAL` +
    ' FROM TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA' +
    ' INNER JOIN TGFTOP T ON T.CODTIPOPER = N.CODTIPOPER AND T.DHALTER = N.DHTIPOPER' +
    ' INNER JOIN TGFITE I ON I.NUNOTA = R.NUNOTA AND I.SEQUENCIA = R.SEQUENCIA' +
    ` INNER JOIN TGFCAB P ON P.NUNOTA = R.NUNOTAORIG WHERE ${RELEASED_NOTE} AND T.ATUALFIN = 1 AND ${orders}) L GROUP BY L.NUPED, L.MESFAT`;
  const open =
    'SELECT X.NUPED, CAST(NULL AS DATE) AS MESFAT, MAX(X.VLPED) * SUM(X.RESTO) / NULLIF(SUM(X.ITEM), 0) AS VLR FROM (' +
    `SELECT P.NUNOTA AS NUPED, ${noteValue('P')} AS VLPED, (${itemValue('I')}) AS ITEM,` +
    ` (${itemValue('I')}) * (${openQuantity('P')}) / NULLIF(I.QTDNEG, 0) AS RESTO` +
    ` FROM TGFCAB P INNER JOIN TGFITE I ON I.NUNOTA = P.NUNOTA WHERE ${orders}) X GROUP BY X.NUPED`;
  const inner =
    'SELECT H.NUNOTA AS NUNOTA, NVL(H.NUMNOTA, 0) AS NUMNOTA, NVL(H.CODVEND, 0) AS CODVEND, NVL(H.CODPARC, 0) AS CODPARC,' +
    ` TO_CHAR(H.DTNEG, 'YYYY-MM-DD') AS DIA, TO_CHAR(H.DTNEG, 'YYYY-MM') AS MES, TO_CHAR(TRUNC(H.DTNEG, 'IW'), 'YYYY-MM-DD') AS SEMANA,` +
    " ROUND(U.VLR, 2) AS VLR, TRUNC(H.DTNEG, 'MM') AS MESPED, U.MESFAT AS MESFAT" +
    ` FROM (${billed} UNION ALL ${open}) U INNER JOIN TGFCAB H ON H.NUNOTA = U.NUPED`;
  return {
    entity: 'managementOrders',
    table: `(${inner}) X`,
    select: [...DOCUMENT_COLUMNS, "TO_CHAR(MESFAT, 'YYYY-MM') AS MF"],
    columns: [...DOCUMENT_COLUMNS, 'MF'],
    where: `VLR > 0 AND (MESFAT IS NULL OR (MESFAT > MESPED AND MESFAT >= TO_DATE('${since}', 'YYYY-MM-DD')))`,
    orderBy: 'NUNOTA, MESFAT',
    map: (row) => {
      const document = documentOf(row);
      return { ...document, orderId: document.documentId, fromEarlier: false, billedMonth: row.nullableText('MF') === null ? null : month(row, 'MF') };
    },
    // The open part has no month and the ERP sorts it after every month (`ORDER BY ... MESFAT`, nulls last).
    keyOf: (r) => [r.documentId, r.billedMonth === null ? Number.MAX_SAFE_INTEGER : monthKey(r.billedMonth)],
  };
}

export function managementProductSpec(since: string): EntitySpec<ManagementProductBucket> {
  const monthExpression = "TO_CHAR(C.DTNEG, 'YYYY-MM')";
  return {
    entity: 'managementProducts',
    table: `${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA`,
    select: ['NVL(C.CODVEND, 0) AS CODVEND', `${monthExpression} AS MES`, 'I.CODPROD AS CODPROD', `${cents(ITEM_VALUE)} AS VLR`],
    columns: ['CODVEND', 'MES', 'CODPROD', 'VLR'],
    where: invoicedWhere(since),
    groupBy: `NVL(C.CODVEND, 0), ${monthExpression}, I.CODPROD`,
    orderBy: 'CODVEND, MES, CODPROD',
    map: (row) => ({ sellerCode: row.int('CODVEND'), month: month(row, 'MES'), productCode: row.int('CODPROD'), value: row.decimal('VLR') }),
    keyOf: (r) => [r.sellerCode, monthKey(r.month), r.productCode],
  };
}

/**
 * What each customer bought per month over the whole history: the invoiced notes (§9.77 rule) and, when the installation
 * configures them, the receivable titles of the operations that hold the imported history.
 */
export function managementPurchaseSpec(legacyTopCodes: readonly number[]): EntitySpec<ManagementPurchaseMonth> {
  const notes =
    `SELECT C.CODPARC AS CODPARC, TO_CHAR(C.DTNEG, 'YYYY-MM') AS MES, ${NOTE_VALUE} AS VALOR, 'N' || C.NUNOTA AS DOC` +
    ` FROM ${INVOICED_FROM} WHERE ${INVOICED_RULE} AND C.CODPARC > 0`;
  // The imported history holds one title per instalment (a sale is counted once) and only covers the time before the ERP
  // held notes: it is read up to the end of the first month with invoiced notes; later stray titles are not sales.
  const cutover = `SELECT ADD_MONTHS(TRUNC(MIN(C.DTNEG), 'MM'), 1) FROM ${INVOICED_FROM} WHERE ${INVOICED_RULE}`;
  const history =
    legacyTopCodes.length === 0
      ? ''
      : " UNION ALL SELECT F.CODPARC AS CODPARC, TO_CHAR(F.DTNEG, 'YYYY-MM') AS MES, NVL(F.VLRDESDOB, 0) AS VALOR, 'H' || F.CODPARC || '/' || F.NUMNOTA || '/' || TO_CHAR(F.DTNEG, 'YYYYMMDD') AS DOC FROM TGFFIN F" +
        ` WHERE F.RECDESP = 1 AND F.CODTIPOPER IN (${legacyTopCodes.join(', ')}) AND F.CODPARC > 0 AND F.DTNEG IS NOT NULL` +
        ` AND F.DTNEG < NVL((${cutover}), DATE '9999-01-01')`;
  return {
    entity: 'managementPurchases',
    table: `(${notes}${history}) X`,
    select: ['CODPARC', 'MES', `${cents('VALOR')} AS VLR`, 'COUNT(DISTINCT DOC) AS QTD'],
    columns: ['CODPARC', 'MES', 'VLR', 'QTD'],
    groupBy: 'CODPARC, MES',
    orderBy: 'CODPARC, MES',
    map: (row) => ({ customerCode: row.int('CODPARC'), month: month(row, 'MES'), amount: row.decimal('VLR'), documents: row.int('QTD') }),
    keyOf: (r) => [r.customerCode, monthKey(r.month)],
  };
}

/** One month `[from, to)` of invoiced item value per customer and product. */
export function managementCustomerProductSpec(from: string, to: string): EntitySpec<ManagementCustomerProductMonth> {
  const monthExpression = "TO_CHAR(C.DTNEG, 'YYYY-MM')";
  return {
    entity: 'managementCustomerProducts',
    table: `${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA`,
    select: [`${monthExpression} AS MES`, 'C.CODPARC AS CODPARC', 'I.CODPROD AS CODPROD', `${cents(ITEM_VALUE)} AS VLR`],
    columns: ['MES', 'CODPARC', 'CODPROD', 'VLR'],
    where: `${invoicedWhere(from)} AND C.CODPARC > 0 AND C.DTNEG < TO_DATE('${to}', 'YYYY-MM-DD')`,
    groupBy: `${monthExpression}, C.CODPARC, I.CODPROD`,
    orderBy: 'MES, CODPARC, CODPROD',
    map: (row) => ({ month: month(row, 'MES'), customerCode: row.int('CODPARC'), productCode: row.int('CODPROD'), amount: row.decimal('VLR') }),
    keyOf: (r) => [monthKey(r.month), r.customerCode, r.productCode],
  };
}

/**
 * Own stock per product (`TGFEST`): the company's own goods (`TIPO = 'P'`, no third party), every company and location.
 * NEEDS VALIDATION of the filters with the production/finance team (owner view, 2026-12-17).
 */
export function ownerStockSpec(): EntitySpec<OwnerStock> {
  return {
    entity: 'ownerStock',
    table: 'TGFEST E',
    select: ['E.CODPROD AS CODPROD', 'ROUND(SUM(NVL(E.ESTOQUE, 0)), 4) AS EST', 'ROUND(SUM(NVL(E.RESERVADO, 0)), 4) AS RES'],
    columns: ['CODPROD', 'EST', 'RES'],
    where: "NVL(E.TIPO, 'P') = 'P' AND NVL(E.CODPARC, 0) = 0 AND E.CODPROD > 0",
    groupBy: 'E.CODPROD',
    orderBy: 'CODPROD',
    map: (row) => ({ productCode: row.int('CODPROD'), onHand: row.signedDecimal('EST'), reserved: row.signedDecimal('RES') }),
    keyOf: (r) => [r.productCode],
  };
}

/** Quantity and value invoiced per product since `since` (the invoiced-note rule of the panel). */
export function ownerSoldProductSpec(since: string): EntitySpec<OwnerSoldProduct> {
  return {
    entity: 'ownerSoldProducts',
    table: `${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA`,
    select: ['I.CODPROD AS CODPROD', 'GREATEST(ROUND(SUM(NVL(I.QTDNEG, 0)), 4), 0) AS QTD', `${cents(ITEM_VALUE)} AS VLR`],
    columns: ['CODPROD', 'QTD', 'VLR'],
    where: `${invoicedWhere(since)} AND I.SEQUENCIA > 0 AND I.CODPROD > 0`,
    groupBy: 'I.CODPROD',
    orderBy: 'CODPROD',
    map: (row) => ({ productCode: row.int('CODPROD'), quantity: row.decimal('QTD'), value: row.decimal('VLR') }),
    keyOf: (r) => [r.productCode],
  };
}

/** Every item of the orders first invoiced since `since`, with what released invoices attended. */
export function ownerOrderLineSpec(topCodes: readonly number[], since: string): EntitySpec<OwnerOrderLine> {
  const released = `${RELEASED_NOTE} AND T.ATUALFIN = 1`;
  const notes = 'TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA INNER JOIN TGFTOP T ON T.CODTIPOPER = N.CODTIPOPER AND T.DHALTER = N.DHTIPOPER';
  const inner =
    'SELECT I.NUNOTA AS NUNOTA, I.SEQUENCIA AS SEQUENCIA, I.CODPROD AS CODPROD, TO_CHAR(F.DIA, \'YYYY-MM-DD\') AS DIAFAT,' +
    ' ROUND(I.QTDNEG, 4) AS QTD,' +
    ' ROUND(NVL(A.ATE, 0), 4) AS ATE,' +
    ` GREATEST(ROUND((${ITEM_VALUE}) / I.QTDNEG, 6), 0) AS VLUN, CASE WHEN NVL(P.PENDENTE, 'N') = 'S' THEN 0 ELSE 1 END AS FECHADO` +
    ' FROM TGFCAB P INNER JOIN TGFITE I ON I.NUNOTA = P.NUNOTA INNER JOIN (' +
    `SELECT R.NUNOTAORIG AS NUPED, MIN(N.DTNEG) AS DIA FROM ${notes} WHERE ${released} GROUP BY R.NUNOTAORIG` +
    ') F ON F.NUPED = P.NUNOTA' +
    // Attended quantity summed once for all items: a sum per item was too slow to finish in production.
    ` LEFT JOIN (SELECT R.NUNOTAORIG AS NUPED, R.SEQUENCIAORIG AS SEQPED, SUM(R.QTDATENDIDA) AS ATE FROM ${notes} WHERE ${released} GROUP BY R.NUNOTAORIG, R.SEQUENCIAORIG) A` +
    ' ON A.NUPED = I.NUNOTA AND A.SEQPED = I.SEQUENCIA' +
    ` WHERE P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (${topCodes.join(', ')})` +
    ` AND F.DIA >= TO_DATE('${since}', 'YYYY-MM-DD') AND I.SEQUENCIA > 0 AND I.CODPROD > 0 AND I.QTDNEG > 0`;
  return {
    entity: 'ownerOrderLines',
    table: `(${inner}) X`,
    select: ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'DIAFAT', 'QTD', 'ATE', 'VLUN', 'FECHADO'],
    columns: ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'DIAFAT', 'QTD', 'ATE', 'VLUN', 'FECHADO'],
    orderBy: 'NUNOTA, SEQUENCIA',
    map: (row) => ({
      documentId: row.int('NUNOTA'),
      sequence: row.int('SEQUENCIA'),
      productCode: row.int('CODPROD'),
      invoiceDay: day(row, 'DIAFAT'),
      orderedQuantity: row.decimal('QTD'),
      deliveredQuantity: row.decimal('ATE'),
      unitNet: row.decimal('VLUN'),
      closed: row.int('FECHADO') === 1,
    }),
    keyOf: (r) => [r.documentId, r.sequence],
  };
}

/**
 * Products removed (`TGFITE_EXC`) from orders first invoiced since `since` that are no longer on the order; only the last
 * removal of each product per order (structure validated in production, `docs/sankhya-spike.md` §9.80).
 */
export function ownerExcludedItemSpec(topCodes: readonly number[], since: string): EntitySpec<OwnerExcludedItem> {
  const released = `${RELEASED_NOTE} AND T.ATUALFIN = 1`;
  const notes = 'TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA INNER JOIN TGFTOP T ON T.CODTIPOPER = N.CODTIPOPER AND T.DHALTER = N.DHTIPOPER';
  const inner =
    "SELECT X.NUNOTA AS NUNOTA, X.CODPROD AS CODPROD, TO_CHAR(F.DIA, 'YYYY-MM-DD') AS DIAFAT, ROUND(X.QTDNEG, 4) AS QTD," +
    ' GREATEST(ROUND(NVL(X.VLRTOT, 0) - NVL(X.VLRDESC, 0), 2), 0) AS VLR,' +
    ' ROW_NUMBER() OVER (PARTITION BY X.NUNOTA, X.CODPROD ORDER BY X.DHEXCLUSAO DESC, X.SEQUENCIA DESC) AS ORDEM' +
    ' FROM TGFITE_EXC X INNER JOIN TGFCAB P ON P.NUNOTA = X.NUNOTA INNER JOIN (' +
    `SELECT R.NUNOTAORIG AS NUPED, MIN(N.DTNEG) AS DIA FROM ${notes} WHERE ${released} GROUP BY R.NUNOTAORIG` +
    ') F ON F.NUPED = P.NUNOTA' +
    ` WHERE P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (${topCodes.join(', ')})` +
    ` AND F.DIA >= TO_DATE('${since}', 'YYYY-MM-DD') AND X.SEQUENCIA > 0 AND X.CODPROD > 0 AND X.QTDNEG > 0` +
    ' AND NOT EXISTS (SELECT 1 FROM TGFITE I WHERE I.NUNOTA = X.NUNOTA AND I.CODPROD = X.CODPROD)';
  return {
    entity: 'ownerExcludedItems',
    table: `(SELECT * FROM (${inner}) Y WHERE ORDEM = 1) X`,
    select: ['NUNOTA', 'CODPROD', 'DIAFAT', 'QTD', 'VLR'],
    columns: ['NUNOTA', 'CODPROD', 'DIAFAT', 'QTD', 'VLR'],
    orderBy: 'NUNOTA, CODPROD',
    map: (row) => ({
      documentId: row.int('NUNOTA'),
      productCode: row.int('CODPROD'),
      invoiceDay: day(row, 'DIAFAT'),
      quantity: row.decimal('QTD'),
      value: row.decimal('VLR'),
    }),
    keyOf: (r) => [r.documentId, r.productCode],
  };
}

/** Items that count for commission: released sales and returns of operations that update commission. Returns are negative. */
const COMMISSION_FROM = `${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA`;
const COMMISSION_RULE = "C.TIPMOV IN ('V', 'D') AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND T.ATUALCOM = 'C'";
const COMMISSION_SIGN = "(CASE WHEN C.TIPMOV = 'D' THEN -1 ELSE 1 END)";

/** Parent group of the item's product, 0 when there is none (-999999999 marks a root group). Outer joins: no item is lost. */
const PARENT_GROUP_JOIN = ' LEFT JOIN TGFPRO PR ON PR.CODPROD = I.CODPROD LEFT JOIN TGFGRU GR ON GR.CODGRUPOPROD = PR.CODGRUPOPROD';
const PARENT_GROUP = 'CASE WHEN GR.CODGRUPAI IS NULL OR GR.CODGRUPAI = -999999999 THEN 0 ELSE GR.CODGRUPAI END';

/**
 * The ERP function is applied per item of `from`/`where`, then summed by document, parent product group, item discount, promo
 * flag and effective rate (the rate split keeps the note rows exactly as the function paid each item).
 */
function commissionLineSpec(
  entity: 'managementCommission' | 'managementOpenCommission',
  commissionFunction: string,
  promoTopCodes: readonly number[],
  sign: string,
  from: string,
  where: string,
  /** What each item is worth for the commission: its whole value, or the part of it that counts. */
  value: string = ITEM_VALUE,
): EntitySpec<ManagementCommissionLine> {
  const promo = promoTopCodes.length === 0 ? '0' : `CASE WHEN C.CODTIPOPER IN (${promoTopCodes.join(', ')}) THEN 1 ELSE 0 END`;
  const items =
    `SELECT C.NUNOTA AS NUNOTA, NVL(C.NUMNOTA, 0) AS NUMNOTA, NVL(C.CODVEND, 0) AS CODVEND, NVL(C.CODPARC, 0) AS CODPARC,` +
    ` TO_CHAR(C.DTNEG, 'YYYY-MM-DD') AS DIA, TO_CHAR(C.DTNEG, 'YYYY-MM') AS MES, ${promo} AS PROMO,` +
    ` ${PARENT_GROUP} AS GRUPO, ROUND(NVL(I.PERCDESC, 0), 8) AS DESCONTO,` +
    ` ${sign}(${value}) AS VALOR,` +
    ` ${sign}NVL(${commissionFunction}(C.CODVEND, ${value}, I.PERCDESC, I.CODPROD), 0) AS COM` +
    ` FROM ${from}${PARENT_GROUP_JOIN} WHERE ${where}`;
  const rated =
    'SELECT NUNOTA, NUMNOTA, CODVEND, CODPARC, DIA, MES, PROMO, GRUPO, DESCONTO, VALOR, COM,' +
    ` CASE WHEN VALOR = 0 THEN 0 ELSE ROUND(COM / VALOR * 100, 1) END AS TAXA FROM (${items}) Y`;
  const identity = ['NUNOTA', 'GRUPO', 'DESCONTO', 'PROMO', 'TAXA', 'NUMNOTA', 'CODVEND', 'CODPARC', 'DIA', 'MES'];
  return {
    entity,
    table: `(${rated}) X`,
    select: [
      ...identity,
      'COUNT(*) AS ITENS',
      'ROUND(SUM(VALOR), 2) AS BASE',
      'ROUND(SUM(DESCONTO * VALOR), 4) AS PESO',
      'ROUND(SUM(COM), 2) AS COMISSAO',
    ],
    columns: [...identity, 'ITENS', 'BASE', 'PESO', 'COMISSAO'],
    groupBy: identity.join(', '),
    orderBy: 'NUNOTA, GRUPO, DESCONTO, PROMO, TAXA',
    map: (row) => ({
      documentId: row.int('NUNOTA'),
      number: row.int('NUMNOTA'),
      sellerCode: row.int('CODVEND'),
      customerCode: row.int('CODPARC'),
      date: day(row, 'DIA'),
      month: month(row, 'MES'),
      promo: row.int('PROMO') === 1,
      productGroup: row.int('GRUPO'),
      discountPercent: row.signedDecimal('DESCONTO', 8),
      ratePercent: row.signedDecimal('TAXA'),
      items: row.int('ITENS'),
      base: row.signedDecimal('BASE'),
      discountWeight: row.signedDecimal('PESO'),
      commission: row.signedDecimal('COMISSAO'),
    }),
    keyOf: (r) => [r.documentId, r.productGroup, Number(r.discountPercent), r.promo ? 1 : 0, Number(r.ratePercent)],
  };
}

/** One month `[from, to)` of invoiced sales and returns. */
export function managementCommissionSpec(
  commissionFunction: string,
  promoTopCodes: readonly number[],
  from: string,
  to: string,
): EntitySpec<ManagementCommissionLine> {
  return commissionLineSpec(
    'managementCommission',
    commissionFunction,
    promoTopCodes,
    `${COMMISSION_SIGN} * `,
    COMMISSION_FROM,
    `${COMMISSION_RULE} AND C.DTNEG >= TO_DATE('${from}', 'YYYY-MM-DD') AND C.DTNEG < TO_DATE('${to}', 'YYYY-MM-DD')`,
  );
}

/**
 * Items of the orders still in the company, whatever their age, by what is still open of each (`openQuantity`): of a partly
 * invoiced order only the rest, so nothing already invoiced is counted again. The function receives that part's value.
 */
export function managementOpenCommissionSpec(
  commissionFunction: string,
  promoTopCodes: readonly number[],
  topCodes: readonly number[],
): EntitySpec<ManagementCommissionLine> {
  const open = openQuantity('C');
  const held = `EXISTS (SELECT 1 FROM TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA WHERE R.NUNOTAORIG = C.NUNOTA AND ${UNRELEASED_NOTE})`;
  return commissionLineSpec(
    'managementOpenCommission',
    commissionFunction,
    promoTopCodes,
    '',
    'TGFCAB C INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA',
    `C.TIPMOV = 'P' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.CODTIPOPER IN (${topCodes.join(', ')})` +
      ` AND (NVL(C.PENDENTE, 'N') = 'S' OR ${held}) AND (${open}) > 0`,
    `(${ITEM_VALUE}) * (${open}) / NULLIF(I.QTDNEG, 0)`,
  );
}

/** Active rules of both kinds (`I` per item, `F` over the month's invoicing); children are filtered by their header. */
const ACTIVE_RULE = "R.ATIVO = 'S' AND R.TIPCOM IN ('I', 'F')";

export interface CommissionRuleHeaderRow {
  readonly code: number;
  readonly name: string;
  readonly kind: 'item' | 'billing';
}
export interface CommissionRuleBandRow {
  readonly ruleCode: number;
  readonly id: number;
  readonly rate: string;
  readonly rateType: 'percent' | 'fixed';
  readonly basis: 'discount' | 'value';
  readonly ceiling: string;
}
export interface CommissionRuleMemberRow {
  readonly ruleCode: number;
  readonly code: number;
}

export function commissionRuleHeaderSpec(ruleTable: string): EntitySpec<CommissionRuleHeaderRow> {
  return {
    entity: 'managementCommissionRules',
    table: `${ruleTable} R`,
    select: ['R.CODREG AS CODREG', 'R.DESCRICAO AS DESCRICAO', 'R.TIPCOM AS TIPCOM'],
    columns: ['CODREG', 'DESCRICAO', 'TIPCOM'],
    where: ACTIVE_RULE,
    orderBy: 'CODREG',
    map: (row) => {
      const code = row.int('CODREG');
      return { code, name: row.nullableText('DESCRICAO') ?? String(code), kind: row.text('TIPCOM') === 'I' ? 'item' : 'billing' };
    },
    keyOf: (r) => [r.code],
  };
}

/** A band without a ceiling never matches in the function's comparison, so it is not read. */
export function commissionRuleBandSpec(ruleTable: string): EntitySpec<CommissionRuleBandRow> {
  return {
    entity: 'managementCommissionRules',
    table: `${ruleTable}FAI F INNER JOIN ${ruleTable} R ON R.CODREG = F.CODREG`,
    select: [
      'F.CODREG AS CODREG',
      'F.ID AS ID',
      'ROUND(NVL(F.COMISSAO, 0), 4) AS COMISSAO',
      'F.TIPCOMI AS TIPCOMI',
      'F.TIPFAT AS TIPFAT',
      'ROUND(F.VLRFAI, 4) AS VLRFAI',
    ],
    columns: ['CODREG', 'ID', 'COMISSAO', 'TIPCOMI', 'TIPFAT', 'VLRFAI'],
    where: `${ACTIVE_RULE} AND F.VLRFAI IS NOT NULL`,
    orderBy: 'CODREG, ID',
    map: (row) => ({
      ruleCode: row.int('CODREG'),
      id: row.int('ID'),
      rate: row.signedDecimal('COMISSAO'),
      rateType: row.nullableText('TIPCOMI') === 'P' ? 'percent' : 'fixed',
      basis: row.nullableText('TIPFAT') === 'D' ? 'discount' : 'value',
      ceiling: row.signedDecimal('VLRFAI'),
    }),
    keyOf: (r) => [r.ruleCode, r.id],
  };
}

function commissionRuleMemberSpec(ruleTable: string, suffix: 'GRP' | 'VEN', column: 'CODGRUPOPROD' | 'CODVEND'): EntitySpec<CommissionRuleMemberRow> {
  return {
    entity: 'managementCommissionRules',
    table: `${ruleTable}${suffix} M INNER JOIN ${ruleTable} R ON R.CODREG = M.CODREG`,
    select: ['M.CODREG AS CODREG', `M.${column} AS ${column}`],
    columns: ['CODREG', column],
    where: `${ACTIVE_RULE} AND M.${column} IS NOT NULL`,
    groupBy: `M.CODREG, M.${column}`,
    orderBy: `CODREG, ${column}`,
    map: (row) => ({ ruleCode: row.int('CODREG'), code: row.int(column) }),
    keyOf: (r) => [r.ruleCode, r.code],
  };
}
export const commissionRuleGroupSpec = (ruleTable: string) => commissionRuleMemberSpec(ruleTable, 'GRP', 'CODGRUPOPROD');
export const commissionRuleSellerSpec = (ruleTable: string) => commissionRuleMemberSpec(ruleTable, 'VEN', 'CODVEND');

/**
 * One month `[from, to)` of invoiced item value per seller of the note, customer and product (ABC curve).
 *
 * The month of the panel (Faturado) is the note value (VLRNOTA - VLRIPI): it carries what the items do not (freight in the header,
 * the ICMS the operation relieves). So the value of each item is its share of the note value (item / sum of the items of the note),
 * in cents, and the cent that rounding leaves goes to the first item: the products of a note always add up to the note, and the
 * curve of a month to the invoiced of the month.
 */
export function managementItemSaleSpec(from: string, to: string): EntitySpec<ManagementItemSale> {
  const itemValue = `(${ITEM_VALUE})`;
  const shared =
    `SELECT C.NUNOTA AS NUNOTA, C.DTNEG AS DTNEG, NVL(C.CODVEND, 0) AS CODVEND, C.CODPARC AS CODPARC, I.CODPROD AS CODPROD, ` +
    `${itemValue} AS ITEM, ROUND(${NOTE_VALUE}, 2) AS NOTA, SUM(${itemValue}) OVER (PARTITION BY C.NUNOTA) AS SOMA, ` +
    `ROW_NUMBER() OVER (PARTITION BY C.NUNOTA ORDER BY I.SEQUENCIA) AS POS FROM ${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA ` +
    `WHERE ${invoicedWhere(from)} AND C.CODPARC > 0 AND C.DTNEG < TO_DATE('${to}', 'YYYY-MM-DD')`;
  const share = `SELECT S.*, ROUND(CASE WHEN S.SOMA = 0 THEN S.ITEM ELSE S.ITEM * S.NOTA / S.SOMA END, 2) AS PARTE FROM (${shared}) S`;
  const inner =
    `SELECT P.NUNOTA AS NUNOTA, P.DTNEG AS DTNEG, P.CODVEND AS CODVEND, P.CODPARC AS CODPARC, P.CODPROD AS CODPROD, ` +
    `P.PARTE + CASE WHEN P.POS = 1 THEN P.NOTA - SUM(P.PARTE) OVER (PARTITION BY P.NUNOTA) ELSE 0 END AS VALOR FROM (${share}) P`;
  const monthExpression = "TO_CHAR(DTNEG, 'YYYY-MM')";
  return {
    entity: 'managementItemSales',
    table: `(${inner}) X`,
    select: [`${monthExpression} AS MES`, 'CODVEND', 'CODPARC', 'CODPROD', 'ROUND(SUM(VALOR), 2) AS VLR'],
    columns: ['MES', 'CODVEND', 'CODPARC', 'CODPROD', 'VLR'],
    groupBy: `${monthExpression}, CODVEND, CODPARC, CODPROD`,
    orderBy: 'MES, CODVEND, CODPARC, CODPROD',
    map: (row) => ({
      month: month(row, 'MES'),
      sellerCode: row.int('CODVEND'),
      customerCode: row.int('CODPARC'),
      productCode: row.int('CODPROD'),
      amount: row.signedDecimal('VLR'),
    }),
    keyOf: (r) => [monthKey(r.month), r.sellerCode, r.customerCode, r.productCode],
  };
}

/**
 * Description (TGFPRO.DESCRPROD, the column of the catalog read) of every product invoiced in `[from, to)`, with the same
 * invoiced-item rule as `managementItemSaleSpec`. One row per product; a blank description is not read.
 */
export function managementProductNameSpec(from: string, to: string): EntitySpec<ManagementProductName> {
  const sold =
    `SELECT DISTINCT I.CODPROD AS CODPROD FROM ${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA` +
    ` WHERE ${invoicedWhere(from)} AND C.CODPARC > 0 AND C.DTNEG < TO_DATE('${to}', 'YYYY-MM-DD')`;
  return {
    entity: 'managementProductNames',
    table: `(${sold}) D INNER JOIN TGFPRO P ON P.CODPROD = D.CODPROD`,
    select: ['P.CODPROD AS CODPROD', 'TRIM(P.DESCRPROD) AS DESCRPROD'],
    columns: ['CODPROD', 'DESCRPROD'],
    where: 'TRIM(P.DESCRPROD) IS NOT NULL',
    orderBy: 'CODPROD',
    map: (row) => {
      const name = row.nullableText('DESCRPROD');
      return name === null ? discardRow('blank product description', true) : { productCode: row.int('CODPROD'), name };
    },
    keyOf: (r) => [r.productCode],
  };
}

/** The ERP function over each seller's month total (same item base as the commission); zero results are left out. */
export function managementCommissionBillingSpec(billingFunction: string, since: string): EntitySpec<ManagementCommissionBilling> {
  const totals =
    `SELECT NVL(C.CODVEND, 0) AS CODVEND, TO_CHAR(C.DTNEG, 'YYYY-MM') AS MES, ROUND(SUM(${COMMISSION_SIGN} * (${ITEM_VALUE})), 2) AS TOTAL` +
    ` FROM ${COMMISSION_FROM} WHERE ${COMMISSION_RULE} AND C.DTNEG >= TO_DATE('${since}', 'YYYY-MM-DD')` +
    " GROUP BY NVL(C.CODVEND, 0), TO_CHAR(C.DTNEG, 'YYYY-MM')";
  const computed = `SELECT CODVEND, MES, ROUND(NVL(${billingFunction}(CODVEND, TOTAL), 0), 2) AS COMISSAO FROM (${totals}) Y`;
  return {
    entity: 'managementCommissionBilling',
    table: `(${computed}) X`,
    select: ['CODVEND', 'MES', 'COMISSAO'],
    columns: ['CODVEND', 'MES', 'COMISSAO'],
    where: 'COMISSAO <> 0',
    orderBy: 'CODVEND, MES',
    map: (row) => ({ sellerCode: row.int('CODVEND'), month: month(row, 'MES'), commission: row.signedDecimal('COMISSAO') }),
    keyOf: (r) => [r.sellerCode, monthKey(r.month)],
  };
}

/** Seller identity. No password, e-mail or session column is ever selected; of the user only its name. */
export function managementSellerSpec(config: ManagementSellerConfig): EntitySpec<ManagementSellerProfile> {
  const outsideManagers = config.managerGroupCode === null ? '' : ` AND NVL(CODGRUPO, 0) <> ${config.managerGroupCode}`;
  const users = `(SELECT CODVEND, CASE WHEN COUNT(*) = 1 THEN MIN(NOMEUSU) END AS NOMEUSU FROM TSIUSU WHERE CODVEND > 0${outsideManagers} GROUP BY CODVEND)`;
  const group = config.sellerGroup;
  return {
    entity: 'managementSellers',
    table:
      `TGFVEN V LEFT JOIN ${users} U ON U.CODVEND = V.CODVEND` +
      ' LEFT JOIN TGFVEN S ON S.CODVEND = V.CODGER AND V.CODGER > 0 AND V.CODGER <> V.CODVEND' +
      ' LEFT JOIN TSIREG R ON R.CODREG = V.CODREG AND V.CODREG > 0' +
      (group === null ? '' : ` LEFT JOIN ${group.table} G ON G.CODGRUVEN = V.${group.field} AND V.${group.field} > 0`),
    select: [
      'V.CODVEND AS CODVEND',
      'V.APELIDO AS APELIDO',
      'U.NOMEUSU AS NOMEUSU',
      'S.CODVEND AS CODSUP',
      'S.APELIDO AS NOMESUP',
      'R.NOMEREG AS NOMEREG',
      `${group === null ? 'NULL' : 'G.CODGRUVEN'} AS CODGRUVEN`,
      `${group === null ? 'NULL' : 'G.DESCRICAO'} AS DESCRGRUVEN`,
    ],
    columns: ['CODVEND', 'APELIDO', 'NOMEUSU', 'CODSUP', 'NOMESUP', 'NOMEREG', 'CODGRUVEN', 'DESCRGRUVEN'],
    where: 'V.CODVEND > 0',
    orderBy: 'V.CODVEND',
    map: (row) => {
      const supervisorCode = row.nullableInt('CODSUP');
      const supervisorName = row.nullableText('NOMESUP');
      const groupCode = row.nullableInt('CODGRUVEN');
      const groupName = row.nullableText('DESCRGRUVEN');
      const sellerCode = row.int('CODVEND');
      return {
        sellerCode,
        nickname: row.nullableText('APELIDO') ?? String(sellerCode),
        userName: row.nullableText('NOMEUSU'),
        supervisorCode: supervisorName === null ? null : supervisorCode,
        supervisorName: supervisorCode === null ? null : supervisorName,
        regionName: row.nullableText('NOMEREG'),
        groupCode: groupName === null ? null : groupCode,
        groupName: groupCode === null ? null : groupName,
      };
    },
    keyOf: (r) => [r.sellerCode],
  };
}
