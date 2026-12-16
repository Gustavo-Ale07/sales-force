import { describe, expect, it } from 'vitest';
import { companyNamesFromCursor, companyNamesOf } from '../../src/configuration/company-names.js';

describe('company names', () => {
  it('keeps the trade name and leaves out companies without one', () => {
    expect(
      companyNamesOf([
        { companyCode: 1, tradeName: '  Empresa Matriz  ' },
        { companyCode: 2, tradeName: null },
        { companyCode: 3, tradeName: '   ' },
      ]),
    ).toEqual([{ code: 1, name: 'Empresa Matriz' }]);
  });

  it('reads them back from the sync cursor and ignores an older or malformed cursor', () => {
    expect(companyNamesFromCursor({ strategy: 'configuration', companies: [{ code: 1, name: 'Filial' }, null, { code: '2', name: 'x' }] })).toEqual(
      new Map([[1, 'Filial']]),
    );
    expect(companyNamesFromCursor({ strategy: 'configuration' }).size).toBe(0);
    expect(companyNamesFromCursor(null).size).toBe(0);
  });
});
