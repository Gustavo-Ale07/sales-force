/**
 * Company names (TSIEMP.NOMEFANTASIA), read by the worker with the configuration sync and kept in its `sync_state` cursor:
 * the API, which has no Sankhya access, shows the name instead of the code.
 */
export interface CompanyName {
  readonly code: number;
  readonly name: string;
}

export function companyNamesOf(rows: readonly { readonly companyCode: number; readonly tradeName: string | null }[]): CompanyName[] {
  return rows.flatMap((row) => {
    const name = row.tradeName?.trim() ?? '';
    return name === '' ? [] : [{ code: row.companyCode, name: name.slice(0, 200) }];
  });
}

/** Tolerant read: a cursor written before the names existed (or anything unexpected) gives no names. */
export function companyNamesFromCursor(cursor: unknown): Map<number, string> {
  const companies = typeof cursor === 'object' && cursor !== null ? (cursor as { companies?: unknown }).companies : undefined;
  if (!Array.isArray(companies)) return new Map();
  return new Map(
    companies.flatMap((entry: unknown): [number, string][] => {
      const { code, name } = (entry ?? {}) as { code?: unknown; name?: unknown };
      return typeof code === 'number' && typeof name === 'string' && name !== '' ? [[code, name]] : [];
    }),
  );
}
