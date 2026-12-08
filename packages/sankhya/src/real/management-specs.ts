import { monthKey } from '../sales-history.js';
import type {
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
const invoicedWhere = (since: string): string =>
  `C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.DTNEG >= TO_DATE('${since}', 'YYYY-MM-DD')`;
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
    select: ['NVL(C.CODVEND, 0) AS CODVEND', `${monthExpression} AS MES`, 'I.CODPROD AS CODPROD', `${cents('NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)')} AS VLR`],
    columns: ['CODVEND', 'MES', 'CODPROD', 'VLR'],
    where: invoicedWhere(since),
    groupBy: `NVL(C.CODVEND, 0), ${monthExpression}, I.CODPROD`,
    orderBy: 'CODVEND, MES, CODPROD',
    map: (row) => ({ sellerCode: row.int('CODVEND'), month: month(row, 'MES'), productCode: row.int('CODPROD'), value: row.decimal('VLR') }),
    keyOf: (r) => [r.sellerCode, monthKey(r.month), r.productCode],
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
