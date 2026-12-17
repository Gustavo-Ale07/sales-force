import type { Database } from '@salesforce/db';
import { CalendarRepository } from '../management/calendar.repository.js';
import { InsightRepository } from '../management/insight.repository.js';
import { ManagementRepository } from '../management/management.repository.js';
import { PortfolioRepository } from '../management/portfolio.repository.js';
import type { Clock } from '../platform/tokens.js';
import type { Logger } from '../observability/logger.js';
import { OwnerDigestService, type OwnerDigestMail } from './owner-digest.service.js';
import { OwnerViewRepository } from './owner-view.repository.js';
import { OwnerViewService } from './owner-view.service.js';

/** The 7h summary of the worker: the same figures the screen shows. */
export function ownerDigest(db: Database, now: Clock, logger: Logger, mail: OwnerDigestMail | null): OwnerDigestService {
  const invoices = new InsightRepository(db);
  const calendar = new CalendarRepository(db);
  const view = new OwnerViewService(new OwnerViewRepository(db), invoices, new ManagementRepository(db), new PortfolioRepository(db), calendar, now);
  return new OwnerDigestService({ db, now, calendar, invoices, view: () => view.build(), mail, logger });
}
