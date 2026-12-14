import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { TrackingView } from '@salesforce/contracts';
import { normalizeTrackingCode, publicTrackingOf, whatsappUrlOf } from '@salesforce/domain';
import { AppError } from '../http/app-error.js';
import { ServerCodeRejection } from '../http/server-code-rejection.js';
import { throttleAddress } from '../iam/client-address.js';
import { ThrottleRepository } from '../iam/throttle.repository.js';
import { errorLogFields, type Logger } from '../observability/logger.js';
import { CLOCK, LOGGER, type Clock } from '../platform/tokens.js';
import { OrderTrackingRepository } from './order-tracking.repository.js';

const THROTTLE_WINDOW_MS = 60_000;
const THROTTLE_PURGE_INTERVAL_MS = 10 * 60_000;
/** Attempts per minute: per address and per code (a code is guessed or shared, either way it is bounded). */
export const TRACKING_THROTTLE = { perAddress: 20, perCode: 20, missesPerMinute: 60 } as const;
const TRACKING_MISS_KEY = 'track:miss:global';

const SAO_PAULO_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Public order tracking. Authorised by the code alone (a bearer): the unknown code, the malformed code and an order that has no
 * public stage are the same 404. The answer is built from explicit fields (names, numbers, steps): never a row, never a price,
 * address, tax id, contact of the customer or item description. The code is never logged nor audited.
 */
@Injectable()
export class OrderTrackingService {
  constructor(
    @Inject(OrderTrackingRepository) private readonly repository: OrderTrackingRepository,
    @Inject(ThrottleRepository) private readonly throttle: ThrottleRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  #lastPurgeAt = 0;

  async view(rawCode: string, ip: string): Promise<TrackingView> {
    await this.admitAddress(ip);
    await this.admitMisses();
    const code = normalizeTrackingCode(rawCode);
    // A malformed code can never be a valid one: it is not a guess, so it does not spend the installation-wide budget.
    if (code === null) throw new AppError('not_found');
    await this.admitCode(code);
    const record = await this.repository.findByCode(code);
    if (record === null) return this.miss();

    const events = await this.repository.events(record.orderId);
    const currentStage = record.stage ?? events[events.length - 1]?.stage ?? null;
    if (currentStage === null) return this.miss();
    // No back-fill: an order that predates the history shows its creation date as "Recebido".
    const history = events.length > 0 ? events : [{ stage: 'received', at: record.createdAt }];
    const tracking = publicTrackingOf({ currentStage, events: history });
    if (tracking === null) throw new AppError('not_found');

    return {
      orderNumber: record.erpNumber,
      customerName: record.customerName,
      orderDate: SAO_PAULO_DATE.format(record.createdAt),
      itemCount: record.itemCount,
      invoiceNumber: currentStage === 'invoiced' ? record.invoiceNumber : null,
      carrierName: record.carrierName,
      inAnalysis: tracking.inAnalysis,
      steps: tracking.steps.map((step) => ({ key: step.key, label: step.label, state: step.state })),
      history: tracking.history.map((entry) => ({ label: entry.label, at: entry.at.toISOString() })),
      seller: record.sellerName === null ? null : { name: record.sellerName, whatsappUrl: whatsappUrlOf(record.sellerPhone) },
    };
  }

  /** The address counter comes first and alone: a flood of random codes ends there and never creates a per-code row. */
  private async admitAddress(ip: string): Promise<void> {
    await this.maybePurge();
    const address = await this.throttle.bumpWindow(`track:ip:${throttleAddress(ip)}`, this.clock(), THROTTLE_WINDOW_MS);
    if (address.count > TRACKING_THROTTLE.perAddress) throw new ServerCodeRejection(429);
  }

  /**
   * Installation-wide budget of failed lookups. The code is short by design (typed by the customer), so a distributed guess
   * (many addresses, one miss each) is bounded here: past the budget every lookup answers 429 until the window ends. Legitimate
   * refreshes are hits, never misses, so they do not spend it.
   */
  private async admitMisses(): Promise<void> {
    const state = await this.throttle.find(TRACKING_MISS_KEY);
    if (state === null) return;
    const fresh = this.clock().getTime() - state.windowStartedAt.getTime() < THROTTLE_WINDOW_MS;
    if (fresh && state.failures > TRACKING_THROTTLE.missesPerMinute) throw new ServerCodeRejection(429);
  }

  /** A lookup that found nothing: counts against the global budget, then the same 404 as every other miss. */
  private async miss(): Promise<never> {
    await this.throttle.bumpWindow(TRACKING_MISS_KEY, this.clock(), THROTTLE_WINDOW_MS);
    throw new AppError('not_found');
  }

  private async admitCode(code: string): Promise<void> {
    // Keyed by a hash prefix of the canonical code, never the code itself.
    const key = createHash('sha256').update(code).digest('hex').slice(0, 32);
    const perCode = await this.throttle.bumpWindow(`track:code:${key}`, this.clock(), THROTTLE_WINDOW_MS);
    if (perCode.count > TRACKING_THROTTLE.perCode) throw new ServerCodeRejection(429);
  }

  /** Amortised, at most once per interval per process: drops `track:*` counters whose window ended. */
  private async maybePurge(): Promise<void> {
    const now = this.clock();
    if (now.getTime() - this.#lastPurgeAt < THROTTLE_PURGE_INTERVAL_MS) return;
    this.#lastPurgeAt = now.getTime();
    try {
      await this.throttle.purgeExpiredWindows('track:', now, THROTTLE_WINDOW_MS);
    } catch (error) {
      this.logger.warn(errorLogFields(error), 'could not purge expired tracking throttle keys');
    }
  }
}
