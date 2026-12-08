import { Inject, Injectable } from '@nestjs/common';
import type { MyPortfolio } from '@salesforce/contracts';
import { portfolioSituation, portfolioTally } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { CLOCK, type Clock } from '../platform/tokens.js';
import { businessDay } from './context.service.js';
import { PortfolioRepository } from './portfolio.repository.js';

/**
 * The seller's own portfolio ("Carteira"). Not part of the management panel and not gated by it: the only customers read are those of
 * the seller codes of the caller's central scope (never a request parameter), and no money value leaves this service.
 */
@Injectable()
export class PortfolioService {
  constructor(
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(PortfolioRepository) private readonly repository: PortfolioRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async mine(user: CurrentUser): Promise<MyPortfolio> {
    const { scope } = await this.policy.accessContext(user);
    // A whole-installation scope is not "my portfolio": refused even if the route policy ever widened.
    if (scope.kind !== 'sellers') throw new AppError('forbidden');
    const month = businessDay(this.clock()).slice(0, 7);
    const syncedAt = await this.repository.syncedAt();
    const customers = syncedAt === null ? [] : await this.repository.customers(scope.sellerCodes, month);
    const { counts, newCustomers, reactivated } = portfolioTally(
      customers.map((customer) => customer.history),
      month,
    );
    const away: Record<'atRisk' | 'stopped', MyPortfolio['atRisk']> = { atRisk: [], stopped: [] };
    for (const customer of customers) {
      const situation = portfolioSituation(customer.history, month);
      if (situation === null || situation.status === 'active') continue;
      away[situation.status].push({
        customerCode: customer.customerCode,
        name: customer.name,
        city: customer.city,
        months: situation.monthsSince,
        phone: customer.phone,
      });
    }
    for (const list of Object.values(away)) list.sort((a, b) => b.months - a.months || a.name.localeCompare(b.name, 'pt-BR'));
    return { month, syncedAt: syncedAt?.toISOString() ?? null, counts, newCustomers, reactivated, ...away };
  }
}
