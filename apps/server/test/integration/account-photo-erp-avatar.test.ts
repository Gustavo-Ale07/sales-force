import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { account, erpUserPhoto } from '@salesforce/db';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilesystemObjectStore } from '../../src/media/object-store.js';
import { DEMO_ACCOUNT_EMAILS } from '@salesforce/sankhya';
import { TEST_ORIGIN } from '../helpers/auth.js';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Owner round 2026-12-02 item 2, end to end over real PostgreSQL: a manager account linked to ERP user 0 (the SUP user) shows the stored
 * ERP photo through login, session and GET /me/photo, with no own upload.
 */
let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let app: CommercialApp;
let dir: string;
let bytes: Buffer;
let hash: string;

beforeAll(async () => {
  postgres = await startPostgres();
  dir = await mkdtemp(join(tmpdir(), 'sf-erp-avatar-'));
  opened.push(() => rm(dir, { recursive: true, force: true }));
  const store = new FilesystemObjectStore(dir);
  app = await startCommercialApp(postgres, opened, { erpUserPhotoStore: store, seedMirror: false });
  bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 120, b: 200 } } }).webp().toBuffer();
  hash = createHash('sha256').update(bytes).digest('hex');
  await store.put(`user-photos/0/${hash}`, new Uint8Array(bytes));
  await app.database.handle.db.insert(erpUserPhoto).values({
    userCode: 0,
    contentType: 'image/webp',
    byteLength: bytes.length,
    contentHash: hash,
    storageKey: `user-photos/0/${hash}`,
    sourceLength: bytes.length,
    sourceFingerprint: 'test',
    syncedAt: new Date(),
  });
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

describe('ERP user photo as the avatar', () => {
  it('publishes the version on the session and serves the image to a manager linked to ERP user 0', async () => {
    const cookie = app.cookies.manager;
    await app.database.handle.db.update(account).set({ externalUserId: '0' }).where(eq(account.id, app.accounts.ids[DEMO_ACCOUNT_EMAILS.manager]!));

    const session = await app.app.inject({ method: 'GET', url: '/api/v1/auth/session', headers: { origin: TEST_ORIGIN, cookie } });
    expect(session.statusCode).toBe(200);
    expect(session.json().account.photoVersion).toBe(hash.slice(0, 32));

    const photo = await app.app.inject({ method: 'GET', url: '/api/v1/me/photo', headers: { origin: TEST_ORIGIN, cookie } });
    expect(photo.statusCode).toBe(200);
    expect(photo.headers['content-type']).toContain('image/');
    expect(photo.rawPayload.length).toBeGreaterThan(0);
  });
});
