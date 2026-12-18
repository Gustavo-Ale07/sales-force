import type { ManagementSellerConfig } from '@salesforce/sankhya';
import { Module, type DynamicModule } from '@nestjs/common';
import type { DbHandle } from '@salesforce/db';
import type { Logger } from '../observability/logger.js';
import { InfrastructureModule, type InfrastructureDeps } from '../platform/infrastructure.module.js';
import { CLOCK, DATABASE_HANDLE, LOGGER, type Clock } from '../platform/tokens.js';
import { loadCurrentReadScope } from '../sync/mirror-scope.js';
import { notifyTopic } from '../platform/pg-listener.js';
import { REALIZED_ENTITIES, RealizedRefresh } from '../sync/realized-refresh.js';
import { ConsistencyAwareMirrorSyncService } from '../consistency/consistency-aware-mirror.js';
import { ConsistencyCycle, isConsistencyCheckEnabled } from '../consistency/consistency-cycle.js';
import { ConsistencyVerifier, type ConsistencyVerifierDeps } from '../consistency/consistency-verifier.js';
import type { MirrorGateway } from '../sync/mirror-entities.js';
import type { MirrorEntity, PanelCommissionConfig } from '../sync/mirror-entities.js';
import type { MirrorSchedules } from '../sync/schedules.js';
import { ProductMediaSyncService, type MediaGateway, type ProductMediaSettings } from '../media/product-media-sync.service.js';
import type { ObjectStore } from '../media/object-store.js';
import { UserPhotoSyncService, type UserPhotoGateway, type UserPhotoSettings } from '../media/user-photo-sync.service.js';
import { SharpUserPhotoRenderer, type UserPhotoRenderer } from '../media/user-photo-renderer.js';
import { SharpThumbnailRenderer, type ThumbnailRenderer } from '../media/thumbnail-renderer.js';
import { AuditService } from '../iam/audit.service.js';
import { ExpoPushSender } from '../notifications/expo-push.sender.js';
import { ownerDigest } from '../owner-view/owner-digest.factory.js';
import { NotificationSweepService } from '../notifications/notification-sweep.service.js';
import {
  OrderDeliveryService,
  type OrderDeliveryGateway,
  type OrderDeliverySettings,
} from '../integration/order-delivery.service.js';
import { OrderErpStatusService } from '../integration/order-erp-status.service.js';
import { ExternalOrderMirrorService, type ExternalOrderSource } from '../integration/external-order-mirror.service.js';
import type { RequestBudget, SankhyaPartnerWritePort, SankhyaProfilePhotoPort, SankhyaReadPort } from '@salesforce/sankhya';
import { CustomerDeliveryService, type CustomerDeliverySettings } from '../integration/customer-delivery.service.js';
import { CustomerPayloadRetention, CustomerRefusalRetention } from '../integration/customer-payload-retention.js';
import { DrizzleCustomerDeliveryStore } from '../integration/customer-delivery.store.js';
import { CustomerUpdateDeliveryService } from '../integration/customer-update-delivery.service.js';
import { DrizzleCustomerUpdateDeliveryStore } from '../integration/customer-update-delivery.store.js';
import { ProfilePhotoDeliveryService } from '../integration/profile-photo-delivery.service.js';
import { DrizzleProfilePhotoDeliveryStore } from '../integration/profile-photo-delivery.store.js';
import type { SalesHistorySyncConfig } from '../sync/sales-history-config.js';
import { ConfigurationSyncService } from '../sync/configuration-sync.service.js';
import { SyncRefreshRunner } from '../sync/sync-refresh-runner.service.js';
import { MailDispatchService } from '../mail/mail-dispatch.service.js';
import { NoOrderPdfRenderer, type MailTransport, type OrderPdfRenderer } from '../mail/ports.js';
import type { MailSettings } from '../config/mail-env.js';
import { WorkerRuntime, type WorkerRuntimeOptions } from './runtime.js';

/** Product photo synchronization wiring; passed only when PRODUCT_MEDIA_SYNC_ENABLED=true. */
export interface ProductMediaWiring {
  readonly gateway: MediaGateway;
  readonly store: ObjectStore;
  readonly settings: ProductMediaSettings;
  readonly cron: string;
  /** Thumbnail renderer; absent = sharp (tests inject their own). */
  readonly renderer?: ThumbnailRenderer;
}

/** ERP user photo synchronization wiring (owner item 1b); passed only when USER_PHOTO_SYNC_ENABLED=true. Read port only. */
export interface UserPhotoWiring {
  readonly gateway: UserPhotoGateway;
  readonly store: ObjectStore;
  readonly settings: UserPhotoSettings;
  readonly cron: string;
  /** Renderer; absent = sharp (tests inject their own). */
  readonly renderer?: UserPhotoRenderer;
}

/** ERP order delivery wiring (SNK-7); passed only when the order-write switch is on. */
export interface OrderDeliveryWiring {
  readonly gateway: OrderDeliveryGateway;
  readonly settings: OrderDeliverySettings;
  /** M3: request cap of the delivery (live mode only). */
  readonly budget?: RequestBudget | null;
}

/** ERP customer delivery wiring (D-AR); passed only when the worker-side customer-write switch is on (Sandbox/staging). */
export interface CustomerDeliveryWiring {
  readonly gateway: SankhyaPartnerWritePort;
  readonly settings: CustomerDeliverySettings;
}

/** ERP profile photo delivery wiring (spike S1.8); passed only when the worker-side photo-write switch is on (Sandbox/staging). */
export interface ProfilePhotoDeliveryWiring {
  readonly gateway: SankhyaProfilePhotoPort;
}

/** Customer e-mail wiring. `settings: null` = e-mail OFF (the dispatcher does nothing and the queue stays pending). */
export interface MailWiring {
  readonly settings: MailSettings | null;
  readonly transport: MailTransport;
  /** Absent = no PDF engine: the e-mails go without the order PDF. */
  readonly pdf?: OrderPdfRenderer;
}

/** Configuration read from Sankhya (CFG-8); passed only when CONFIG_SYNC_FROM_SANKHYA=1. Read port only. */
export interface ConfigurationSyncWiring {
  readonly gateway: Pick<SankhyaReadPort, 'readConfigurationFacts'>;
}

/**
 * Root module of the Worker process (standalone application context, no HTTP). It registers the job
 * runtime. The gateway is created by the entry point from the worker-only environment and handed in
 * as `mirror.gateway`; only the mirror sync service (read port) receives it.
 */
@Module({})
export class WorkerModule {
  static register(
    deps: InfrastructureDeps,
    options: WorkerRuntimeOptions,
    mirror?: {
      readonly gateway: MirrorGateway;
      readonly schedules: MirrorSchedules;
      readonly startupSync?: readonly MirrorEntity[];
      /** CFG-3 sales-history configuration; absent/null = those entities are not configured. */
      readonly salesHistory?: SalesHistorySyncConfig | null;
      readonly saleOrderTops?: readonly number[];
      readonly panelSellers?: ManagementSellerConfig;
      readonly legacyHistoryTops?: readonly number[];
      readonly panelCommission?: PanelCommissionConfig | null;
    },
    media?: ProductMediaWiring,
    orderDelivery?: OrderDeliveryWiring,
    configurationSync?: ConfigurationSyncWiring,
    customerDelivery?: CustomerDeliveryWiring,
    profilePhotoDelivery?: ProfilePhotoDeliveryWiring,
    userPhotos?: UserPhotoWiring,
    mail?: MailWiring,
  ): DynamicModule {
    return {
      module: WorkerModule,
      imports: [InfrastructureModule.register(deps)],
      providers: [
        {
          provide: WorkerRuntime,
          useFactory: (logger: Logger, db: DbHandle, now: Clock) => {
            const mirrorService =
              mirror === undefined
                ? undefined
                : new ConsistencyAwareMirrorSyncService({
                    db,
                    gateway: mirror.gateway,
                    logger,
                    now,
                    readScope: () => loadCurrentReadScope(db.db),
                    ...(mirror.salesHistory === undefined ? {} : { salesHistory: mirror.salesHistory }),
                    ...(mirror.saleOrderTops === undefined ? {} : { saleOrderTops: mirror.saleOrderTops }),
                    ...(mirror.panelSellers === undefined ? {} : { panelSellers: mirror.panelSellers }),
                    ...(mirror.legacyHistoryTops === undefined ? {} : { legacyHistoryTops: mirror.legacyHistoryTops }),
                    ...(mirror.panelCommission === undefined ? {} : { panelCommission: mirror.panelCommission }),
                  });
            // Automatic consistency pass (owner 2026-11-25): OFF unless CONSISTENCY_CHECK_ENABLED is set; read-only, never affects the sync.
            if (mirrorService !== undefined && mirror !== undefined && isConsistencyCheckEnabled(process.env)) {
              const verifier = new ConsistencyVerifier({
                db,
                gateway: mirror.gateway as ConsistencyVerifierDeps['gateway'],
                ...(orderDelivery === undefined
                  ? {}
                  : {
                      orders: {
                        gateway: orderDelivery.gateway,
                        ...(orderDelivery.settings.mode === 'live' ? { originField: orderDelivery.settings.originField } : {}),
                      },
                    }),
                logger,
                now: () => now(),
                readScope: () => loadCurrentReadScope(db.db),
                exclusive: (work) => mirrorService.exclusive(work),
              });
              mirrorService.attachConsistencyCycle(
                new ConsistencyCycle({ verifier, logger, ...(orderDelivery?.budget ? { budget: orderDelivery.budget } : {}) }),
              );
            }
            const configurationService =
              configurationSync === undefined
                ? undefined
                : new ConfigurationSyncService({ db, gateway: configurationSync.gateway, audit: new AuditService(db.db, now), logger, now });
            // Owner 2026-12-07: an order change rereads the sales of the Realizado at once. Only entities this installation
            // already mirrors on a schedule (the cron stays as the safety net).
            const realizedRefresh =
              mirror === undefined || mirrorService === undefined
                ? undefined
                : new RealizedRefresh({
                    mirror: mirrorService,
                    entities: REALIZED_ENTITIES.filter((entity) => mirror.schedules[entity] !== null),
                    logger,
                    // Existing content-free SSE topic: the clients reread what follows the orders.
                    notify: () => notifyTopic(db.pool, 'orders'),
                    ...(orderDelivery?.budget ? { budget: orderDelivery.budget } : {}),
                  });
            const ordersChanged = realizedRefresh === undefined ? {} : { onOrdersChanged: () => realizedRefresh.request() };
            const orderStatusService =
              orderDelivery === undefined ? undefined : new OrderErpStatusService({ db, gateway: orderDelivery.gateway, logger, now, originField: orderDelivery.settings.originField, ...ordersChanged });
            // Orders born in Sankhya (Vidya, typed there) are mirrored read-only so Vendas lists every order of the mobility operations.
            const externalOrders =
              orderStatusService === undefined || orderDelivery === undefined || mirror === undefined
                ? undefined
                : new ExternalOrderMirrorService({ db, gateway: mirror.gateway as unknown as ExternalOrderSource, logger, now, erpEnvironment: orderDelivery.settings.target.environment, ...ordersChanged });
            return new WorkerRuntime({
              logger,
              db,
              now,
              options,
              ...(realizedRefresh === undefined ? {} : { realizedRefresh }),
              ...(mirror === undefined || mirrorService === undefined
                ? {}
                : { mirror: { service: mirrorService, schedules: mirror.schedules, ...(mirror.startupSync === undefined ? {} : { startupSync: mirror.startupSync }) } }),
              ...(media === undefined
                ? {}
                : {
                    media: {
                      cron: media.cron,
                      service: new ProductMediaSyncService({
                        db,
                        gateway: media.gateway,
                        store: media.store,
                        renderer: media.renderer ?? new SharpThumbnailRenderer(),
                        logger,
                        now,
                        settings: media.settings,
                        readScope: () => loadCurrentReadScope(db.db),
                      }),
                    },
                  }),
              ...(userPhotos === undefined
                ? {}
                : {
                    userPhotos: {
                      cron: userPhotos.cron,
                      service: new UserPhotoSyncService({
                        db,
                        gateway: userPhotos.gateway,
                        store: userPhotos.store,
                        renderer: userPhotos.renderer ?? new SharpUserPhotoRenderer(),
                        logger,
                        now,
                        settings: userPhotos.settings,
                      }),
                    },
                  }),
              ...(configurationService === undefined ? {} : { configurationSync: { service: configurationService } }),
              customerPayloadRetention: { service: new CustomerPayloadRetention({ database: db.db, now, logger }) },
              customerRefusalRetention: { service: new CustomerRefusalRetention({ database: db.db, now }) },
              ...(customerDelivery === undefined
                ? {}
                : {
                    customerDelivery: {
                      service: new CustomerDeliveryService({
                        store: new DrizzleCustomerDeliveryStore(db.db, new AuditService(db.db, now)),
                        gateway: customerDelivery.gateway,
                        settings: customerDelivery.settings,
                        logger,
                        now,
                      }),
                      updates: new CustomerUpdateDeliveryService({
                        store: new DrizzleCustomerUpdateDeliveryStore(db.db, new AuditService(db.db, now)),
                        gateway: customerDelivery.gateway,
                        logger,
                        now,
                      }),
                    },
                  }),
              notifications: { service: new NotificationSweepService({ db: db.db, sender: new ExpoPushSender(), now, logger, digest: ownerDigest(db.db, now, logger, mail?.settings == null ? null : { settings: mail.settings, transport: mail.transport }, deps.regionalHolidays) }) },
              ...(mail === undefined
                ? {}
                : { mail: { service: new MailDispatchService({ db: db.db, settings: mail.settings, transport: mail.transport, pdf: mail.pdf ?? new NoOrderPdfRenderer(), now, logger }) } }),
              ...(profilePhotoDelivery === undefined
                ? {}
                : {
                    profilePhotoDelivery: {
                      service: new ProfilePhotoDeliveryService({
                        store: new DrizzleProfilePhotoDeliveryStore(db.db, new AuditService(db.db, now)),
                        gateway: profilePhotoDelivery.gateway,
                        logger,
                        now,
                      }),
                    },
                  }),
              ...(mirrorService === undefined
                ? {}
                : {
                    syncRefresh: {
                      runner: new SyncRefreshRunner({
                        db,
                        mirror: mirrorService,
                        ...(configurationService === undefined ? {} : { configuration: configurationService }),
                        ...(orderStatusService === undefined ? {} : { orderStatus: orderStatusService }),
                        logger,
                        now,
                      }),
                    },
                  }),
              ...(orderDelivery === undefined
                ? {}
                : {
                    orderDelivery: {
                      ...(orderStatusService === undefined ? {} : { status: orderStatusService }),
                      ...(externalOrders === undefined ? {} : { external: externalOrders }),
                      service: new OrderDeliveryService({
                        db,
                        gateway: orderDelivery.gateway,
                        settings: orderDelivery.settings,
                        ...(orderDelivery.budget ? { budget: orderDelivery.budget } : {}),
                        audit: new AuditService(db.db, now),
                        logger,
                        now,
                        ...ordersChanged,
                      }),
                    },
                  }),
            });
          },
          inject: [LOGGER, DATABASE_HANDLE, CLOCK],
        },
      ],
      exports: [WorkerRuntime],
    };
  }
}
