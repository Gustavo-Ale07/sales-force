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

  it('leaves the commission off without its function and the history empty without TOPs', () => {
    const config = loadWorkerConfig({ ...base, SANKHYA_COMMISSION_BILLING_FUNCTION: 'FN_FAT', SANKHYA_LEGACY_HISTORY_TOPS: '' });
    expect(config.panelCommission).toBeNull();
    expect(config.legacyHistoryTops).toEqual([]);
  });

  it('reads the commission functions, promo and history TOPs, refusing unsafe values', () => {
    const config = loadWorkerConfig({ ...base, SANKHYA_COMMISSION_FUNCTION: 'FN_ITEM', SANKHYA_PROMO_TOPS: '10, 20', SANKHYA_LEGACY_HISTORY_TOPS: '30' });
    expect(config.panelCommission).toEqual({ commissionFunction: 'FN_ITEM', billingFunction: null, promoTopCodes: [10, 20], ruleTable: null });
    expect(loadWorkerConfig({ ...base, SANKHYA_COMMISSION_FUNCTION: 'FN_ITEM', SANKHYA_COMMISSION_RULE_TABLE: 'AD_REGRA' }).panelCommission?.ruleTable).toBe('AD_REGRA');
    for (const name of ['A.B', 'A'.repeat(28)]) expect(() => loadWorkerConfig({ ...base, SANKHYA_COMMISSION_RULE_TABLE: name })).toThrow(/SANKHYA_COMMISSION_RULE_TABLE/);
    expect(config.legacyHistoryTops).toEqual([30]);
    for (const name of ['fn', 'A.B', 'F(1)', "F'--"]) expect(() => loadWorkerConfig({ ...base, SANKHYA_COMMISSION_FUNCTION: name })).toThrow(/SANKHYA_COMMISSION_FUNCTION/);
    expect(() => loadWorkerConfig({ ...base, SANKHYA_PROMO_TOPS: '0' })).toThrow(/SANKHYA_PROMO_TOPS/);
  });

  it('refuses half a pair and anything that is not an identifier', () => {
    expect(() => loadWorkerConfig({ ...base, SANKHYA_SELLER_GROUP_FIELD: 'AD_CAMPO' })).toThrow(/set both or neither/);
    for (const value of ['x', 'A B', "A'--", 'A;B']) expect(WorkerEnvSchema.shape.SANKHYA_SELLER_GROUP_TABLE.safeParse(value).success).toBe(false);
  });
});
