import { defineConfig } from 'drizzle-kit';

// Used ONLY by `drizzle-kit generate` (SQL generation from the schema).
// `drizzle-kit push` is never used (DATA-2, denied by project settings).
export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/platform.ts',
    './src/schema/iam.ts',
    './src/schema/mirror.ts',
    './src/schema/orders.ts',
    './src/schema/integration.ts',
    './src/schema/customer-registration.ts',
    './src/schema/templates.ts',
    './src/schema/media.ts',
    './src/schema/cnpj-cache.ts',
    './src/schema/tasks.ts',
    './src/schema/notifications.ts',
    './src/schema/force-config.ts',
    './src/schema/price-version.ts',
    './src/schema/outbound-email.ts',
    './src/schema/order-preview.ts',
    './src/schema/learn.ts',
    './src/schema/owner-view.ts',
  ],
  out: './migrations',
});
