import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { createDb } from '@salesforce/db';
import { loadWorkerConfig } from './config/worker-env.js';
import { createOrderPdfRenderer } from './mail/chromium-order-pdf-renderer.js';
import { DisabledMailTransport } from './mail/ports.js';
import { SmtpMailTransport } from './mail/smtp-mail-transport.js';
import { FilesystemObjectStore } from './media/object-store.js';
import { mirrorSchedulesFromSettings, startupSyncEntities } from './sync/schedules.js';
import { createLogger } from './observability/logger.js';
import { NestPinoLogger } from './observability/nest-logger.js';
import { installProcessGuards, logPoolErrors, runMain } from './process.js';
import { WorkerRuntime } from './worker/runtime.js';
import { WorkerModule } from './worker/worker.module.js';

const DRY_RUN_ORIGIN_FIELD_PLACEHOLDER = 'AD_ORIGEM_NAO_CONFIGURADA';

/**
 * Worker process entry point (STACK-2). The only process that reads Sankhya settings (STACK-3); it
 * builds the gateway from them (default: the synthetic fake) and fails fast on any problem. The
 * gateway goes only to the mirror sync service, which uses its read port. It never runs migrations or
 * installs queue tables (DATA-2) and performs no Sankhya write (SNK-4).
 */
runMain('worker', async () => {
  const { env, gateway, gatewayDescription, orderWrite, customerWrite, profilePhotoWrite, orderRequestBudget, salesHistory, saleOrderTops, panelSellers, legacyHistoryTops, panelCommission, mail } = loadWorkerConfig(process.env);
  const logger = createLogger({ level: env.LOG_LEVEL, service: 'worker' });
  const db = createDb(env.DATABASE_URL.reveal(), { max: env.DB_POOL_MAX, applicationName: 'salesforce-worker-app' });
  logPoolErrors(db, logger);

  const app = await NestFactory.createApplicationContext(
    WorkerModule.register(
      { logger, db, regionalHolidays: env.REGIONAL_HOLIDAYS },
      {
        databaseUrl: env.DATABASE_URL,
        heartbeatCron: env.HEARTBEAT_CRON,
        shutdownTimeoutMs: env.WORKER_SHUTDOWN_TIMEOUT_MS,
        health: { host: env.WORKER_HEALTH_HOST, port: env.WORKER_HEALTH_PORT },
        gatewayMode: gatewayDescription.mode,
        orderStatusCycleMs: env.ORDER_STATUS_CYCLE_MS,
      },
      {
        gateway,
        schedules: mirrorSchedulesFromSettings({ ...env, SALES_HISTORY_CONFIGURED: salesHistory !== null }),
        startupSync: startupSyncEntities(env),
        salesHistory,
        saleOrderTops,
        panelSellers,
        legacyHistoryTops,
        panelCommission,
      },
      env.PRODUCT_MEDIA_SYNC_ENABLED && env.PRODUCT_MEDIA_DIR !== undefined
        ? {
            gateway,
            store: new FilesystemObjectStore(env.PRODUCT_MEDIA_DIR),
            cron: env.PRODUCT_MEDIA_SYNC_CRON,
            settings: {
              maxBytes: env.PRODUCT_MEDIA_MAX_BYTES,
              verifyObjects: env.PRODUCT_MEDIA_VERIFY_OBJECTS,
              pageSize: 100,
              concurrency: env.PRODUCT_MEDIA_SYNC_CONCURRENCY,
              allowFakeGateway: env.PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY,
              sourceFailureLimit: env.PRODUCT_MEDIA_SOURCE_FAILURE_LIMIT,
            },
          }
        : undefined,
      // SNK-7: delivery exists only when the owner turned the switch on; `live` was already refused at boot
      // unless it targets the Sandbox with the gates marker and the origin field (loadWorkerConfig).
      orderWrite.mode === 'off' || (orderWrite.mode === 'live' && orderWrite.originField === null)
        ? undefined
        : {
            gateway,
            budget: orderRequestBudget,
            settings: {
              mode: orderWrite.mode,
              // dry_run needs no origin field (D-1): a marked placeholder keeps the stored payload shape without
              // naming an ERP column; live never reaches here without the real one.
              originField: orderWrite.originField ?? DRY_RUN_ORIGIN_FIELD_PLACEHOLDER,
              target: { environment: gatewayDescription.environmentKind === 'production' ? 'production' : 'sandbox' },
            },
          },
      // CFG-8: configuration read from Sankhya exists only when explicitly enabled (default off).
      env.CONFIG_SYNC_FROM_SANKHYA ? { gateway } : undefined,
      // D-AR: customer delivery exists only with the customer-write switch on, which loadWorkerConfig already
      // limited to staging + Sandbox + allow-listed host, and which requires the dedicated origin field.
      customerWrite.enabled && customerWrite.originField !== null
        ? { gateway, settings: { originField: customerWrite.originField, priceTableCode: customerWrite.priceTableCode } }
        : undefined,
      // Spike S1.8: the photo write exists only with its switch on, which loadWorkerConfig already limited to staging + Sandbox.
      profilePhotoWrite.enabled ? { gateway } : undefined,
      // Owner item 1b: the ERP user photos (read-only) exist only with their own switch, in the same persistent directory as the product photos.
      env.USER_PHOTO_SYNC_ENABLED && env.PRODUCT_MEDIA_DIR !== undefined
        ? {
            gateway,
            store: new FilesystemObjectStore(env.PRODUCT_MEDIA_DIR),
            cron: env.USER_PHOTO_SYNC_CRON,
            settings: {
              maxBytes: env.USER_PHOTO_MAX_BYTES,
              verifyObjects: env.PRODUCT_MEDIA_VERIFY_OBJECTS,
              pageSize: 100,
              concurrency: env.USER_PHOTO_SYNC_CONCURRENCY,
              allowFakeGateway: env.PRODUCT_MEDIA_ALLOW_FAKE_GATEWAY,
            },
          }
        : undefined,
      // Customer e-mail: without MAIL_SMTP_HOST (mail === null) the dispatcher does nothing and the queue stays pending; the
      // disabled transport below is never reached in that state.
      {
        settings: mail,
        transport: mail === null ? new DisabledMailTransport() : new SmtpMailTransport(mail.smtp),
        // Chromium of the `runtime-worker` image prints the order PDF; without it the e-mails go without the attachment.
        pdf: createOrderPdfRenderer({ mailEnabled: mail !== null, env: process.env, logger }),
      },
    ),
    { logger: new NestPinoLogger(logger), abortOnError: false },
  );
  const runtime = app.get(WorkerRuntime);

  installProcessGuards(logger, async () => {
    await runtime.stop();
    await app.close();
    await db.close();
  });
  await runtime.start();
  logger.info({ customerEmail: mail === null ? 'off' : 'on', redirected: mail?.redirectAllTo != null }, 'customer e-mail');
  logger.info(
    { gatewayMode: gatewayDescription.mode, environmentKind: gatewayDescription.environmentKind, nodeEnv: env.NODE_ENV },
    'worker ready',
  );
});
