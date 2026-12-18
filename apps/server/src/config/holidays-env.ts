import { parseRegionalHolidays } from '@salesforce/domain';
import { z } from 'zod';

/**
 * `REGIONAL_HOLIDAYS` (API and worker): the state and city holidays of the installation, never literals in the code. Entries
 * separated by `;`, each `MM-DD:Name` or `easter+N:Name` (Corpus Christi is `easter+60`). Unset = only the national ones. A
 * mistyped entry stops the start, so a wrong holiday does not go unnoticed.
 */
export const RegionalHolidaysEnv = z
  .string()
  .optional()
  .transform((value, ctx) => {
    const { holidays, problems } = parseRegionalHolidays(value ?? '');
    for (const message of problems) ctx.addIssue({ code: 'custom', message });
    return holidays;
  });
