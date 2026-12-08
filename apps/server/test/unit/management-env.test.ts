import { describe, expect, it } from 'vitest';
import { ApiEnvSchema } from '../../src/config/api-env.js';
import { WorkerEnvSchema, loadWorkerConfig } from '../../src/config/worker-env.js';

const logins = (value: string | undefined) => ApiEnvSchema.shape.MANAGEMENT_PANEL_LOGINS.safeParse(value);

describe('MANAGEMENT_PANEL_LOGINS (API)', () => {
  it('is no restriction when unset or empty, else a case-insensitive list', () => {
    for (const value of [undefined, '', '   ']) expect(logins(value).data).toBeNull();
    expect(logins(' Sup , Maria.Silva ,').data).toEqual(['sup', 'maria.silva']);
  });

  it('refuses a value that names nobody instead of opening the panel to every manager', () => {
    expect(logins(' , ,').success).toBe(false);
  });
});

describe('management panel worker settings', () => {
  const base = { NODE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db' };

  it('reads the manager group and the optional seller-group source', () => {
    const config = loadWorkerConfig({ ...base, EXTERNAL_MANAGER_GROUP_CODE: '6', SANKHYA_SELLER_GROUP_FIELD: 'AD_CAMPO', SANKHYA_SELLER_GROUP_TABLE: 'AD_TABELA' });
    expect(config.panelSellers).toEqual({ managerGroupCode: 6, sellerGroup: { field: 'AD_CAMPO', table: 'AD_TABELA' } });
    expect(loadWorkerConfig({ ...base, SANKHYA_SELLER_GROUP_FIELD: '', SANKHYA_SELLER_GROUP_TABLE: '' }).panelSellers).toEqual({ managerGroupCode: null, sellerGroup: null });
  });

  it('refuses half a pair and anything that is not an identifier', () => {
    expect(() => loadWorkerConfig({ ...base, SANKHYA_SELLER_GROUP_FIELD: 'AD_CAMPO' })).toThrow(/set both or neither/);
    for (const value of ['x', 'A B', "A'--", 'A;B']) expect(WorkerEnvSchema.shape.SANKHYA_SELLER_GROUP_TABLE.safeParse(value).success).toBe(false);
  });
});
