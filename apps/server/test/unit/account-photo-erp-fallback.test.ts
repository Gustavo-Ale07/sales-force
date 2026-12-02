import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { AccountPhotoRecord, AccountPhotoRepository, ErpUserPhotoRecord, PhotoErpUser } from '../../src/iam/account-photo.repository.js';
import { AccountPhotoService } from '../../src/iam/account-photo.service.js';
import type { AuditService } from '../../src/iam/audit.service.js';
import type { CurrentUser } from '../../src/iam/current-user.js';
import type { ObjectStore } from '../../src/media/object-store.js';
import type { Logger } from '../../src/observability/logger.js';

/** Owner item 1b: an account without an own upload shows the stored photo of ITS linked ERP user; its own upload always wins. */
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array) {
    this.objects.set(key, bytes);
  }
  async get(key: string) {
    return this.objects.get(key) ?? null;
  }
  async has(key: string) {
    return this.objects.has(key);
  }
  async delete(key: string) {
    this.objects.delete(key);
  }
}

class FakeRepo {
  own = new Map<string, AccountPhotoRecord>();
  erp = new Map<number, ErpUserPhotoRecord>();
  linked = new Map<string, PhotoErpUser>();
  async find(accountId: string) {
    return this.own.get(accountId) ?? null;
  }
  async resolveErpUser(accountId: string): Promise<PhotoErpUser> {
    return this.linked.get(accountId) ?? { kind: 'none' };
  }
  async findErpPhoto(code: number) {
    return this.erp.get(code) ?? null;
  }
}

const logger = { error() {}, warn() {}, info() {}, debug() {} } as unknown as Logger;
const user = (accountId: string) => ({ accountId }) as unknown as CurrentUser;

async function webp(color: number): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: color, g: 0, b: 0 } } }).webp().toBuffer());
}

async function setup(options: { erpStore?: boolean; ownStore?: boolean } = {}) {
  const repo = new FakeRepo();
  const ownStore = new MemoryStore();
  const erpStore = new MemoryStore();
  const service = new AccountPhotoService(
    repo as unknown as AccountPhotoRepository,
    options.ownStore === false ? null : ownStore,
    {} as AuditService,
    () => new Date('2026-12-02T12:00:00Z'),
    logger,
    false,
    options.erpStore === false ? null : erpStore,
  );
  const erpBytes = await webp(200);
  const erpRecord: ErpUserPhotoRecord = {
    userCode: 0,
    contentType: 'image/webp',
    byteLength: erpBytes.length,
    contentHash: sha(erpBytes),
    storageKey: `user-photos/0/${sha(erpBytes)}`,
  };
  repo.erp.set(0, erpRecord);
  erpStore.objects.set(erpRecord.storageKey, erpBytes);
  return { repo, ownStore, erpStore, service, erpBytes, erpRecord };
}

describe('AccountPhotoService, ERP user photo fallback', () => {
  it('publishes and serves the photo of the linked ERP user (code 0 included) when there is no own upload', async () => {
    const { repo, service, erpRecord } = await setup();
    repo.linked.set('acc-1', { kind: 'user', code: 0 });
    expect(await service.versionOf('acc-1')).toBe(erpRecord.contentHash.slice(0, 32));
    const served = await service.serve(user('acc-1'), undefined);
    expect(served?.kind).toBe('image');
    expect(served?.etag).toBe(`"${erpRecord.contentHash.slice(0, 32)}"`);
  });

  it('answers 304 for a matching If-None-Match without reading the object', async () => {
    const { repo, service, erpRecord, erpStore } = await setup();
    repo.linked.set('acc-1', { kind: 'user', code: 0 });
    erpStore.objects.clear();
    const served = await service.serve(user('acc-1'), `"${erpRecord.contentHash.slice(0, 32)}"`);
    expect(served?.kind).toBe('not_modified');
  });

  it('an own upload always wins over the ERP photo', async () => {
    const { repo, ownStore, service } = await setup();
    repo.linked.set('acc-1', { kind: 'user', code: 0 });
    const own = await webp(10);
    const record: AccountPhotoRecord = {
      accountId: 'acc-1',
      contentType: 'image/webp',
      byteLength: own.length,
      sizePx: 64,
      contentHash: sha(own),
      storageKey: `account-photos/acc-1/${sha(own)}`,
      updatedAt: new Date(),
    };
    repo.own.set('acc-1', record);
    ownStore.objects.set(record.storageKey, own);
    expect(await service.versionOf('acc-1')).toBe(sha(own).slice(0, 32));
    expect((await service.serve(user('acc-1'), undefined))?.etag).toBe(`"${sha(own).slice(0, 32)}"`);
  });

  it('an account is never given a photo it is not linked to (none / ambiguous / other user)', async () => {
    const { repo, service } = await setup();
    expect(await service.versionOf('unlinked')).toBeNull();
    expect(await service.serve(user('unlinked'), undefined)).toBeNull();
    repo.linked.set('ambiguous', { kind: 'ambiguous' });
    expect(await service.versionOf('ambiguous')).toBeNull();
    repo.linked.set('other', { kind: 'user', code: 7 }); // user 7 has no stored photo
    expect(await service.versionOf('other')).toBeNull();
    expect(await service.serve(user('other'), undefined)).toBeNull();
  });

  it('is off without the ERP photo store', async () => {
    const { repo, service } = await setup({ erpStore: false });
    repo.linked.set('acc-1', { kind: 'user', code: 0 });
    expect(await service.versionOf('acc-1')).toBeNull();
    expect(await service.serve(user('acc-1'), undefined)).toBeNull();
  });

  it('works without the own-photo store (ERP photo only) and still answers 503 when neither store exists', async () => {
    const onlyErp = await setup({ ownStore: false });
    onlyErp.repo.linked.set('acc-1', { kind: 'user', code: 0 });
    expect((await onlyErp.service.serve(user('acc-1'), undefined))?.kind).toBe('image');
    const neither = await setup({ ownStore: false, erpStore: false });
    await expect(neither.service.serve(user('acc-1'), undefined)).rejects.toMatchObject({ code: 'service_unavailable' });
  });

  it('a missing stored object is a storage defect (503), not "no photo"', async () => {
    const { repo, service, erpStore } = await setup();
    repo.linked.set('acc-1', { kind: 'user', code: 0 });
    erpStore.objects.clear();
    await expect(service.serve(user('acc-1'), undefined)).rejects.toBeDefined();
  });
});
