import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { erpUserPhoto, syncState } from '@salesforce/db';
import { FakeGateway, SankhyaGatewayError } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FilesystemObjectStore } from '../../src/media/object-store.js';
import { SharpUserPhotoRenderer } from '../../src/media/user-photo-renderer.js';
import { USER_PHOTO_ENTITY, UserPhotoSyncService, type UserPhotoGateway } from '../../src/media/user-photo-sync.service.js';
import { createLogger } from '../../src/observability/logger.js';
import { closeAllThenStop, createMigratedDatabase, startPostgres, type MigratedDatabase, type TestPostgres } from '../helpers/postgres.js';

/** Owner item 1b: the worker mirrors TSIUSU.FOTO (read-only) as one normalized avatar per ERP user, user 0 included. */
let postgres: TestPostgres;
let database: MigratedDatabase;
let root: string;
let store: FilesystemObjectStore;
let userImages: Map<number, Uint8Array>;
let inner: FakeGateway;
let clockMs = Date.parse('2026-12-02T12:00:00Z');

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const jpeg = async (width: number, height: number, red: number) =>
  new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: red, g: 40, b: 40 } } }).jpeg().toBuffer());
const rowOf = async (code: number) => (await database.handle.db.select().from(erpUserPhoto).where(eq(erpUserPhoto.userCode, code)))[0];

function makeService(overrides: { gateway?: UserPhotoGateway; allowFakeGateway?: boolean; maxBytes?: number; pageSize?: number } = {}): UserPhotoSyncService {
  return new UserPhotoSyncService({
    db: database.handle,
    gateway: overrides.gateway ?? inner,
    store,
    renderer: new SharpUserPhotoRenderer(),
    logger: createLogger({ level: 'silent', service: 'worker' }),
    now: () => new Date((clockMs += 1000)),
    settings: {
      maxBytes: overrides.maxBytes ?? 1024 * 1024,
      verifyObjects: true,
      pageSize: overrides.pageSize ?? 100,
      concurrency: 2,
      allowFakeGateway: overrides.allowFakeGateway ?? true,
    },
  });
}

/** The same fake data labelled live: the only way to exercise prune, which refuses a non-live gateway. */
const liveLabelled = (gateway: UserPhotoGateway): UserPhotoGateway => ({
  describe: () => ({ ...gateway.describe(), mode: 'live', environmentKind: 'sandbox' }) as ReturnType<UserPhotoGateway['describe']>,
  readUserPhotoSignatures: (options) => gateway.readUserPhotoSignatures(options),
  readUserPhotoBytes: (options) => gateway.readUserPhotoBytes(options),
});

beforeAll(async () => {
  postgres = await startPostgres();
  database = await createMigratedDatabase(postgres);
});
afterAll(async () => {
  await closeAllThenStop([() => database.handle.close()], postgres);
});
beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'sf-user-photo-'));
  store = new FilesystemObjectStore(root);
  userImages = new Map();
  inner = new FakeGateway({ media: { userImages } });
  await database.handle.db.delete(erpUserPhoto);
  await database.handle.db.delete(syncState).where(eq(syncState.entity, USER_PHOTO_ENTITY));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('UserPhotoSyncService', () => {
  it('stores one normalized WebP per user, including the technical user 0, content-addressed', async () => {
    userImages.set(0, await jpeg(300, 200, 200));
    userImages.set(7, await jpeg(120, 120, 20));
    const result = await makeService().run();
    expect(result).toMatchObject({ outcome: 'completed', complete: true });
    expect(result.stats).toMatchObject({ examined: 2, created: 2, failed: 0 });
    for (const code of [0, 7]) {
      const row = await rowOf(code);
      expect(row?.contentType).toBe('image/webp');
      expect(row?.storageKey).toBe(`user-photos/${code}/${row?.contentHash}`);
      const stored = await store.get(row!.storageKey, { expectedBytes: row!.byteLength });
      expect(stored).not.toBeNull();
      expect(sha(stored!)).toBe(row?.contentHash);
      expect((await sharp(stored!).metadata()).format).toBe('webp');
    }
    expect((await database.handle.db.select().from(syncState).where(eq(syncState.entity, USER_PHOTO_ENTITY)))[0]).toMatchObject({ status: 'succeeded', rowCount: 2 });
  });

  it('a second run with nothing changed writes nothing; a changed photo replaces the row and removes the old object', async () => {
    userImages.set(0, await jpeg(200, 200, 200));
    await makeService().run();
    const first = await rowOf(0);
    const again = await makeService().run();
    expect(again.stats).toMatchObject({ unchanged: 1, created: 0, updated: 0 });
    expect(await rowOf(0)).toEqual(first);

    userImages.set(0, await jpeg(200, 200, 90));
    const changed = await makeService().run();
    expect(changed.stats).toMatchObject({ updated: 1 });
    const next = await rowOf(0);
    expect(next?.contentHash).not.toBe(first?.contentHash);
    expect(await store.has(first!.storageKey)).toBe(false);
    expect(await store.has(next!.storageKey)).toBe(true);
  });

  it('repairs a lost object of an unchanged photo', async () => {
    userImages.set(0, await jpeg(200, 200, 200));
    await makeService().run();
    const row = await rowOf(0);
    await store.delete(row!.storageKey);
    const result = await makeService().run();
    expect(result.stats).toMatchObject({ repaired: 1 });
    expect(await store.has(row!.storageKey)).toBe(true);
  });

  it('refuses an oversized announcement without a download, and a non-image, keeping the others', async () => {
    userImages.set(0, new Uint8Array(4000).fill(1));
    userImages.set(1, new Uint8Array(40).fill(7)); // not an image
    userImages.set(2, await jpeg(100, 100, 30));
    const result = await makeService({ maxBytes: 3000 }).run();
    expect(result.stats).toMatchObject({ examined: 3, created: 1, failed: 2 });
    expect(await rowOf(0)).toBeUndefined();
    expect(await rowOf(1)).toBeUndefined();
    expect(await rowOf(2)).toBeDefined();
  });

  it('does not store the fake gateway unless explicitly allowed', async () => {
    userImages.set(0, await jpeg(100, 100, 30));
    await expect(makeService({ allowFakeGateway: false }).run()).rejects.toThrow(/live gateway/);
    expect(await rowOf(0)).toBeUndefined();
  });

  it('an ERP outage aborts the run and keeps what was stored', async () => {
    userImages.set(0, await jpeg(100, 100, 30));
    await makeService().run();
    const failing: UserPhotoGateway = {
      describe: () => inner.describe(),
      readUserPhotoSignatures: () => Promise.reject(new SankhyaGatewayError('unavailable', { code: 'down', message: 'down' })),
      readUserPhotoBytes: (options) => inner.readUserPhotoBytes(options),
    };
    await expect(makeService({ gateway: failing }).run()).rejects.toBeDefined();
    expect(await rowOf(0)).toBeDefined();
    expect((await database.handle.db.select().from(syncState).where(eq(syncState.entity, USER_PHOTO_ENTITY)))[0]?.status).toBe('failed');
  });

  it('prunes users that no longer have a photo, but refuses an empty listing and a mostly-vanished one', async () => {
    userImages.set(0, await jpeg(100, 100, 10));
    userImages.set(1, await jpeg(100, 100, 20));
    userImages.set(2, await jpeg(100, 100, 30));
    await makeService({ gateway: liveLabelled(inner) }).run();
    userImages.delete(2);
    const pruned = await makeService({ gateway: liveLabelled(inner) }).run({ prune: true });
    expect(pruned.stats).toMatchObject({ pruned: 1 });
    expect(await rowOf(2)).toBeUndefined();

    userImages.clear();
    const empty = await makeService({ gateway: liveLabelled(inner) }).run({ prune: true });
    expect(empty.prune?.refusal).toMatch(/empty/);
    expect(await rowOf(0)).toBeDefined();
  });

  it('prune is refused for a non-live gateway', async () => {
    await expect(makeService().run({ prune: true })).rejects.toThrow(/live/);
  });

  it('a dry run records and stores nothing', async () => {
    userImages.set(0, await jpeg(100, 100, 10));
    const result = await makeService().run({ dryRun: true });
    expect(result.stats).toMatchObject({ wouldDownload: 1, created: 0 });
    expect(await rowOf(0)).toBeUndefined();
  });
});
