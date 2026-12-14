import { OrderStatusCycle, type ExternalOrdersPass } from './order-status-cycle.js';
import { GatewayModeSchema } from '@salesforce/contracts';
import type { DbHandle } from '@salesforce/db';
import type { Secret } from '@salesforce/sankhya';
import { PgBoss } from 'pg-boss';
import type { Logger } from '../observability/logger.js';
import type { Clock } from '../platform/tokens.js';
import { withTimeout } from '../platform/with-timeout.js';
import {
  recordWorkerHeartbeat,
  type WorkerHeartbeatCursor,
} from '../platform/worker-heartbeat.js';
import { startHealthServer, WorkerHealth, type HealthServer } from './health.js';
import type { JobHandler } from './job-contract.js';
import { createBatchHandler } from './job-runner.js';
import { MIRROR_ENTITIES, mirrorQueueName, type MirrorEntity } from '../sync/mirror-entities.js';
import type { MirrorSyncService } from '../sync/mirror-sync.service.js';
import type { MirrorSchedules } from '../sync/schedules.js';
import type { ProductMediaSyncService } from '../media/product-media-sync.service.js';
import { MirrorSyncJob } from './jobs/mirror-sync.job.js';
import { ProductMediaSyncJob } from './jobs/product-media-sync.job.js';
import { UserPhotoSyncJob } from './jobs/user-photo-sync.job.js';
import type { UserPhotoSyncService } from '../media/user-photo-sync.service.js';
import { SyncHeartbeatJob } from './jobs/sync-heartbeat.job.js';
import type { OrderDeliveryService } from '../integration/order-delivery.service.js';
import type { OrderErpStatusService } from '../integration/order-erp-status.service.js';
import { OrderDeliveryJob, OrderDryRunPurgeJob, OrderErpStatusJob } from './jobs/order-delivery.job.js';
import type { ConfigurationSyncService } from '../sync/configuration-sync.service.js';
import { ConfigurationSyncJob } from './jobs/configuration-sync.job.js';
import type { SyncRefreshRunner } from '../sync/sync-refresh-runner.service.js';
import { SyncRefreshJob } from './jobs/sync-refresh.job.js';
import { NotificationSweepJob } from './jobs/notification-sweep.job.js';
import type { MailDispatchService } from '../mail/mail-dispatch.service.js';
import { MailDispatchJob } from './jobs/mail-dispatch.job.js';
import type { NotificationSweepService } from '../notifications/notification-sweep.service.js';
import { CustomerDeliveryJob, CustomerPayloadPurgeJob, CustomerRefusalPurgeJob } from './jobs/customer-delivery.job.js';
import type { CustomerPayloadRetention, CustomerRefusalRetention } from '../integration/customer-payload-retention.js';
import type { CustomerDeliveryService } from '../integration/customer-delivery.service.js';
import type { CustomerUpdateDeliveryService } from '../integration/customer-update-delivery.service.js';
import type { ProfilePhotoDeliveryService } from '../integration/profile-photo-delivery.service.js';

/** How often the worker looks for "Atualizar dados" requests recorded by the API. */
export const SYNC_REFRESH_POLL_MS = 2_000;
import {
  CONFIGURATION_SYNC_CRON,
  CUSTOMER_DELIVERY_CRON,
  NOTIFICATION_SWEEP_CRON,
  CUSTOMER_DELIVERY_TRIGGER_MS,
  NOTIFICATION_PUSH_TRIGGER_MS,
  MAIL_DISPATCH_CRON,
  MAIL_DISPATCH_TRIGGER_MS,
  PROFILE_PHOTO_DELIVERY_TRIGGER_MS,
  ORDER_DELIVERY_CRON,
  ORDER_DRY_RUN_PURGE_CRON,
  CUSTOMER_PAYLOAD_PURGE_CRON,
  CUSTOMER_REFUSAL_PURGE_CRON,
  ORDER_DELIVERY_TRIGGER_MS,
  QUEUE_NAMES,
  QUEUE_REGISTRY,
  type QueueSpec,
} from './queues.js';

export const QUEUE_INSTALL_HINT =
  'Run the one-shot queue installation before starting the worker (pnpm db:queue:install). ' +
  'Queue tables are installed like migrations, never at worker start (DATA-2).';

export class WorkerStartError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'WorkerStartError';
  }
}

export interface WorkerRuntimeOptions {
  readonly databaseUrl: Secret;
  readonly heartbeatCron: string;
  readonly shutdownTimeoutMs: number;
  /** Loopback health endpoint; `null` disables it (tests). Port 0 picks a free port. */
  readonly health: { readonly host: string; readonly port: number } | null;
  readonly gatewayMode: string;
  /** pg-boss connection pool size (default 5). */
  readonly poolMax?: number;
  /** Idle poll interval of every queue worker, in seconds (>= 0.5, default 2). */
  readonly pollingIntervalSeconds?: number;
  /** RT-1: period of the in-process order status cycle (default 30 s, minimum 10 s). */
  readonly orderStatusCycleMs?: number;
}

export interface WorkerRuntimeDeps {
  readonly logger: Logger;
  readonly db: DbHandle;
  readonly now: Clock;
  readonly options: WorkerRuntimeOptions;
  /** Queues that must exist (default: the registry). */
  readonly queues?: readonly QueueSpec[];
  /** Handlers registered in addition to the built-in ones (tests, later modules). */
  readonly extraHandlers?: readonly JobHandler<unknown>[];
  /**
   * Mirror synchronization (WP 0.8): the service that reads Sankhya (read port only) and the cron of
   * each entity (`null` = not scheduled). Absent = no mirror jobs (the API-less unit tests).
   */
  readonly mirror?: {
    readonly service: MirrorSyncService;
    readonly schedules: MirrorSchedules;
    /** Entities enqueued once at startup (the login directory), in this order. */
    readonly startupSync?: readonly MirrorEntity[];
  };
  /**
   * Product photo synchronization. Present only when PRODUCT_MEDIA_SYNC_ENABLED=true: the handler is then
   * registered and `media.products` scheduled with `cron`. Absent = no handler, and a schedule stored by an
   * earlier configuration is dropped.
   */
  readonly media?: { readonly service: ProductMediaSyncService; readonly cron: string };
  /** ERP user photo synchronization (owner item 1b). Present only when USER_PHOTO_SYNC_ENABLED=true; same semantics as `media`. */
  readonly userPhotos?: { readonly service: UserPhotoSyncService; readonly cron: string };
  /**
   * ERP order delivery (SNK-7). Present only when the order-write switch is on (mode dry_run or live);
   * absent = no handler, and a schedule stored by an earlier configuration is dropped.
   */
  readonly orderDelivery?: { readonly service: OrderDeliveryService; readonly status?: OrderErpStatusService; readonly external?: ExternalOrdersPass; readonly triggerMs?: number };
  /**
   * ERP customer delivery (D-AR). Present only when the worker-side customer-write switch is on (Sandbox/staging); absent = no
   * handler, and a schedule stored by an earlier configuration is dropped. The short trigger runs the same sweep every
   * couple of seconds (the API waits up to 15 s); claiming uses SKIP LOCKED, so overlapping runs are safe.
   */
  /** Personal-data retention of finished customer commands (M-5). Independent of the customer-write switch: the data persists after it is turned off. */
  readonly customerPayloadRetention?: { readonly service: CustomerPayloadRetention };
  /** Daily purge of refused-duplicate records older than 24 hours. Independent of the customer-write switch. */
  readonly customerRefusalRetention?: { readonly service: CustomerRefusalRetention };
  readonly customerDelivery?: { readonly service: CustomerDeliveryService; readonly updates?: CustomerUpdateDeliveryService; readonly triggerMs?: number };
  /**
   * ERP profile photo delivery (spike S1.8). Present only when the worker-side photo-write switch is on (Sandbox/staging). It runs from a
   * short-interval sweep over `integration_outbox` only (the outbox row is the business record and carries retries/backoff; there is
   * no pg-boss queue for it).
   */
  readonly profilePhotoDelivery?: { readonly service: ProfilePhotoDeliveryService; readonly triggerMs?: number };
  /**
   * Configuration read from Sankhya (CFG-8). Present only when CONFIG_SYNC_FROM_SANKHYA=1: the handler is then
   * registered, `sync.configuration` scheduled every 15 minutes and enqueued once at start. Absent = no handler, and a
   * schedule stored by an earlier configuration is dropped.
   */
  readonly configurationSync?: { readonly service: ConfigurationSyncService };
  /**
   * On-demand "Atualizar dados" (D-AB B3). Present whenever the mirror is wired: the API only records the request in
   * `sync_refresh`; this runtime polls it and enqueues `sync.refresh.on-demand`.
   */
  readonly syncRefresh?: { readonly runner: SyncRefreshRunner; readonly pollMs?: number };
  /** RF-NOT: notification generation, task reminders and push. Absent = no handler and the schedule is dropped. */
  readonly notifications?: { readonly service: NotificationSweepService; readonly pushTriggerMs?: number };
  /** Customer e-mails (`mail.dispatch`). The service itself does nothing while the SMTP relay is not configured. */
  readonly mail?: { readonly service: MailDispatchService; readonly triggerMs?: number };
  /** Immediate reread of the Realizado after order changes; its triggers are wired into the order services, here only the shutdown. */
  readonly realizedRefresh?: { stop(): Promise<void> };
}

/**
 * The Worker process runtime (STACK-2): pg-boss workers for every registered handler, the scheduled
 * `sync.heartbeat`, the loopback health endpoint and graceful shutdown. It never runs migrations or
 * installs queue tables (DATA-2): a missing pg-boss schema or queue stops the start with an
 * actionable message. It never writes to Sankhya (SNK-4): the only handlers that touch the gateway are
 * the mirror sync jobs, which use its read port.
 */
export class WorkerRuntime {
  readonly health: WorkerHealth;
  #boss: PgBoss | undefined;
  #healthServer: HealthServer | undefined;
  #started = false;
  #refreshTimer: ReturnType<typeof setInterval> | undefined;
  #customerTimer: ReturnType<typeof setInterval> | undefined;
  #photoTimer: ReturnType<typeof setInterval> | undefined;
  #orderTimer: ReturnType<typeof setInterval> | undefined;
  #pushTimer: ReturnType<typeof setInterval> | undefined;
  #mailTimer: ReturnType<typeof setInterval> | undefined;
  #statusCycle: OrderStatusCycle | undefined;

  constructor(private readonly deps: WorkerRuntimeDeps) {
    this.health = new WorkerHealth(deps.now);
  }

  /** Port of the health endpoint once started (undefined when disabled). */
  get healthPort(): number | undefined {
    return this.#healthServer?.port;
  }

  get boss(): PgBoss {
    if (this.#boss === undefined) throw new WorkerStartError('The worker is not started.');
    return this.#boss;
  }

  async start(): Promise<void> {
    if (this.#started) throw new WorkerStartError('The worker is already started.');
    const { logger, options } = this.deps;
    const queues = this.deps.queues ?? QUEUE_REGISTRY;

    const boss = new PgBoss({
      connectionString: options.databaseUrl.reveal(),
      application_name: 'salesforce-worker',
      max: options.poolMax ?? 5,
      // DATA-2: the pg-boss schema is installed by the one-shot `queue:install`, never here.
      migrate: false,
      createSchema: false,
    });
    boss.on('error', (error) => logger.error({ err: error }, 'pg-boss error'));
    this.#boss = boss;

    try {
      await boss.start();
    } catch (cause) {
      this.#boss = undefined;
      throw new WorkerStartError(`Cannot start the job queue (pg-boss). ${QUEUE_INSTALL_HINT}`, { cause });
    }

    const mirrorSchedules: Record<string, string> = {};
    try {
      for (const spec of queues) {
        if ((await boss.getQueue(spec.name)) === null) {
          throw new WorkerStartError(`Queue "${spec.name}" does not exist. ${QUEUE_INSTALL_HINT}`);
        }
      }

      const heartbeatCursor: WorkerHeartbeatCursor = {
        gatewayMode: GatewayModeSchema.exclude(['unknown']).parse(options.gatewayMode),
        startedAt: this.deps.now().toISOString(),
      };
      const heartbeat = new SyncHeartbeatJob(this.deps.db.db, heartbeatCursor, (at) => this.health.recordBeat(at));
      const { mirror } = this.deps;
      const mirrorHandlers = mirror === undefined ? [] : MIRROR_ENTITIES.map((entity) => new MirrorSyncJob(entity, mirror.service));
      const { media } = this.deps;
      const mediaHandlers = media === undefined ? [] : [new ProductMediaSyncJob(media.service)];
      const { userPhotos } = this.deps;
      const userPhotoHandlers = userPhotos === undefined ? [] : [new UserPhotoSyncJob(userPhotos.service)];
      const { orderDelivery } = this.deps;
      const orderHandlers =
        orderDelivery === undefined
          ? []
          : [
              new OrderDeliveryJob(orderDelivery.service),
              new OrderDryRunPurgeJob(orderDelivery.service),
              ...(orderDelivery.status === undefined ? [] : [new OrderErpStatusJob(orderDelivery.status)]),
            ];
      const { customerDelivery } = this.deps;
      const { customerPayloadRetention, customerRefusalRetention } = this.deps;
      const customerHandlers = [
        ...(customerRefusalRetention === undefined ? [] : [new CustomerRefusalPurgeJob(customerRefusalRetention.service)]),
        ...(customerDelivery === undefined ? [] : [new CustomerDeliveryJob(customerDelivery.service)]),
        ...(customerPayloadRetention === undefined ? [] : [new CustomerPayloadPurgeJob(customerPayloadRetention.service)]),
      ];
      const { configurationSync } = this.deps;
      const configurationHandlers = configurationSync === undefined ? [] : [new ConfigurationSyncJob(configurationSync.service)];
      const { syncRefresh } = this.deps;
      const refreshHandlers =
        syncRefresh === undefined || !queues.some((spec) => spec.name === QUEUE_NAMES.syncRefreshOnDemand)
          ? []
          : [new SyncRefreshJob(syncRefresh.runner)];
      const { notifications } = this.deps;
      const notificationHandlers = notifications === undefined ? [] : [new NotificationSweepJob(notifications.service)];
      const { mail } = this.deps;
      const mailHandlers = mail === undefined || !queues.some((spec) => spec.name === QUEUE_NAMES.mailDispatch) ? [] : [new MailDispatchJob(mail.service)];
      const handlers: readonly JobHandler<unknown>[] = [
        heartbeat,
        ...mailHandlers,
        ...notificationHandlers,
        ...refreshHandlers,
        ...mirrorHandlers,
        ...mediaHandlers,
        ...userPhotoHandlers,
        ...orderHandlers,
        ...customerHandlers,
        ...configurationHandlers,
        ...(this.deps.extraHandlers ?? []),
      ];

      for (const handler of handlers) {
        await boss.work(
          handler.queue,
          {
            perJobResults: true,
            batchSize: 5,
            localConcurrency: 1,
            pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2,
          },
          createBatchHandler(handler, { logger, now: this.deps.now }),
        );
        logger.info({ queue: handler.queue }, 'job handler registered');
      }

      // Idempotent upsert: a changed HEARTBEAT_CRON replaces the stored schedule.
      await boss.schedule(QUEUE_NAMES.syncHeartbeat, options.heartbeatCron, {});
      for (const entity of mirror === undefined ? [] : MIRROR_ENTITIES) {
        const cron = mirror?.schedules[entity] ?? null;
        if (cron === null) {
          // Disabled: drop a schedule stored by an earlier configuration.
          await boss.unschedule(mirrorQueueName(entity));
        } else {
          await boss.schedule(mirrorQueueName(entity), cron, {});
          mirrorSchedules[entity] = cron;
        }
      }

      for (const entity of mirror?.startupSync ?? []) {
        await boss.send(mirrorQueueName(entity), {}, { singletonKey: 'startup', singletonSeconds: 300 });
        logger.info({ entity }, 'startup mirror sync enqueued');
      }

      if (queues.some((spec) => spec.name === QUEUE_NAMES.mediaProducts)) {
        if (media === undefined) {
          // Disabled: drop a schedule stored by an earlier configuration.
          await boss.unschedule(QUEUE_NAMES.mediaProducts);
        } else {
          await boss.schedule(QUEUE_NAMES.mediaProducts, media.cron, {});
        }
      }

      if (queues.some((spec) => spec.name === QUEUE_NAMES.mediaUserPhotos)) {
        if (userPhotos === undefined) {
          // Disabled: drop a schedule stored by an earlier configuration.
          await boss.unschedule(QUEUE_NAMES.mediaUserPhotos);
        } else {
          await boss.schedule(QUEUE_NAMES.mediaUserPhotos, userPhotos.cron, {});
        }
      }

      for (const [queue, cron] of [
        [QUEUE_NAMES.integrationOrderDeliver, ORDER_DELIVERY_CRON],
        [QUEUE_NAMES.integrationOrderDryRunPurge, ORDER_DRY_RUN_PURGE_CRON],
      ] as const) {
        if (!queues.some((spec) => spec.name === queue)) continue;
        // Disabled: drop a schedule stored by an earlier configuration (the switch is off by default).
        if (orderDelivery === undefined) await boss.unschedule(queue);
        else await boss.schedule(queue, cron, {});
      }
      // RT-1: the 15-minute status cron is replaced by the in-process cycle (below); drop a schedule stored by an earlier version.
      if (queues.some((spec) => spec.name === QUEUE_NAMES.syncErpOrderStatus)) await boss.unschedule(QUEUE_NAMES.syncErpOrderStatus);
      if (orderDelivery?.status !== undefined) {
        this.#statusCycle = new OrderStatusCycle({
          db: this.deps.db,
          status: orderDelivery.status,
          ...(orderDelivery.external === undefined ? {} : { external: orderDelivery.external }),
          // A changed stage notifies at once (the seller's push in seconds); the cron sweep stays as the safety net.
          ...(notifications === undefined ? {} : { onOrdersChanged: async () => void (await notifications.service.run()) }),
          logger,
          now: this.deps.now,
          ...(options.orderStatusCycleMs === undefined ? {} : { cycleMs: options.orderStatusCycleMs }),
        });
        this.#statusCycle.start();
      }

      if (queues.some((spec) => spec.name === QUEUE_NAMES.integrationCustomerDeliver)) {
        // Disabled (the default): drop a schedule stored by an earlier configuration.
        if (customerDelivery === undefined) await boss.unschedule(QUEUE_NAMES.integrationCustomerDeliver);
        else await boss.schedule(QUEUE_NAMES.integrationCustomerDeliver, CUSTOMER_DELIVERY_CRON, {});
      }
      if (queues.some((spec) => spec.name === QUEUE_NAMES.notificationsSweep)) {
        if (notifications === undefined) await boss.unschedule(QUEUE_NAMES.notificationsSweep);
        else await boss.schedule(QUEUE_NAMES.notificationsSweep, NOTIFICATION_SWEEP_CRON, {});
      }
      if (queues.some((spec) => spec.name === QUEUE_NAMES.notificationsSweep)) {
        if (notifications === undefined) await boss.unschedule(QUEUE_NAMES.notificationsSweep);
        else await boss.schedule(QUEUE_NAMES.notificationsSweep, NOTIFICATION_SWEEP_CRON, {});
      }
      if (queues.some((spec) => spec.name === QUEUE_NAMES.integrationCustomerPayloadPurge)) {
        if (customerPayloadRetention === undefined) await boss.unschedule(QUEUE_NAMES.integrationCustomerPayloadPurge);
        else await boss.schedule(QUEUE_NAMES.integrationCustomerPayloadPurge, CUSTOMER_PAYLOAD_PURGE_CRON, {});
      }
      if (queues.some((spec) => spec.name === QUEUE_NAMES.integrationCustomerRefusalPurge)) {
        if (customerRefusalRetention === undefined) await boss.unschedule(QUEUE_NAMES.integrationCustomerRefusalPurge);
        else await boss.schedule(QUEUE_NAMES.integrationCustomerRefusalPurge, CUSTOMER_REFUSAL_PURGE_CRON, {});
      }
      if (notifications !== undefined) this.#startPushTrigger(notifications);
      if (queues.some((spec) => spec.name === QUEUE_NAMES.mailDispatch)) {
        if (mail === undefined) await boss.unschedule(QUEUE_NAMES.mailDispatch);
        else await boss.schedule(QUEUE_NAMES.mailDispatch, MAIL_DISPATCH_CRON, {});
      }
      if (mail !== undefined) this.#startMailTrigger(mail);
      if (customerDelivery !== undefined && customerHandlers.length > 0) this.#startCustomerTrigger(customerDelivery);
      if (this.deps.profilePhotoDelivery !== undefined) this.#startPhotoTrigger(this.deps.profilePhotoDelivery);
      if (orderDelivery !== undefined && queues.some((spec) => spec.name === QUEUE_NAMES.integrationOrderDeliver)) this.#startOrderTrigger(orderDelivery);

      if (queues.some((spec) => spec.name === QUEUE_NAMES.syncConfiguration)) {
        if (configurationSync === undefined) {
          // Disabled (the default): drop a schedule stored by an earlier configuration.
          await boss.unschedule(QUEUE_NAMES.syncConfiguration);
        } else {
          await boss.schedule(QUEUE_NAMES.syncConfiguration, CONFIGURATION_SYNC_CRON, {});
          await boss.send(QUEUE_NAMES.syncConfiguration, {}, { singletonKey: 'startup', singletonSeconds: 300 });
          logger.info('startup configuration sync enqueued');
        }
      }

      if (refreshHandlers.length > 0 && syncRefresh !== undefined) this.#startRefreshPoller(boss, syncRefresh);

      this.health.markStarted();
      // First beat right away, so the API sees the worker (and its gateway mode) without waiting a minute.
      const firstBeat = this.deps.now();
      await recordWorkerHeartbeat(this.deps.db.db, heartbeatCursor, firstBeat);
      this.health.recordBeat(firstBeat);

      if (options.health !== null) {
        this.#healthServer = await startHealthServer({ ...options.health, health: this.health, logger });
      }
    } catch (error) {
      await this.#stopBoss(false);
      throw error;
    }

    this.#started = true;
    logger.info(
      { gatewayMode: options.gatewayMode, heartbeatCron: options.heartbeatCron, mirrorSchedules, mediaCron: this.deps.media?.cron ?? null },
      'worker started',
    );
  }

  /** Graceful shutdown: stop taking jobs, let running ones finish (bounded), then close pg-boss. */
  async stop(): Promise<void> {
    this.health.markStopping();
    await this.#healthServer?.close();
    this.#healthServer = undefined;
    await this.#stopBoss(true);
    this.#started = false;
    this.deps.logger.info('worker stopped');
  }

  /** Hands the pending "Atualizar dados" requests to the queue (one job per request: the singleton key is its id). */
  #startRefreshPoller(boss: PgBoss, refresh: { readonly runner: SyncRefreshRunner; readonly pollMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await refresh.runner.closeStale();
        for (const refreshId of await refresh.runner.pendingIds()) {
          await boss.send(QUEUE_NAMES.syncRefreshOnDemand, { refreshId }, { singletonKey: refreshId });
        }
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'on-demand refresh poll failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#refreshTimer = setInterval(() => void tick(), refresh.pollMs ?? SYNC_REFRESH_POLL_MS);
  }

  /** Short-interval sweep of due profile photo writes (spike S1.8); never overlaps itself, and a failing run only logs. */
  #startPhotoTrigger(delivery: { readonly service: ProfilePhotoDeliveryService; readonly triggerMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await delivery.service.runDue();
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'profile photo delivery trigger failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#photoTimer = setInterval(() => void tick(), delivery.triggerMs ?? PROFILE_PHOTO_DELIVERY_TRIGGER_MS);
  }

  /** Short-interval sweep of due customer creations; never overlaps itself, and a failing run only logs. */
  #startCustomerTrigger(delivery: { readonly service: CustomerDeliveryService; readonly updates?: CustomerUpdateDeliveryService; readonly triggerMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await delivery.service.runDue();
        await delivery.updates?.runDue();
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'customer delivery trigger failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#customerTimer = setInterval(() => void tick(), delivery.triggerMs ?? CUSTOMER_DELIVERY_TRIGGER_MS);
  }

  /**
   * Short-interval sweep of due order deliveries (the outbox row decides what is due), so the Sankhya number reaches the Force order
   * seconds after Confirmar instead of at the next minute boundary. When a sweep delivered something, the stage of the delivered
   * orders is read right away (read-only), so "Recebido no Sankhya" does not wait for the 15-minute status job. Never overlaps itself;
   * a failing run only logs.
   */
  #startOrderTrigger(delivery: { readonly service: OrderDeliveryService; readonly status?: OrderErpStatusService; readonly triggerMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        const summary = await delivery.service.runDue();
        if (summary.processed > 0 && delivery.status !== undefined) await delivery.status.runStageOnce({ reuseMs: 30_000 });
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'order delivery trigger failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#orderTimer = setInterval(() => void tick(), delivery.triggerMs ?? ORDER_DELIVERY_TRIGGER_MS);
  }

  /** Short-interval push of pending notifications (the minute sweep stays as the safety net); never overlaps itself, a failing run only logs. */
  #startPushTrigger(notifications: { readonly service: NotificationSweepService; readonly pushTriggerMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await notifications.service.dispatchPending();
      } catch (error) {
        this.deps.logger.warn({ err: error }, 'notification push trigger failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#pushTimer = setInterval(() => void tick(), notifications.pushTriggerMs ?? NOTIFICATION_PUSH_TRIGGER_MS);
  }

  /** Short-interval dispatch of due customer e-mails (the minute cron stays as the safety net); never overlaps itself, a failing run only logs. */
  #startMailTrigger(mail: { readonly service: MailDispatchService; readonly triggerMs?: number }): void {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await mail.service.run();
      } catch (error) {
        this.deps.logger.warn({ errorName: error instanceof Error ? error.name : 'unknown' }, 'mail dispatch trigger failed; the next tick retries');
      } finally {
        busy = false;
      }
    };
    this.#mailTimer = setInterval(() => void tick(), mail.triggerMs ?? MAIL_DISPATCH_TRIGGER_MS);
  }

  async #stopBoss(graceful: boolean): Promise<void> {
    if (this.#mailTimer !== undefined) clearInterval(this.#mailTimer);
    this.#mailTimer = undefined;
    if (this.#pushTimer !== undefined) clearInterval(this.#pushTimer);
    this.#pushTimer = undefined;
    if (this.#orderTimer !== undefined) clearInterval(this.#orderTimer);
    this.#orderTimer = undefined;
    await this.#statusCycle?.stop();
    this.#statusCycle = undefined;
    if (this.deps.realizedRefresh !== undefined) {
      await withTimeout(this.deps.realizedRefresh.stop(), this.deps.options.shutdownTimeoutMs, 'Realizado reread stop').catch((error: unknown) =>
        this.deps.logger.warn({ err: error }, 'the Realizado reread did not stop in time'),
      );
    }
    if (this.#refreshTimer !== undefined) clearInterval(this.#refreshTimer);
    this.#refreshTimer = undefined;
    if (this.#customerTimer !== undefined) clearInterval(this.#customerTimer);
    this.#customerTimer = undefined;
    if (this.#photoTimer !== undefined) clearInterval(this.#photoTimer);
    this.#photoTimer = undefined;
    const boss = this.#boss;
    this.#boss = undefined;
    if (boss === undefined) return;
    try {
      await boss.stop({ graceful, timeout: this.deps.options.shutdownTimeoutMs, close: true });
    } catch (error) {
      this.deps.logger.error({ err: error }, 'error while stopping pg-boss');
    }
  }
}
