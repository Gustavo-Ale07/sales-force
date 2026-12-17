import { checkCommissionLines, invoicedWeeksFromDocuments, isBillingOnlySeller, orderBalancesFromDocuments } from '@salesforce/domain';
import { describe, expect, it } from 'vitest';
import { FakeGateway, RealSankhyaGateway, SankhyaGatewayError, Secret } from '../src/index.js';
import { collect } from './support/gateway-contract.js';
import { MockSankhya, TEST_BASE_URL, TEST_CREDENTIALS, TEST_HOST, ok } from './support/mock-sankhya.js';

/** Management panel reads: generated SQL and row mapping. Synthetic values; the answers are canned per request. */

function setup(columns: readonly string[], pages: readonly (readonly unknown[])[][]) {
  const clock = { now: Date.parse('2026-11-20T12:00:00.000Z') };
  const mock = new MockSankhya({ tables: {}, clock });
  for (const page of pages) mock.forced.push(ok(columns, page));
  // A full last page (2 rows) makes the gateway ask for one more.
  if (pages.at(-1)?.length === 2) mock.forced.push(ok(columns, []));
  mock.forced.push(ok(['TOTAL'], [[pages.reduce((n, page) => n + page.length, 0)]]));
  const gateway = new RealSankhyaGateway({
    baseUrl: TEST_BASE_URL,
    allowedHosts: [TEST_HOST],
    environmentKind: 'sandbox',
    credentials: {
      clientId: new Secret(TEST_CREDENTIALS.clientId),
      clientSecret: new Secret(TEST_CREDENTIALS.clientSecret),
      xToken: new Secret(TEST_CREDENTIALS.xToken),
    },
    transport: mock.transport,
    now: () => clock.now,
    pageSize: 2,
  });
  const sql = (): string[] => mock.queries().map((q) => q.sql ?? '');
  return { gateway, sql, mock };
}

const read = async <T>(snapshot: AsyncIterable<readonly T[]>): Promise<T[]> => (await collect(snapshot)).rows;

const FORBIDDEN = /SENHA|INTERNO|CUSTO|MARGEM|COMIS|EMAIL|CGC_CPF|NOMEPARC/i;

const DOCUMENT = ['NUNOTA', 'NUMNOTA', 'CODVEND', 'CODPARC', 'DIA', 'MES', 'SEMANA', 'VLR'];

describe('invoiced notes', () => {
  it('reads one row per released financial sale over 36 months, with its origin order, paginated and count-checked', async () => {
    const { gateway, sql } = setup(
      [...DOCUMENT, 'ANTERIOR', 'NUPEDIDO', 'DIAPEDIDO'],
      [
        [
          [11, 501, 7, 10, '2026-10-01', '2026-10', '2026-09-28', 10.5, 0, null, null],
          [12, 502, 7, 10, '2026-11-03', '2026-11', '2026-11-02', -100, 1, 4, '2026-10-30'],
        ],
        [[13, 503, 8, 9, '2026-11-17', '2026-11', '2026-11-16', 1, 0, 5, '2026-11-16']],
      ],
    );
    const rows = await read(gateway.readManagementInvoiced({ config: {} }));
    expect(rows[1]).toEqual({
      documentId: 12,
      number: 502,
      sellerCode: 7,
      customerCode: 10,
      date: '2026-11-03',
      month: '2026-11',
      weekStart: '2026-11-02',
      amount: '-100',
      orderId: 4,
      orderDate: '2026-10-30',
      fromEarlier: true,
      billedMonth: null,
    });
    expect(rows[0]).toMatchObject({ orderId: null, fromEarlier: false });
    const [first, second, count] = sql();
    expect(first).toContain('T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER');
    expect(first).toContain("C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S'");
    expect(first).toContain('ROUND(NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0), 2) AS VLR');
    expect(first).toContain("P.TIPMOV = 'P' AND P.DTNEG < TRUNC(C.DTNEG, 'MM')");
    expect(first).toContain('SELECT MIN(R.NUNOTAORIG) FROM TGFVAR R');
    expect(first).toContain("TRUNC(C.DTNEG, 'IW')");
    expect(first).toContain("TO_DATE('2023-12-01', 'YYYY-MM-DD')");
    expect(first).toContain('ORDER BY NUNOTA');
    expect(first).not.toContain('GROUP BY');
    // No fixed list of operations: they qualify through the financial flag.
    expect(first).not.toContain('CODTIPOPER IN');
    expect(second).toContain('OFFSET 2 ROWS FETCH NEXT 2 ROWS ONLY');
    expect(count).toMatch(/^SELECT COUNT\(\*\) AS TOTAL FROM /);
    for (const text of sql()) expect(text).not.toMatch(FORBIDDEN);
  });
});

describe('orders not invoiced in their own month', () => {
  it('reads an order that has an invoiced part and an open part, in the order the ERP returns them (open last)', async () => {
    const { gateway } = setup(
      [...DOCUMENT, 'MF'],
      [
        [
          [23, 3, 7, 10, '2026-08-05', '2026-08', '2026-08-03', 30, '2026-10'],
          [23, 3, 7, 10, '2026-08-05', '2026-08', '2026-08-03', 20, '2026-11'],
        ],
        [
          [23, 3, 7, 10, '2026-08-05', '2026-08', '2026-08-03', 50, null],
        ],
      ],
    );
    const rows = await read(gateway.readManagementOrders({ config: { topCodes: [2309] } }));
    expect(rows.map((row) => row.billedMonth)).toEqual(['2026-10', '2026-11', null]);
  });

  it('uses the configured TOPs, keeps open ones of any age and maps an open order to a null billed month', async () => {
    const { gateway, sql } = setup(
      [...DOCUMENT, 'MF'],
      [
        [
          [21, 1, 7, 10, '2019-01-02', '2019-01', '2018-12-31', 3, null],
          [22, 2, 7, 10, '2026-10-05', '2026-10', '2026-10-05', 4.1, '2026-11'],
        ],
      ],
    );
    const rows = await read(gateway.readManagementOrders({ config: { topCodes: [2309, 2209, 2209] } }));
    expect(rows).toMatchObject([
      { documentId: 21, orderId: 21, month: '2019-01', billedMonth: null, amount: '3', fromEarlier: false },
      { documentId: 22, orderId: 22, month: '2026-10', billedMonth: '2026-11', amount: '4.1', fromEarlier: false },
    ]);
    const [page] = sql();
    expect(page).toContain("P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (2209, 2309)");
    // One row per later month of invoicing, by the order's share of the note, plus the open remainder of its items.
    expect(page).toContain('VLR > 0 AND (MESFAT IS NULL OR (MESFAT > MESPED');
    expect(page).toContain("N.TIPMOV = 'V' AND N.STATUSNOTA = 'L' AND NVL(N.CANCELADO, 'N') <> 'S' AND T.ATUALFIN = 1");
    expect(page).toContain('R.SEQUENCIAORIG = I.SEQUENCIA');
    expect(page).toContain('UNION ALL');
    expect(page).toContain('ORDER BY NUNOTA, MESFAT');
    expect(page).not.toContain('AD_MOBILIDADE');
  });

  it('refuses to read without TOPs', () => {
    const { gateway } = setup(['CODVEND'], []);
    expect(() => gateway.readManagementOrders({ config: { topCodes: [] } })).toThrow(SankhyaGatewayError);
  });
});

describe('products', () => {
  it('aggregates the invoiced items over 13 months', async () => {
    const { gateway, sql } = setup(['CODVEND', 'MES', 'CODPROD', 'VLR'], [[[7, '2026-11', 55, 12.34]]]);
    expect(await read(gateway.readManagementProducts({ config: {} }))).toEqual([{ sellerCode: 7, month: '2026-11', productCode: 55, value: '12.34' }]);
    const [page] = sql();
    expect(page).toContain('NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)');
    expect(page).toContain("TO_DATE('2025-11-01', 'YYYY-MM-DD')");
  });
});

describe('seller identity', () => {
  const columns = ['CODVEND', 'APELIDO', 'NOMEUSU', 'CODSUP', 'NOMESUP', 'NOMEREG', 'CODGRUVEN', 'DESCRGRUVEN'];

  it('joins the single non-manager user, supervisor, region and the configured group; never a credential column', async () => {
    const { gateway, sql } = setup(columns, [[[7, 'APELIDO SETE', 'NOME SETE', 3, 'CHEFE', null, 2, 'GRUPO DOIS'], [8, 'OITO', null, null, null, 'SUL', null, null]]]);
    const rows = await read(gateway.readManagementSellers({ config: { managerGroupCode: 6, sellerGroup: { field: 'AD_CODGRUVEN', table: 'AD_TVDYFRCGRUVEN' } } }));
    expect(rows).toEqual([
      { sellerCode: 7, nickname: 'APELIDO SETE', userName: 'NOME SETE', supervisorCode: 3, supervisorName: 'CHEFE', regionName: null, groupCode: 2, groupName: 'GRUPO DOIS' },
      { sellerCode: 8, nickname: 'OITO', userName: null, supervisorCode: null, supervisorName: null, regionName: 'SUL', groupCode: null, groupName: null },
    ]);
    const [page] = sql();
    expect(page).toContain('NVL(CODGRUPO, 0) <> 6');
    expect(page).toContain('CASE WHEN COUNT(*) = 1 THEN MIN(NOMEUSU) END');
    expect(page).toContain('LEFT JOIN AD_TVDYFRCGRUVEN G ON G.CODGRUVEN = V.AD_CODGRUVEN');
    expect(page).toContain('V.CODGER > 0 AND V.CODGER <> V.CODVEND');
    for (const text of sql()) expect(text).not.toMatch(FORBIDDEN);
  });

  it('has no group join when none is configured and refuses an unsafe identifier', async () => {
    const { gateway, sql } = setup(columns, [[]]);
    await read(gateway.readManagementSellers({ config: { managerGroupCode: null, sellerGroup: null } }));
    expect(sql()[0]).not.toContain('CODGRUVEN = V.');
    expect(sql()[0]).not.toContain('CODGRUPO');
    for (const field of ['X;DROP', 'a b', "X' OR '1", '']) {
      expect(() => gateway.readManagementSellers({ config: { managerGroupCode: null, sellerGroup: { field, table: 'T' } } })).toThrow(SankhyaGatewayError);
    }
  });
});

describe('purchases per customer and month', () => {
  const columns = ['CODPARC', 'MES', 'VLR', 'QTD'];

  it('unites the invoiced notes with the configured imported history, over the whole history', async () => {
    const { gateway, sql } = setup(columns, [[[10, '2018-03', 50.5, 2], [10, '2026-11', 100, 1]]]);
    const rows = await read(gateway.readManagementPurchases({ config: { legacyTopCodes: [1699] } }));
    expect(rows[0]).toEqual({ customerCode: 10, month: '2018-03', amount: '50.5', documents: 2 });
    const [page] = sql();
    expect(page).toContain("C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.CODPARC > 0");
    expect(page).toContain('NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0)');
    expect(page).toContain('UNION ALL');
    expect(page).toContain('F.RECDESP = 1 AND F.CODTIPOPER IN (1699) AND F.CODPARC > 0');
    expect(page).not.toContain('TO_DATE');
  });

  it('reads only notes without legacy TOPs and refuses an invalid code', async () => {
    const { gateway, sql } = setup(columns, [[]]);
    await read(gateway.readManagementPurchases({ config: { legacyTopCodes: [] } }));
    expect(sql()[0]).not.toContain('TGFFIN');
    expect(sql()[0]).not.toContain('UNION');
    expect(() => gateway.readManagementPurchases({ config: { legacyTopCodes: [1.5] } })).toThrow(SankhyaGatewayError);
  });
});

/** One canned answer per request, in order. */
function scripted(answers: readonly (readonly [readonly string[], readonly (readonly unknown[])[]])[]) {
  const built = setup([], []);
  built.mock.forced.length = 0;
  for (const [columns, rows] of answers) built.mock.forced.push(ok(columns, rows));
  return built;
}

describe('customer x product, one month per query', () => {
  const columns = ['MES', 'CODPARC', 'CODPROD', 'VLR'];

  it('queries each month of the window separately and in order', async () => {
    const { gateway, sql } = scripted([
      [columns, [['2026-10', 10, 5, 7.25]]],
      [['TOTAL'], [[1]]],
      [columns, [['2026-11', 9, 5, 1]]],
      [['TOTAL'], [[1]]],
    ]);
    const rows = await read(gateway.readManagementCustomerProducts({ config: { windowMonths: 2 } }));
    expect(rows).toEqual([
      { month: '2026-10', customerCode: 10, productCode: 5, amount: '7.25' },
      { month: '2026-11', customerCode: 9, productCode: 5, amount: '1' },
    ]);
    expect(sql()[0]).toContain("C.DTNEG >= TO_DATE('2026-10-01', 'YYYY-MM-DD') AND C.CODPARC > 0 AND C.DTNEG < TO_DATE('2026-11-01', 'YYYY-MM-DD')");
    expect(sql()[2]).toContain("TO_DATE('2026-12-01', 'YYYY-MM-DD')");
    expect(sql()[0]).toContain('NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0)');
  });
});

const LINE_COLUMNS = ['NUNOTA', 'GRUPO', 'DESCONTO', 'PROMO', 'TAXA', 'NUMNOTA', 'CODVEND', 'CODPARC', 'DIA', 'MES', 'ITENS', 'BASE', 'PESO', 'COMISSAO'];

describe('commission', () => {
  const columns = LINE_COLUMNS;
  const config = { windowMonths: 1, commissionFunction: 'FN_TESTE', promoTopCodes: [1951] };

  it('calls the configured function per item, negates returns and maps negative sums', async () => {
    const { gateway, sql } = scripted([
      [
        columns,
        [
          [31, 0, 5.10000001, 0, 2.5, 601, 7, 10, '2026-11-03', '2026-11', 2, -100.5, -512.55, -2.51],
          [31, 5800000, 5, 1, 3, 601, 7, 10, '2026-11-03', '2026-11', 1, 200, 1000, 6],
        ],
      ],
      [columns, []],
      [['TOTAL'], [[2]]],
    ]);
    const rows = await read(gateway.readManagementCommission({ config }));
    const note = { documentId: 31, number: 601, sellerCode: 7, customerCode: 10, date: '2026-11-03', month: '2026-11' };
    expect(rows).toEqual([
      { ...note, productGroup: 0, discountPercent: '5.10000001', ratePercent: '2.5', promo: false, items: 2, base: '-100.5', discountWeight: '-512.55', commission: '-2.51' },
      { ...note, productGroup: 5800000, discountPercent: '5', ratePercent: '3', promo: true, items: 1, base: '200', discountWeight: '1000', commission: '6' },
    ]);
    const [page] = sql();
    expect(page).toContain('FN_TESTE(C.CODVEND, NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0), I.PERCDESC, I.CODPROD)');
    expect(page).toContain("C.TIPMOV IN ('V', 'D') AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S' AND T.ATUALCOM = 'C'");
    expect(page).toContain('T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER');
    expect(page).toContain("CASE WHEN C.TIPMOV = 'D' THEN -1 ELSE 1 END");
    expect(page).toContain('C.CODTIPOPER IN (1951)');
    expect(page).toContain('LEFT JOIN TGFPRO PR ON PR.CODPROD = I.CODPROD LEFT JOIN TGFGRU GR ON GR.CODGRUPOPROD = PR.CODGRUPOPROD');
    expect(page).toContain('ROUND(NVL(I.PERCDESC, 0), 8) AS DESCONTO');
    expect(page).toContain('CASE WHEN VALOR = 0 THEN 0 ELSE ROUND(COM / VALOR * 100, 1) END');
    expect(page).toContain('COUNT(*) AS ITENS');
    expect(page).toContain('GROUP BY NUNOTA, GRUPO, DESCONTO, PROMO, TAXA, NUMNOTA, CODVEND, CODPARC, DIA, MES');
    expect(page).toContain('ORDER BY NUNOTA, GRUPO, DESCONTO, PROMO, TAXA');
  });

  it('reads the items of the open orders with a positive sign, promo by the order operation', async () => {
    const { gateway, sql } = scripted([
      [columns, [[41, 0, 0, 0, 10, 7, 7, 10, '2019-01-03', '2019-01', 1, 100, 0, 10]]],
      [['TOTAL'], [[1]]],
    ]);
    const rows = await read(gateway.readManagementOpenCommission({ config: { ...config, topCodes: [2309, 2209] } }));
    expect(rows).toMatchObject([{ documentId: 41, month: '2019-01', base: '100', commission: '10' }]);
    const [page] = sql();
    expect(page).toContain("C.TIPMOV = 'P' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.CODTIPOPER IN (2209, 2309) AND (NVL(C.PENDENTE, 'N') = 'S' OR EXISTS (");
    // Only what is still open of each item counts, so the invoiced part of a partly invoiced order is not counted again.
    expect(page).toContain("GREATEST(NVL(I.QTDNEG, 0) - NVL((SELECT SUM(R.QTDATENDIDA)");
    expect(page).toContain("N.STATUSNOTA = 'L'");
    expect(page).toContain('END) / NULLIF(I.QTDNEG, 0)) AS VALOR');
    expect(page).toContain('END) / NULLIF(I.QTDNEG, 0), I.PERCDESC, I.CODPROD), 0) AS COM');
    expect(page).toContain('END) > 0');
    expect(page).not.toContain('NOT EXISTS');
    expect(page).toContain('CASE WHEN C.CODTIPOPER IN (1951) THEN 1 ELSE 0 END AS PROMO');
    expect(page).toContain('NVL(FN_TESTE(C.CODVEND,');
    expect(page).not.toContain('THEN -1');
    expect(page).not.toContain('TO_DATE');
    expect(page).not.toContain('TGFTOP');
  });

  it('reads no open orders without order operations', async () => {
    const { gateway, sql } = scripted([]);
    expect(await read(gateway.readManagementOpenCommission({ config: { ...config, topCodes: [] } }))).toEqual([]);
    expect(sql()).toEqual([]);
  });

  it('assembles the active rules from the header table and its three children', async () => {
    const { gateway, sql } = scripted([
      [['CODREG', 'DESCRICAO', 'TIPCOM'], [[1, 'GERAL', 'I'], [5, null, 'F']]],
      [['CODREG', 'DESCRICAO', 'TIPCOM'], []],
      [['TOTAL'], [[2]]],
      [['CODREG', 'ID', 'COMISSAO', 'TIPCOMI', 'TIPFAT', 'VLRFAI'], [[1, 1, 10, 'P', 'D', 0], [5, 1, 0.3, 'V', null, 50000]]],
      [['CODREG', 'ID', 'COMISSAO', 'TIPCOMI', 'TIPFAT', 'VLRFAI'], []],
      [['TOTAL'], [[2]]],
      [['CODREG', 'CODGRUPOPROD'], [[1, 5800000]]],
      [['TOTAL'], [[1]]],
      [['CODREG', 'CODVEND'], [[5, 6]]],
      [['TOTAL'], [[1]]],
    ]);
    const rules = await read(gateway.readManagementCommissionRules({ config: { ruleTable: 'AD_REGRA' } }));
    expect(rules).toEqual([
      { code: 1, name: 'GERAL', kind: 'item', groups: [5800000], sellers: [], bands: [{ id: 1, rate: '10', rateType: 'percent', basis: 'discount', ceiling: '0' }] },
      { code: 5, name: '5', kind: 'billing', groups: [], sellers: [6], bands: [{ id: 1, rate: '0.3', rateType: 'fixed', basis: 'value', ceiling: '50000' }] },
    ]);
    const text = sql().join('\n');
    for (const table of ['AD_REGRA R', 'AD_REGRAFAI F', 'AD_REGRAGRP M', 'AD_REGRAVEN M']) expect(text).toContain(table);
    expect(sql()[0]).toContain("R.ATIVO = 'S' AND R.TIPCOM IN ('I', 'F')");
  });

  it('reads no rules without a rule table and refuses an unsafe name before any request', async () => {
    const { gateway, sql } = scripted([]);
    expect(await read(gateway.readManagementCommissionRules({ config: { ruleTable: null } }))).toEqual([]);
    for (const name of ['AD X', "X'--", 'A.B', 'x', 'A'.repeat(28), '']) {
      expect(() => gateway.readManagementCommissionRules({ config: { ruleTable: name } })).toThrow(SankhyaGatewayError);
    }
    expect(sql()).toEqual([]);
  });

  it('reads the item sales per seller, customer and product, one month per query', async () => {
    const itemColumns = ['MES', 'CODVEND', 'CODPARC', 'CODPROD', 'VLR'];
    const { gateway, sql } = scripted([
      [itemColumns, [['2026-11', 7, 10, 5, 7.25]]],
      [['TOTAL'], [[1]]],
    ]);
    const rows = await read(gateway.readManagementItemSales({ config: { windowMonths: 1 } }));
    expect(rows).toEqual([{ month: '2026-11', sellerCode: 7, customerCode: 10, productCode: 5, amount: '7.25' }]);
    const [page] = sql();
    // The value of each note is the note value (VLRNOTA - VLRIPI), spread over its items by their share, in cents; the cent left by
    // the rounding goes to the first item. So the products of a month add up to the invoiced of the month.
    expect(page).toContain('ROUND(NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0), 2) AS NOTA');
    expect(page).toContain('SUM((NVL(I.VLRTOT, 0) - NVL(I.VLRDESC, 0))) OVER (PARTITION BY C.NUNOTA) AS SOMA');
    expect(page).toContain('ROW_NUMBER() OVER (PARTITION BY C.NUNOTA ORDER BY I.SEQUENCIA) AS POS');
    expect(page).toContain('S.ITEM * S.NOTA / S.SOMA');
    expect(page).toContain('P.NOTA - SUM(P.PARTE) OVER (PARTITION BY P.NUNOTA)');
    expect(page).toContain('ROUND(SUM(VALOR), 2) AS VLR');
    expect(page).toContain('T.ATUALFIN = 1');
    expect(page).toContain('ORDER BY MES, CODVEND, CODPARC, CODPROD');
    for (const text of sql()) expect(text).not.toMatch(FORBIDDEN);
  });

  it('reads the description of each invoiced product in one window query, dropping a blank one', async () => {
    const nameColumns = ['CODPROD', 'DESCRPROD'];
    const { gateway, sql } = scripted([
      [nameColumns, [[5565, '  Produto Teste A  '], [5566, '   ']]],
      [nameColumns, []],
      [['TOTAL'], [[2]]],
    ]);
    const rows = await read(gateway.readManagementProductNames({ config: { windowMonths: 2, asOf: '2026-11-20' } }));
    expect(rows).toEqual([{ productCode: 5565, name: 'Produto Teste A' }]);
    const [page] = sql();
    expect(page).toContain('TRIM(P.DESCRPROD) AS DESCRPROD');
    expect(page).toContain('TGFPRO P');
    expect(page).toContain('SELECT DISTINCT I.CODPROD');
    expect(page).toContain('T.ATUALFIN = 1');
    expect(page).toContain("C.DTNEG >= TO_DATE('2026-10-01', 'YYYY-MM-DD')");
    expect(page).toContain("C.DTNEG < TO_DATE('2026-12-01', 'YYYY-MM-DD')");
    expect(page).toContain('ORDER BY CODPROD');
    for (const text of sql()) expect(text).not.toMatch(FORBIDDEN);
  });

  it('calls the billing function over the month total and keeps only non-zero results', async () => {
    const { gateway, sql } = scripted([
      [['CODVEND', 'MES', 'COMISSAO'], [[7, '2026-11', 12.3]]],
      [['TOTAL'], [[1]]],
    ]);
    const rows = await read(gateway.readManagementCommissionBilling({ config: { windowMonths: 1, billingFunction: 'FN_TESTE_FAT' } }));
    expect(rows).toEqual([{ sellerCode: 7, month: '2026-11', commission: '12.3' }]);
    expect(sql()[0]).toContain('FN_TESTE_FAT(CODVEND, TOTAL)');
    expect(sql()[0]).toContain('<> 0');
  });

  it('reads nothing without a billing function and refuses unsafe names before any request', async () => {
    const { gateway, sql } = scripted([]);
    expect(await read(gateway.readManagementCommissionBilling({ config: { billingFunction: null } }))).toEqual([]);
    for (const name of ['F(1)', 'a.b', "X'--", 'lower', 'X;DROP', '']) {
      expect(() => gateway.readManagementCommission({ config: { commissionFunction: name, promoTopCodes: [] } })).toThrow(SankhyaGatewayError);
      expect(() => gateway.readManagementCommissionBilling({ config: { billingFunction: name } })).toThrow(SankhyaGatewayError);
    }
    expect(sql()).toEqual([]);
  });
});

describe('fake gateway', () => {
  it('serves synthetic purchases, customer products and commission', async () => {
    const gateway = new FakeGateway();
    const asOf = '2026-11-20';
    const purchases = await read(gateway.readManagementPurchases({ config: { asOf, legacyTopCodes: [] } }));
    expect(purchases.length).toBeGreaterThan(0);
    expect(new Set(purchases.map((r) => `${r.customerCode}/${r.month}`)).size).toBe(purchases.length);
    expect((await read(gateway.readManagementCustomerProducts({ config: { asOf } }))).length).toBeGreaterThan(0);
    const commission = await read(gateway.readManagementCommission({ config: { asOf, commissionFunction: 'FN_TESTE', promoTopCodes: [] } }));
    expect(new Set(commission.map((r) => `${r.documentId}/${r.ratePercent}/${r.promo}`)).size).toBe(commission.length);
    // The synthetic rules reproduce the synthetic lines, so a demo installation shows the forecast.
    const rules = await read(gateway.readManagementCommissionRules({ config: { ruleTable: 'AD_REGRA' } }));
    const open = await read(gateway.readManagementOpenCommission({ config: { commissionFunction: 'FN_TESTE', promoTopCodes: [], topCodes: [1] } }));
    const check = checkCommissionLines(rules, [...commission, ...open].map((l) => ({ ...l, groupCode: l.productGroup === 0 ? null : l.productGroup })));
    // A seller linked to a billing rule takes no item commission: the conference skips those lines (the ERP may still pay them).
    const conferred = [...commission, ...open].filter((l) => !isBillingOnlySeller(rules, l.sellerCode)).length;
    expect(check).toEqual({ checked: conferred, mismatched: 0 });
    expect((await read(gateway.readManagementItemSales({ config: { asOf } }))).length).toBeGreaterThan(0);
    expect((await read(gateway.readManagementCommissionBilling({ config: { asOf, billingFunction: 'FN_TESTE_FAT' } }))).length).toBeGreaterThan(0);
    // One non-blank name per product invoiced, each product once.
    const sold = new Set((await read(gateway.readManagementItemSales({ config: { asOf } }))).map((r) => r.productCode));
    const names = await read(gateway.readManagementProductNames({ config: { asOf } }));
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names.map((r) => r.productCode)).size).toBe(names.length);
    for (const name of names) {
      expect(sold.has(name.productCode)).toBe(true);
      expect(name.name).toBe(name.name.trim());
      expect(name.name).not.toBe('');
    }
  });

  it('serves deterministic synthetic aggregates for the reference day', async () => {
    const gateway = new FakeGateway();
    const config = { asOf: '2026-11-20' };
    const sales = await read(gateway.readManagementInvoiced({ config }));
    expect(sales).toEqual(await read(gateway.readManagementInvoiced({ config })));
    expect(new Set(sales.map((r) => r.month)).size).toBe(36);
    expect(new Set(sales.map((r) => r.documentId)).size).toBe(sales.length);
    // The documents add up to coherent weeks: the part from earlier orders never exceeds the week.
    for (const week of invoicedWeeksFromDocuments(sales)) expect(Number(week.invoicedFromEarlier)).toBeLessThan(Number(week.invoiced));
    const orders = await read(gateway.readManagementOrders({ config: { ...config, topCodes: [1] } }));
    expect(orders.every((o) => o.orderId === o.documentId)).toBe(true);
    expect(orderBalancesFromDocuments(orders).length).toBeGreaterThan(0);
    expect((await read(gateway.readManagementProducts({ config }))).length).toBeGreaterThan(0);
    expect((await read(gateway.readManagementSellers({ config: { managerGroupCode: null, sellerGroup: null } }))).length).toBeGreaterThan(0);
  });
});
