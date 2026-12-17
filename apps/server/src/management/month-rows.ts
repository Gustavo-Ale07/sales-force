import { managementMonthRows, type ManagementRow } from '@salesforce/domain';
import type { ManagementRepository } from './management.repository.js';

/**
 * The month's figures of every seller, the ONE computation behind "Vendas de <mês>" of Gestão and "Vendas do mês" of Início
 * (owner ruling 2026-12-17). Unscoped: the caller narrows the rows to what its user may see before totalling them
 * (`managementTotal`). `weekStart` only feeds the "Faturado na semana" figure.
 */
export async function readManagementRows(repository: ManagementRepository, month: string, weekStart = ''): Promise<ManagementRow[]> {
  const [sales, orders, frozen, goals] = await Promise.all([
    repository.sales({ month }),
    repository.orders({ month }),
    repository.frozen(month),
    repository.goals({ month }),
  ]);
  return managementMonthRows({ sales, orders, goals, frozen }, month, weekStart);
}
