import { monthKey } from '../sales-history.js';
import type {
  ManagementCommissionBilling,
  ManagementCommissionBucket,
  ManagementCustomerProductMonth,
  ManagementPurchaseMonth,
  ManagementOrderBalance,
  ManagementProductBucket,
  ManagementSalesBucket,
  ManagementSellerConfig,
  ManagementSellerProfile,
} from '../management.js';
import type { EntitySpec, RowReader } from './mapping.js';

/**
 * Management panel queries (rules validated read-only in production, 2026-12-08, docs/sankhya-spike.md). SELECT only,
 * aggregated in the ERP. Every interpolated value comes from the validators of `../management.js`.
 * Amounts are rounded to cents in the ERP (the source columns are floating point) and never negative.
 */

/** Invoiced note: a released, not cancelled sale whose operation version (TOP + DHALTER) updates the financial. Returns are not deducted. */
const INVOICED_FROM = 'TGFCAB C INNER JOIN TGFTOP T ON T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER';
const INVOICED_RULE = "C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S'";
const invoicedWhere = (since: string): string => `${INVOICED_RULE} AND C.DTNEG >= TO_DATE('${since}', 'YYYY-MM-DD')`;
const ITEM_VALUE = 'NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)';
const NOTE_VALUE = 'NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0)';
const cents = (expression: string): string => `GREATEST(ROUND(SUM(${expression}), 2), 0)`;

const OPEN_MONTH = '9999-12';

function month(row: RowReader, column: string): string {
  const value = row.text(column);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : row.reject(column, 'is not a YYYY-MM month');
}

export function managementInvoicedSpec(since: string): EntitySpec<ManagementSalesBucket> {
  // The "came from an earlier month's order" test is evaluated per note in the inner query, then summed outside.
  const fromEarlier =
    'CASE WHEN EXISTS (SELECT 1 FROM TGFVAR R INNER JOIN TGFCAB P ON P.NUNOTA = R.NUNOTAORIG' +
    ` WHERE R.NUNOTA = C.NUNOTA AND P.TIPMOV = 'P' AND P.DTNEG < TRUNC(C.DTNEG, 'MM')) THEN ${NOTE_VALUE} ELSE 0 END`;
  const inner =
    "SELECT NVL(C.CODVEND, 0) AS CODVEND, TO_CHAR(C.DTNEG, 'YYYY-MM') AS MES, TO_CHAR(TRUNC(C.DTNEG, 'IW'), 'YYYY-MM-DD') AS SEMANA," +
    ` ${NOTE_VALUE} AS VALOR, ${fromEarlier} AS ANTERIOR FROM ${INVOICED_FROM} WHERE ${invoicedWhere(since)}`;
  return {
    entity: 'managementInvoiced',
    table: `(${inner}) X`,
    select: ['CODVEND', 'MES', 'SEMANA', `${cents('VALOR')} AS VLRFAT`, `${cents('ANTERIOR')} AS VLRANT`],
    columns: ['CODVEND', 'MES', 'SEMANA', 'VLRFAT', 'VLRANT'],
    groupBy: 'CODVEND, MES, SEMANA',
    orderBy: 'CODVEND, MES, SEMANA',
    map: (row) => {
      const weekStart = row.text('SEMANA');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return row.reject('SEMANA', 'is not a YYYY-MM-DD date');
      return {
        sellerCode: row.int('CODVEND'),
        month: month(row, 'MES'),
        weekStart,
        invoiced: row.decimal('VLRFAT'),
        invoicedFromEarlier: row.decimal('VLRANT'),
      };
    },
    keyOf: (r) => [r.sellerCode, monthKey(r.month), Number(r.weekStart.replaceAll('-', ''))],
  };
}

/**
 * Orders not invoiced in their own month. `billed month` = month of the first not cancelled sale note linked to the order.
 * Open orders (no note, still pending) come in whatever their age. The inner bound (pending, or placed up to a year before
 * the window) only avoids scanning the whole order history for notes.
 */
export function managementOrderSpec(topCodes: readonly number[], since: string): EntitySpec<ManagementOrderBalance> {
  const billed =
    "(SELECT TRUNC(MIN(N.DTNEG), 'MM') FROM TGFVAR R INNER JOIN TGFCAB N ON N.NUNOTA = R.NUNOTA" +
    " WHERE R.NUNOTAORIG = P.NUNOTA AND N.TIPMOV = 'V' AND NVL(N.CANCELADO, 'N') <> 'S')";
  const inner =
    "SELECT NVL(P.CODVEND, 0) AS CODVEND, TRUNC(P.DTNEG, 'MM') AS MESPED, NVL(P.PENDENTE, 'N') AS PENDENTE," +
    ` NVL(P.VLRNOTA, 0) - NVL(P.VLRIPI, 0) AS VALOR, ${billed} AS MESFAT FROM TGFCAB P` +
    ` WHERE P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (${topCodes.join(', ')})` +
    ` AND (NVL(P.PENDENTE, 'N') = 'S' OR P.DTNEG >= ADD_MONTHS(TO_DATE('${since}', 'YYYY-MM-DD'), -12))`;
  const orderMonth = "TO_CHAR(MESPED, 'YYYY-MM')";
  const billedMonth = `NVL(TO_CHAR(MESFAT, 'YYYY-MM'), '${OPEN_MONTH}')`;
  return {
    entity: 'managementOrders',
    table: `(${inner}) X`,
    select: ['CODVEND', `${orderMonth} AS MP`, `${billedMonth} AS MF`, `${cents('VALOR')} AS VLR`],
    columns: ['CODVEND', 'MP', 'MF', 'VLR'],
    where: `(MESFAT IS NULL AND PENDENTE = 'S') OR (MESFAT > MESPED AND MESFAT >= TO_DATE('${since}', 'YYYY-MM-DD'))`,
    groupBy: `CODVEND, ${orderMonth}, ${billedMonth}`,
    orderBy: 'CODVEND, MP, MF',
    map: (row) => {
      const billedAt = month(row, 'MF');
      return { sellerCode: row.int('CODVEND'), orderMonth: month(row, 'MP'), billedMonth: billedAt === OPEN_MONTH ? null : billedAt, amount: row.decimal('VLR') };
    },
    keyOf: (r) => [r.sellerCode, monthKey(r.orderMonth), monthKey(r.billedMonth ?? OPEN_MONTH)],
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

/** Items that count for commission: released sales and returns of operations that update commission. Returns are negative. */
const COMMISSION_FROM = `${INVOICED_FROM} INNER JOIN TGFITE I ON I.NUNOTA = C.NUNOTA`;
const COMMISSION_RULE = "C.TIPMOV IN ('V', 'D') AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND T.ATUALCOM = 'C'";
const COMMISSION_SIGN = "(CASE WHEN C.TIPMOV = 'D' THEN -1 ELSE 1 END)";

/** One month `[from, to)`: the ERP function is applied per item, then summed by seller, applied rate and promo flag. */
export function managementCommissionSpec(
  commissionFunction: string,
  promoTopCodes: readonly number[],
  from: string,
  to: string,
): EntitySpec<ManagementCommissionBucket> {
  const promo = promoTopCodes.length === 0 ? '0' : `CASE WHEN C.CODTIPOPER IN (${promoTopCodes.join(', ')}) THEN 1 ELSE 0 END`;
  const items =
    `SELECT NVL(C.CODVEND, 0) AS CODVEND, TO_CHAR(C.DTNEG, 'YYYY-MM') AS MES, ${promo} AS PROMO, NVL(I.PERCDESC, 0) AS DESCONTO,` +
    ` ${COMMISSION_SIGN} * (${ITEM_VALUE}) AS VALOR,` +
    ` ${COMMISSION_SIGN} * NVL(${commissionFunction}(C.CODVEND, ${ITEM_VALUE}, I.PERCDESC, I.CODPROD), 0) AS COM` +
    ` FROM ${COMMISSION_FROM} WHERE ${COMMISSION_RULE}` +
    ` AND C.DTNEG >= TO_DATE('${from}', 'YYYY-MM-DD') AND C.DTNEG < TO_DATE('${to}', 'YYYY-MM-DD')`;
  const rated = `SELECT CODVEND, MES, PROMO, DESCONTO, VALOR, COM, CASE WHEN VALOR = 0 THEN 0 ELSE ROUND(COM / VALOR * 100, 1) END AS TAXA FROM (${items}) Y`;
  return {
    entity: 'managementCommission',
    table: `(${rated}) X`,
    select: [
      'CODVEND',
      'MES',
      'TAXA',
      'PROMO',
      'ROUND(MIN(DESCONTO), 2) AS DESCDE',
      'ROUND(MAX(DESCONTO), 2) AS DESCATE',
      'ROUND(SUM(VALOR), 2) AS BASE',
      'ROUND(SUM(DESCONTO * VALOR), 4) AS PESO',
      'ROUND(SUM(COM), 2) AS COMISSAO',
    ],
    columns: ['CODVEND', 'MES', 'TAXA', 'PROMO', 'DESCDE', 'DESCATE', 'BASE', 'PESO', 'COMISSAO'],
    groupBy: 'CODVEND, MES, TAXA, PROMO',
    orderBy: 'CODVEND, MES, TAXA, PROMO',
    map: (row) => ({
      sellerCode: row.int('CODVEND'),
      month: month(row, 'MES'),
      ratePercent: row.signedDecimal('TAXA'),
      promo: row.int('PROMO') === 1,
      discountFrom: row.signedDecimal('DESCDE'),
      discountTo: row.signedDecimal('DESCATE'),
      base: row.signedDecimal('BASE'),
      discountWeight: row.signedDecimal('PESO'),
      commission: row.signedDecimal('COMISSAO'),
    }),
    keyOf: (r) => [r.sellerCode, monthKey(r.month), Number(r.ratePercent), r.promo ? 1 : 0],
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
