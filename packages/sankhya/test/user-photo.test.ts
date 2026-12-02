import { describe, expect, it } from 'vitest';
import {
  FakeGateway,
  RealSankhyaGateway,
  SankhyaGatewayError,
  Secret,
  getDemoDataset,
  mediaFingerprintOfBytes,
  syntheticProductImage,
  type SankhyaGateway,
} from '../src/index.js';
import { userPhotoSignaturesSql } from '../src/real/mapping.js';
import {
  MockSankhya,
  TEST_BASE_URL,
  TEST_CREDENTIALS,
  TEST_HOST,
  erpTablesFromDataset,
  ok,
  type ClockRef,
} from './support/mock-sankhya.js';

function realOver(images: Map<number, Uint8Array>) {
  const clock: ClockRef = { now: 1_800_000_000_000 };
  const mock = new MockSankhya({ tables: erpTablesFromDataset(getDemoDataset()), clock });
  mock.userBlobs = images;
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

const subjects: [string, (images: Map<number, Uint8Array>) => SankhyaGateway][] = [
  ['FakeGateway', (images) => new FakeGateway({ media: { userImages: images } })],
  ['RealSankhyaGateway (mocked HTTP)', (images) => realOver(images).gateway],
];

for (const [label, create] of subjects) {
  describe(`User photo read contract: ${label}`, () => {
    const images = () =>
      new Map([
        [0, syntheticProductImage('png', 4176, 1)],
        [3, syntheticProductImage('jpeg', 100, 2)],
        [9, new Uint8Array(0)],
        [12, syntheticProductImage('webp', 2001, 3)],
      ]);

    it('lists users with a non-empty photo ascending, user 0 included, with the fingerprint of the bytes', async () => {
      const map = images();
      const all = await create(map).readUserPhotoSignatures({ limit: 50 });
      expect(all.map((s) => s.userCode)).toEqual([0, 3, 12]);
      expect(all[0]).toEqual({ userCode: 0, byteLength: 4176, fingerprint: mediaFingerprintOfBytes(map.get(0) as Uint8Array) });
    });

    it('pages by afterCode (exclusive) and a short page is the last', async () => {
      const gateway = create(images());
      expect((await gateway.readUserPhotoSignatures({ limit: 2 })).map((s) => s.userCode)).toEqual([0, 3]);
      expect((await gateway.readUserPhotoSignatures({ afterCode: 3, limit: 2 })).map((s) => s.userCode)).toEqual([12]);
      expect(await gateway.readUserPhotoSignatures({ afterCode: 12, limit: 2 })).toEqual([]);
    });

    for (const size of [1999, 2000, 2001, 4176]) {
      it(`bytes: ${size} bytes round-trip exactly`, async () => {
        const bytes = syntheticProductImage('jpeg', size, size);
        const got = await create(new Map([[0, bytes]])).readUserPhotoBytes({ userCode: 0, expectedLength: size, maxBytes: 100_000 });
        expect(Buffer.from(got).equals(Buffer.from(bytes))).toBe(true);
      });
    }

    it('a photo that changed length is a retryable temporary error, never partial bytes', async () => {
      const map = new Map([[3, syntheticProductImage('png', 4500)]]);
      const gateway = create(map);
      map.set(3, syntheticProductImage('png', 3000));
      await expect(gateway.readUserPhotoBytes({ userCode: 3, expectedLength: 4500, maxBytes: 10_000 })).rejects.toMatchObject({
        kind: 'temporary',
        code: 'media_changed_during_read',
        retryable: true,
      });
    });

    it('refuses an oversize photo as permanent and validates the arguments', async () => {
      const gateway = create(new Map([[3, syntheticProductImage('png', 100)]]));
      await expect(gateway.readUserPhotoBytes({ userCode: 3, expectedLength: 101, maxBytes: 100 })).rejects.toMatchObject({
        kind: 'permanent',
        code: 'media_too_large',
      });
      for (const options of [
        { userCode: -1, expectedLength: 10, maxBytes: 100 },
        { userCode: 1.5, expectedLength: 10, maxBytes: 100 },
        { userCode: 1, expectedLength: 0, maxBytes: 100 },
        { userCode: 1, expectedLength: 10, maxBytes: 0 },
      ]) {
        await expect(gateway.readUserPhotoBytes(options)).rejects.toBeInstanceOf(RangeError);
      }
      for (const limit of [0, 201, 1.5]) await expect(gateway.readUserPhotoSignatures({ limit })).rejects.toBeInstanceOf(RangeError);
      await expect(gateway.readUserPhotoSignatures({ limit: 5, afterCode: -2 })).rejects.toBeInstanceOf(RangeError);
    });

    it('honours an aborted signal', async () => {
      const controller = new AbortController();
      controller.abort();
      await expect(create(new Map()).readUserPhotoSignatures({ limit: 5, signal: controller.signal })).rejects.toThrow();
    });
  });
}

describe('RealSankhyaGateway user photo: SQL and transport', () => {
  it('signatures: one keyset SELECT including user 0, never the raw BLOB', async () => {
    const { gateway, mock } = realOver(new Map([[0, syntheticProductImage('png', 100)]]));
    await gateway.readUserPhotoSignatures({ afterCode: 4, limit: 50 });
    const sql = mock.queries()[0]?.sql ?? '';
    expect(mock.queries()).toHaveLength(1);
    expect(sql).toContain('FROM TSIUSU WHERE CODUSU >= 0 AND CODUSU > 4 AND FOTO IS NOT NULL AND DBMS_LOB.GETLENGTH(FOTO) > 0');
    expect(sql).toMatch(/ORDER BY CODUSU FETCH FIRST 50 ROWS ONLY$/);
    expect(sql.replaceAll(/DBMS_LOB\.\w+\(FOTO[^)]*\)/g, '').match(/FOTO/g)?.length).toBe(1); // only "FOTO IS NOT NULL"
    expect(userPhotoSignaturesSql(-1, 1)).toContain('CODUSU > -1');
  });

  it('bytes: sequential 2000-byte chunks with a final length re-check; every statement is a plain SELECT', async () => {
    const { gateway, mock } = realOver(new Map([[0, syntheticProductImage('png', 4176)]]));
    await gateway.readUserPhotoSignatures({ limit: 5 });
    await gateway.readUserPhotoBytes({ userCode: 0, expectedLength: 4176, maxBytes: 10_000 });
    expect(mock.queries().slice(1).map((q) => q.sql)).toEqual([
      'SELECT RAWTOHEX(DBMS_LOB.SUBSTR(FOTO, 2000, 1)) AS H FROM TSIUSU WHERE CODUSU = 0',
      'SELECT RAWTOHEX(DBMS_LOB.SUBSTR(FOTO, 2000, 2001)) AS H FROM TSIUSU WHERE CODUSU = 0',
      'SELECT RAWTOHEX(DBMS_LOB.SUBSTR(FOTO, 176, 4001)) AS H FROM TSIUSU WHERE CODUSU = 0',
      'SELECT DBMS_LOB.GETLENGTH(FOTO) AS LEN FROM TSIUSU WHERE CODUSU = 0',
    ]);
    for (const call of mock.queries()) {
      expect(call.sql).toMatch(/^SELECT /);
      expect(call.sql).not.toMatch(/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|TRUNCATE|EXECUTE|BEGIN|CREATE|GRANT)\b|;/i);
    }
    expect(mock.maxInFlight).toBe(1);
  });

  it('an oversize photo is refused with zero requests', async () => {
    const { gateway, mock } = realOver(new Map());
    await expect(gateway.readUserPhotoBytes({ userCode: 0, expectedLength: 400, maxBytes: 399 })).rejects.toMatchObject({ code: 'media_too_large' });
    expect(mock.calls).toHaveLength(0);
  });

  it('a non-hex chunk is a validation error that does not echo the payload; a short chunk is temporary', async () => {
    const first = realOver(new Map([[0, syntheticProductImage('png', 100)]]));
    first.mock.forced.push(ok(['H'], [['ZZ'.repeat(100)]]));
    const error = (await first.gateway.readUserPhotoBytes({ userCode: 0, expectedLength: 100, maxBytes: 1000 }).catch((e: unknown) => e)) as SankhyaGatewayError;
    expect(error).toMatchObject({ kind: 'validation', code: 'invalid_media_chunk' });
    expect(error.message).not.toContain('ZZ');
    const second = realOver(new Map([[0, syntheticProductImage('png', 100)]]));
    second.mock.forced.push(ok(['H'], [['AB'.repeat(60)]]));
    await expect(second.gateway.readUserPhotoBytes({ userCode: 0, expectedLength: 100, maxBytes: 1000 })).rejects.toMatchObject({ kind: 'temporary' });
  });

  it('an image replaced after the last chunk is caught by the length re-check', async () => {
    const map = new Map([[0, syntheticProductImage('png', 100)]]);
    const { gateway, mock } = realOver(map);
    mock.beforeQuery = (sql) => {
      if (sql.includes('GETLENGTH(FOTO) AS LEN FROM')) map.set(0, syntheticProductImage('png', 101));
    };
    await expect(gateway.readUserPhotoBytes({ userCode: 0, expectedLength: 100, maxBytes: 1000 })).rejects.toMatchObject({ code: 'media_changed_during_read' });
  });

  it('malformed or repeated signature rows fail closed', async () => {
    const columns = ['CODUSU', 'LEN', 'W0', 'W1', 'W2', 'W3', 'W4'];
    for (const row of [
      [0, 100, 'ZZ', 'AA', 'AA', 'AA', 'AA'],
      [0, 0, '', '', '', '', ''],
      [0, null, 'AB', 'AB', 'AB', 'AB', 'AB'],
    ]) {
      const { gateway, mock } = realOver(new Map());
      mock.forced.push(ok(columns, [row]));
      await expect(gateway.readUserPhotoSignatures({ limit: 5 })).rejects.toMatchObject({ kind: 'validation' });
    }
    const { gateway, mock } = realOver(new Map());
    const w = '00';
    mock.forced.push(ok(columns, [[5, 1, w, w, w, w, w], [5, 1, w, w, w, w, w]]));
    await expect(gateway.readUserPhotoSignatures({ limit: 5 })).rejects.toMatchObject({ kind: 'temporary', code: 'snapshot_inconsistent' });
  });
});

describe('FakeGateway user photo fixtures', () => {
  it('serves nothing by default, can simulate an outage and returns copies', async () => {
    expect(await new FakeGateway().readUserPhotoSignatures({ limit: 5 })).toEqual([]);
    const images = new Map([[0, syntheticProductImage('png', 100)]]);
    await expect(new FakeGateway({ media: { userImages: images, unavailable: true } }).readUserPhotoSignatures({ limit: 5 })).rejects.toMatchObject({
      kind: 'unavailable',
    });
    const got = await new FakeGateway({ media: { userImages: images } }).readUserPhotoBytes({ userCode: 0, expectedLength: 100, maxBytes: 1000 });
    got[0] = 0;
    expect((images.get(0) as Uint8Array)[0]).toBe(0x89);
  });
});
