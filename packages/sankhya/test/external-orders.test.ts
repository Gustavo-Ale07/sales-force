import { describe, expect, it } from 'vitest';
import { FakeGateway, RealSankhyaGateway, SankhyaGatewayError, Secret } from '../src/index.js';
import { collect } from './support/gateway-contract.js';
import { MockSankhya, TEST_BASE_URL, TEST_CREDENTIALS, TEST_HOST, ok, type ClockRef } from './support/mock-sankhya.js';

function setup() {
  const clock: ClockRef = { now: 1_800_000_000_000 };
  const mock = new MockSankhya({ tables: {}, clock });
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
  });
  return { gateway, mock };
}

const HEADER_COLUMNS = ['NUNOTA', 'CODPARC', 'CODVEND', 'CODTIPOPER', 'DTNEG', 'VLRNOTA', 'VLRIPI', 'CODTIPVENDA', 'DTALTER', 'VLRFRETE', 'CIF_FOB', 'CODTRANSP', 'NOMETRANSP', 'OBSERVACAO', 'CODEMP', 'ORDEMCARGA'];
const ITEM_COLUMNS = ['NUNOTA', 'SEQUENCIA', 'CODPROD', 'DESCRPROD', 'CODVOL', 'QTDNEG', 'VLRUNIT', 'PERCDESC', 'VLRLIQ', 'VLRIPI'];

describe('external orders: generated SQL', () => {
  it('header: mobility orders, not cancelled, since the validated day, ordered by NUNOTA', async () => {
    const { gateway, mock } = setup();
    mock.forced.push(ok(HEADER_COLUMNS, []), ok(['TOTAL'], [[0]]));
    await collect(gateway.readExternalOrders({ since: '2026-11-01' }));
    const [page, count] = mock.queries().map((q) => q.sql ?? '');
    expect(page).toBe(
      "SELECT C.NUNOTA AS NUNOTA, C.CODPARC AS CODPARC, NVL(C.CODVEND, 0) AS CODVEND, C.CODTIPOPER AS CODTIPOPER, TO_CHAR(C.DTNEG, 'YYYY-MM-DD') AS DTNEG, " +
        'NVL(C.VLRNOTA, 0) AS VLRNOTA, C.VLRIPI AS VLRIPI, C.CODTIPVENDA AS CODTIPVENDA, TO_CHAR(C.DTALTER, \'YYYY-MM-DD HH24:MI:SS\') AS DTALTER, C.VLRFRETE AS VLRFRETE, C.CIF_FOB AS CIF_FOB, T.CODPARC AS CODTRANSP, T.NOMEPARC AS NOMETRANSP, SUBSTR(C.OBSERVACAO, 1, 2000) AS OBSERVACAO, C.CODEMP AS CODEMP, C.ORDEMCARGA AS ORDEMCARGA ' +
        'FROM TGFCAB C LEFT JOIN TGFPAR T ON T.CODPARC = C.CODPARCTRANSP AND C.CODPARCTRANSP > 0 ' +
        "WHERE C.TIPMOV = 'P' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.CODPARC > 0 AND C.CODTIPOPER IN (SELECT T.CODTIPOPER FROM TGFTOP T WHERE T.AD_MOBILIDADE = 'S') " +
        "AND C.DTNEG >= TO_DATE('2026-11-01', 'YYYY-MM-DD') ORDER BY NUNOTA OFFSET 0 ROWS FETCH NEXT 500 ROWS ONLY",
    );
    expect(count).toMatch(/^SELECT COUNT\(\*\) AS TOTAL FROM TGFCAB C LEFT JOIN TGFPAR T .* WHERE /);
    // The only partner name read is the carrier's.
    expect(page).not.toMatch(/CUSTO|MARGEM|COMIS|CGC_CPF|INSERT|UPDATE|DELETE/i);
  });

  it('items: TGFITE joined to the order and the product, same filter on the order', async () => {
    const { gateway, mock } = setup();
    mock.forced.push(ok(ITEM_COLUMNS, []), ok(['TOTAL'], [[0]]));
    await collect(gateway.readExternalOrderItems({ since: '2026-11-01' }));
    const [page] = mock.queries().map((q) => q.sql ?? '');
    expect(page).toContain('FROM TGFITE I INNER JOIN TGFCAB C ON C.NUNOTA = I.NUNOTA LEFT JOIN TGFPRO P ON P.CODPROD = I.CODPROD WHERE ');
    expect(page).toContain("C.TIPMOV = 'P' AND NVL(C.CANCELADO, 'N') <> 'S' AND C.CODPARC > 0");
    expect(page).toContain("AD_MOBILIDADE = 'S'");
    expect(page).toContain("C.DTNEG >= TO_DATE('2026-11-01', 'YYYY-MM-DD')");
    expect(page).toContain('NVL(I.CODVOL, P.CODVOL) AS CODVOL');
    expect(page).toContain('I.VLRTOT - NVL(I.VLRDESC, 0) AS VLRLIQ');
    expect(page).toContain('ORDER BY I.NUNOTA, I.SEQUENCIA OFFSET 0');
  });

  it.each(['2026-13-01', '2026-02-30', '2026-1-1', "2026-01-01'); DROP TABLE X; --", '', '1980-01-01'])(
    'refuses since=%j before any request',
    (since) => {
      const { gateway, mock } = setup();
      expect(() => gateway.readExternalOrders({ since })).toThrow(SankhyaGatewayError);
      expect(() => gateway.readExternalOrderItems({ since })).toThrow(SankhyaGatewayError);
      expect(mock.calls).toHaveLength(0);
    },
  );
});

describe('external orders: mapping', () => {
  it('maps a header row; seller 0 becomes null; null IPI stays null', async () => {
    const { gateway, mock } = setup();
    mock.forced.push(
      ok(HEADER_COLUMNS, [
        [100, 7, 0, 2309, '2026-11-03', 1250.5, null, null, null, null, null, null, null, null, 0, null],
        [101, 8, 12, 2309, '2026-11-04', '10.00', '1.50', 11, '2026-11-05 07:47:58', 15, 'F', 6129, 'Transportadora sintetica', 'entregar cedo', 2, 880],
      ]),
      ok(['TOTAL'], [[2]]),
    );
    const rows = (await collect(gateway.readExternalOrders({ since: '2026-11-01' }))).rows;
    expect(rows).toEqual([
      { erpNumber: 100, customerCode: 7, sellerCode: null, topCode: 2309, negotiatedAt: '2026-11-03', totalAmount: '1250.5', ipiAmount: null, negotiationTypeCode: null, changedAt: null, freightAmount: null, freightType: null, carrierCode: null, carrierName: null, notes: null, companyCode: null, loadOrder: null },
      { erpNumber: 101, customerCode: 8, sellerCode: 12, topCode: 2309, negotiatedAt: '2026-11-04', totalAmount: '10', ipiAmount: '1.5', negotiationTypeCode: 11, changedAt: '2026-11-05T07:47:58-03:00', freightAmount: '15', freightType: 'FOB', carrierCode: 6129, carrierName: 'Transportadora sintetica', notes: 'entregar cedo', companyCode: 2, loadOrder: 880 },
    ]);
  });

  it('maps an item row; null discount stays null; quantity <= 0 is discarded with a warning and still counted', async () => {
    const { gateway, mock } = setup();
    mock.forced.push(
      ok(ITEM_COLUMNS, [
        [100, 1, 55, 'Produto A', 'UN', 2, 10.25, null, 20.5, 1.5],
        [100, 2, 56, 'Produto B', null, 0, 5, 0, 0, null],
        [100, 3, 57, 'Produto C', 'CX', 1, 7, 5, 6.65, null],
      ]),
      ok(['TOTAL'], [[3]]),
    );
    const warnings: string[] = [];
    const rows = (await collect(gateway.readExternalOrderItems({ since: '2026-11-01', onWarning: (m) => warnings.push(m) }))).rows;
    expect(rows.map((r) => [r.erpNumber, r.lineNo])).toEqual([[100, 1], [100, 3]]);
    expect(rows[0]).toEqual({
      erpNumber: 100,
      lineNo: 1,
      productCode: 55,
      description: 'Produto A',
      unit: 'UN',
      quantity: '2',
      unitPrice: '10.25',
      discountPercent: null,
      lineTotal: '20.5',
      ipiAmount: '1.5',
    });
    expect(rows[1]?.discountPercent).toBe('5');
    expect(warnings).toHaveLength(1);
  });
});

describe('external orders: fake gateway', () => {
  it('returns empty snapshots and validates since like the real adapter', async () => {
    const fake = new FakeGateway();
    expect((await collect(fake.readExternalOrders({ since: '2026-11-01' }))).rows).toEqual([]);
    expect((await collect(fake.readExternalOrderItems({ since: '2026-11-01' }))).rows).toEqual([]);
    expect(() => fake.readExternalOrders({ since: 'nope' })).toThrow(SankhyaGatewayError);
    expect(fake.describe().capabilities.reads.externalOrders).toBe('supported');
    expect(fake.describe().capabilities.reads.externalOrderItems).toBe('supported');
  });
});
