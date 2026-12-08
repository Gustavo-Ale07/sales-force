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
  return { gateway, sql };
}

const read = async <T>(snapshot: AsyncIterable<readonly T[]>): Promise<T[]> => (await collect(snapshot)).rows;

const FORBIDDEN = /SENHA|INTERNO|CUSTO|MARGEM|COMIS|EMAIL|CGC_CPF|NOMEPARC/i;

describe('invoiced per seller, month and week', () => {
  it('reads released financial sales over 36 months, paginated and count-checked', async () => {
    const { gateway, sql } = setup(
      ['CODVEND', 'MES', 'SEMANA', 'VLRFAT', 'VLRANT'],
      [
        [
          [7, '2026-10', '2026-09-28', 10.5, 0],
          [7, '2026-11', '2026-11-02', 100, 25.25],
        ],
        [[8, '2026-11', '2026-11-16', 1, 0]],
      ],
    );
    const rows = await read(gateway.readManagementInvoiced({ config: {} }));
    expect(rows[1]).toEqual({ sellerCode: 7, month: '2026-11', weekStart: '2026-11-02', invoiced: '100', invoicedFromEarlier: '25.25' });
    const [first, second, count] = sql();
    expect(first).toContain('T.CODTIPOPER = C.CODTIPOPER AND T.DHALTER = C.DHTIPOPER');
    expect(first).toContain("C.TIPMOV = 'V' AND T.ATUALFIN = 1 AND C.STATUSNOTA = 'L' AND NVL(C.CANCELADO, 'N') <> 'S'");
    expect(first).toContain('NVL(C.VLRNOTA, 0) - NVL(C.VLRIPI, 0)');
    expect(first).toContain("P.TIPMOV = 'P' AND P.DTNEG < TRUNC(C.DTNEG, 'MM')");
    expect(first).toContain("TRUNC(C.DTNEG, 'IW')");
    expect(first).toContain("TO_DATE('2023-12-01', 'YYYY-MM-DD')");
    // No fixed list of operations: they qualify through the financial flag.
    expect(first).not.toContain('CODTIPOPER IN');
    expect(second).toContain('OFFSET 2 ROWS FETCH NEXT 2 ROWS ONLY');
    expect(count).toMatch(/^SELECT COUNT\(\*\) AS TOTAL FROM \(SELECT 1 AS X FROM /);
    for (const text of sql()) expect(text).not.toMatch(FORBIDDEN);
  });
});

describe('orders not invoiced in their own month', () => {
  it('uses the configured TOPs, keeps open ones of any age and maps an open order to a null billed month', async () => {
    const { gateway, sql } = setup(
      ['CODVEND', 'MP', 'MF', 'VLR'],
      [
        [
          [7, '2019-01', '9999-12', 3],
          [7, '2026-10', '2026-11', 4.1],
        ],
      ],
    );
    const rows = await read(gateway.readManagementOrders({ config: { topCodes: [2309, 2209, 2209] } }));
    expect(rows).toEqual([
      { sellerCode: 7, orderMonth: '2019-01', billedMonth: null, amount: '3' },
      { sellerCode: 7, orderMonth: '2026-10', billedMonth: '2026-11', amount: '4.1' },
    ]);
    const [page] = sql();
    expect(page).toContain("P.TIPMOV = 'P' AND NVL(P.CANCELADO, 'N') <> 'S' AND P.CODTIPOPER IN (2209, 2309)");
    expect(page).toContain("(MESFAT IS NULL AND PENDENTE = 'S') OR (MESFAT > MESPED");
    expect(page).toContain("N.TIPMOV = 'V' AND NVL(N.CANCELADO, 'N') <> 'S'");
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

describe('fake gateway', () => {
  it('serves deterministic synthetic aggregates for the reference day', async () => {
    const gateway = new FakeGateway();
    const config = { asOf: '2026-11-20' };
    const sales = await read(gateway.readManagementInvoiced({ config }));
    expect(sales).toEqual(await read(gateway.readManagementInvoiced({ config })));
    expect(new Set(sales.map((r) => r.month)).size).toBe(36);
    expect((await read(gateway.readManagementProducts({ config }))).length).toBeGreaterThan(0);
    expect((await read(gateway.readManagementSellers({ config: { managerGroupCode: null, sellerGroup: null } }))).length).toBeGreaterThan(0);
  });
});
