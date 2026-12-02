import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { EnvValidationError } from '../../src/config/env.js';
import { loadWorkerConfig } from '../../src/config/worker-env.js';

const DATABASE_URL = 'postgres://user:not-a-real-password@127.0.0.1:5432/db';
const DIR = tmpdir();
const WORKER = { DATABASE_URL, NODE_ENV: 'development' } as const;

function problemsOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.problems.join('\n');
    throw error;
  }
  throw new Error('expected an EnvValidationError');
}

describe('worker ERP user photo configuration (owner item 1b)', () => {
  it('is disabled by default with documented defaults', () => {
    const { env } = loadWorkerConfig({ ...WORKER });
    expect(env).toMatchObject({
      USER_PHOTO_SYNC_ENABLED: false,
      USER_PHOTO_SYNC_CRON: '10 4 * * *',
      USER_PHOTO_MAX_BYTES: 2 * 1024 * 1024,
      USER_PHOTO_SYNC_CONCURRENCY: 2,
    });
  });

  it('fails fast when enabled without the persistent photo directory', () => {
    expect(problemsOf(() => loadWorkerConfig({ ...WORKER, USER_PHOTO_SYNC_ENABLED: 'true' }))).toMatch(/USER_PHOTO_SYNC_ENABLED=true/);
  });

  it('accepts enabled with an absolute directory', () => {
    const { env } = loadWorkerConfig({ ...WORKER, USER_PHOTO_SYNC_ENABLED: 'true', PRODUCT_MEDIA_DIR: DIR });
    expect(env.USER_PHOTO_SYNC_ENABLED).toBe(true);
  });

  it('refuses invalid scalars', () => {
    const text = problemsOf(() =>
      loadWorkerConfig({ ...WORKER, USER_PHOTO_SYNC_ENABLED: 'yes', USER_PHOTO_SYNC_CRON: 'daily', USER_PHOTO_MAX_BYTES: '10', USER_PHOTO_SYNC_CONCURRENCY: '99' }),
    );
    for (const name of ['USER_PHOTO_SYNC_ENABLED', 'USER_PHOTO_SYNC_CRON', 'USER_PHOTO_MAX_BYTES', 'USER_PHOTO_SYNC_CONCURRENCY']) expect(text).toMatch(new RegExp(name));
  });
});
