import { routes, toColonPath, type RouteDefinition } from '@salesforce/contracts';
import { ACCOUNT_ROLES, type AccountRole } from '@salesforce/domain';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTE_POLICY } from '../../src/iam/policy.js';
import { TEST_ORIGIN, TEST_PASSWORD, createTestAccount } from '../helpers/auth.js';
import { loginCookie, startAuthApp, type AuthApp } from '../helpers/auth-app.js';
import { startPostgres, type TestPostgres, closeAllThenStop } from '../helpers/postgres.js';

/**
 * Authorization matrix (role x route). Every `session` route of the contract registry needs a row
 * here: a route added to the registry without one fails this suite, so no endpoint can ship without
 * an explicit allow/deny decision per role. `allow` means "the guard lets the role through"; the
 * handler behind it may answer anything except 401/403 (e.g. 409 when the installation is not enabled).
 *
 * Deny-by-default (security-model 5.1 is PROPOSED): a role not listed for an operation is denied.
 * Which ROWS an allowed role sees is data scope, not route access: the IDOR tests live in
 * `commercial-orders.test.ts` (orders, including the lock-time race) and `commercial-catalog.test.ts`
 * (customers, products, sellers).
 */
type Expectation = 'allow' | 'deny';
const MATRIX: Readonly<Record<string, Readonly<Record<AccountRole, Expectation>>>> = {
  logout: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  // Own profile photo: every profile that can sign in (the routes name no account; own-only is asserted in account-photo.test.ts).
  putProfilePhoto: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  deleteProfilePhoto: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getProfilePhoto: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getConfiguration: { admin: 'allow', manager: 'deny', seller: 'deny', technical: 'allow', operations: 'deny' },
  // W-39 discount limits (DISC-3): admin only; manager, seller and technical are denied.
  // Server code (owner ruling 2026-11-27): app parameters for every profile that signs in.
  getAppConfig: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getDiscountLimits: { admin: 'allow', manager: 'deny', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateDiscountLimits: { admin: 'allow', manager: 'deny', seller: 'deny', technical: 'deny', operations: 'deny' },
  getForceSettings: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateForceSettings: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getCommissionOutsideSellers: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateCommissionOutsideSellers: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  listSellerDiscountRules: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  createSellerDiscountRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateSellerDiscountRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  deleteSellerDiscountRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  // Per-seller limits: manager and admin manage; the seller reads only its own rules (offline sync).
  getMyDiscountLimits: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getMyMinimumOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getMinimumOrderSettings: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateMinimumOrderAction: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  createMinimumOrderRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateMinimumOrderRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  deleteMinimumOrderRule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  // Minimal order-entry slice: every role that can create an order needs it (unlike getConfiguration above).
  getOrderEntryConfiguration: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // D-AB B3: any operational profile may ask for fresh data; the technical role has no commercial screens.
  startSyncRefresh: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getSyncRefresh: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getSyncStatus: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getSyncEvents: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Commercial routes (Stage 3A). The three roles that exist may use them; the external
  // representative role does not exist yet (AUTH-3 PROPOSED) and gets no grant until the owner decides.
  getDashboard: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getGoals: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Owner ruling 2026-11-13: the seller list is for manager and admin only (a seller never learns other sellers' names or codes).
  listSellers: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  listCustomers: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCustomerLetters: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getCustomer: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getCustomerFinancial: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getCustomerOrderHabits: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listProductGroups: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCarriers: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCities: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listNeighborhoods: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCustomerPriceTables: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listStreets: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  lookupPostalCode: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  lookupCnpj: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listProducts: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getProduct: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getProductImage: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Owner ruling 2026-11-13: one price table's current list prices, same roles as the catalog it mirrors.
  getPriceTablePrices: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // ASSUMPTION (pending owner confirmation): a read of the same catalog as listProducts, open to every role.
  resolveProducts: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listOrders: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listOrderFilterOptions: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getOrderImportTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  previewImport: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  confirmImport: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  exportCustomers: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportOrders: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportProducts: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  replaceOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  editOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getOrderPriceReview: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  resolveOrderPriceReview: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  deleteOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  submitOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  verifyOrderDelivery: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  refreshOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  convertQuote: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Release queue (560eb99): the ROUTE is open to admin, manager and seller (technical is refused here). The seller's real access is the
  // SECTOR permission (`visibleReleaseQueueSectors`, deny by default, 403 from the service): see release-queue.test.ts.
  listReleaseQueue: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'allow' },
  getReleaseQueueCount: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'allow' },
  listApprovals: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  approveApproval: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  rejectApproval: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  repeatLastOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  duplicateAsOrder: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Recurring order templates (Phase E). ASSUMPTION (owner ruling in the plan): every role reaches them; which
  // templates it sees is the customer's seller scope (IDOR tests: order-templates.test.ts).
  listOrderTemplates: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createCustomer: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  updateCustomer: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  setCustomerRegistrationSeller: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  changeCustomerSeller: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getCustomerSellerChange: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  undoCustomerSellerChange: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
listCustomerRegistrations: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },  getCustomerRegistration: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createOrderTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getOrderTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  replaceOrderTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  deleteOrderTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  useOrderTemplate: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listTasks: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createTask: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  completeTask: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  cancelTask: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listNotifications: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  markNotificationsRead: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  registerPushDevice: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  unregisterPushDevice: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // SHARE-1: seller (own portfolio), manager and admin (team); technical and operations never. Row scope: customer-share.test.ts.
  getCustomerPriceVersion: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateCustomerPriceVersion: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  listPriceExceptions: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getPriceExceptionPrices: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createCustomerShareLink: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createOrderPreviewLink: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getLearnTracks: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  setLearnLessonWatched: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getLearnVideo: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getLearnThumbnail: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getLearnCaptions: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'allow', operations: 'allow' },
  getLearnContent: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  createLearnModule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateLearnModule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  deleteLearnModule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  moveLearnModule: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  createLearnLesson: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  updateLearnLesson: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  deleteLearnLesson: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  moveLearnLesson: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  importLearnContent: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getMailStatus: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  sendOrderEmail: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getOrderEmailRequest: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  createCustomerUsualShareLink: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getCustomerUsualItems: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  getCustomerSegments: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCustomerFilterOptions: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  listCustomerShareLinks: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  revokeShareLink: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // Management panel: manager only, admin excluded (login list and data proofs: management-panel.test.ts).
  getManagementMonth: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementSeller: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportManagementMonth: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementCustomers: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportManagementCustomers: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementRegions: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementOutlook: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementOverdue: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementRegionEvolution: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getDaysOff: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getOwnerViewAccess: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // The role passes the guard; the service then requires the person's own permission (SECTOR_GATED), which nobody has here.
  getOwnerView: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  setOwnerDigest: { admin: 'allow', manager: 'allow', seller: 'allow', technical: 'deny', operations: 'deny' },
  // A manager passes the guard; the service refuses unless the installation lists the login (SECTOR_GATED, none listed here).
  listOwnerViewAccounts: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  setOwnerViewAccess: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  setOwnerViewRecipients: { admin: 'allow', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  setDayOff: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportManagementRegions: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementCommission: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementDetail: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportManagementCommission: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementProducts: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  exportManagementProducts: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  getManagementOrderCommission: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  simulateManagementCommission: { admin: 'deny', manager: 'allow', seller: 'deny', technical: 'deny', operations: 'deny' },
  // The seller's own portfolio (row scope: management-customers.test.ts).
  getMyPortfolio: { admin: 'deny', manager: 'deny', seller: 'allow', technical: 'deny', operations: 'deny' },
};

/**
 * Route-allowed roles whose access is further decided by a per-resource permission in the service (release queue sectors: an operations account
 * is refused 403 unless the installation configuration lists its Sankhya user; a seller is refused at the guard). The "past the guard" assertion cannot tell the guard's
 * 403 from the service's, so these pairs only assert "not 401"; the real decision is proved in `release-queue.test.ts`
 * (configured operations account 200, unlisted 403, seller and technical 403 at the guard).
 */
// The guard lets the role through; the SERVICE then refuses: a sector-less operations user, and a seller without a seller link (no_seller_scope, 403: this harness seller has none).
const SECTOR_GATED = new Set(['listReleaseQueue/operations', 'getReleaseQueueCount/operations', 'listCustomerRegistrations/seller', 'getCustomerRegistration/seller', 'listOwnerViewAccounts/manager', 'setOwnerViewAccess/manager', 'setOwnerViewRecipients/manager', ...['admin', 'manager', 'seller'].flatMap((role) => [`getOwnerView/${role}`, `setOwnerDigest/${role}`])]);

const sessionRoutes =(Object.values(routes) as RouteDefinition[]).filter((route) => route.auth === 'session');

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: AuthApp;
const cookies = {} as Record<AccountRole, string>;

beforeAll(async () => {
  postgres = await startPostgres();
  // Every session route of the registry has a real handler now: no stubs. The real guard and policy
  // decide, then the real handler runs (an empty installation answers 409, never 401/403).
  ctx = await startAuthApp(postgres, opened);
  for (const role of ACCOUNT_ROLES) {
    await createTestAccount(ctx.database.handle, { username: `${role}@example.test`, role }, ctx.clock.fn);
    cookies[role] = await loginCookie(ctx, `${role}@example.test`, TEST_PASSWORD);
  }
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

/** A concrete URL for a route: path parameters replaced by a well-formed UUID. */
function urlOf(route: RouteDefinition): string {
  return `/api/v1${toColonPath(route).replace(/:\w+/g, '019a0000-0000-7000-8000-000000000000')}`;
}

function callOf(route: RouteDefinition, cookie: string | undefined) {
  return ctx.app.inject({
    method: route.method.toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: urlOf(route),
    headers: { origin: TEST_ORIGIN, 'content-type': 'application/json', ...(cookie === undefined ? {} : { cookie }) },
    payload: route.method === 'get' ? undefined : '{}',
  });
}

describe('authorization matrix', () => {
  it('has a row for every session route of the registry, and none for a route that does not exist', () => {
    expect(Object.keys(MATRIX).sort()).toEqual(sessionRoutes.map((route) => route.operationId).sort());
  });

  it('keeps the policy table and the matrix in agreement (a grant needs a matrix row)', () => {
    for (const operationId of Object.keys(ROUTE_POLICY)) expect(MATRIX, operationId).toHaveProperty(operationId);
    for (const [operationId, row] of Object.entries(MATRIX)) {
      for (const role of ACCOUNT_ROLES) {
        const granted = ROUTE_POLICY[operationId]?.roles.includes(role) ?? false;
        expect(granted, `${operationId} / ${role}`).toBe(row[role] === 'allow');
      }
    }
  });

  for (const route of sessionRoutes) {
    describe(`${route.method.toUpperCase()} ${route.path} (${route.operationId})`, () => {
      it('is 401 without a session', async () => {
        expect((await callOf(route, undefined)).statusCode).toBe(401);
      });

      for (const role of ACCOUNT_ROLES) {
        const expected = MATRIX[route.operationId]?.[role] ?? 'deny';
        it(`${expected === 'allow' ? 'lets in' : 'denies'} ${role}`, async () => {
          // Logout ends the session it is called with: it gets its own.
          const cookie = route.operationId === 'logout' ? await loginCookie(ctx, `${role}@example.test`, TEST_PASSWORD) : cookies[role];
          const response = await callOf(route, cookie);
          if (expected === 'deny') {
            expect(response.statusCode).toBe(403);
          } else if (SECTOR_GATED.has(`${route.operationId}/${role}`)) {
            // The guard lets the role through; the SERVICE then refuses (deny by default, nothing configured in this installation).
            expect(response.statusCode).not.toBe(401);
          } else {
            // Past the guard: whatever the handler answers, it is not an authentication or authorization failure.
            expect([401, 403]).not.toContain(response.statusCode);
          }
        });
      }
    });
  }
});
