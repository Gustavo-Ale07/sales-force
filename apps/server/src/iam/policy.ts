import { COMMERCIAL_ROLES, INTEGRATION_ROLES } from '@salesforce/contracts';
import { ACCOUNT_ROLES, type AccountRole, type ScopeActor } from '@salesforce/domain';
import type { CurrentUser } from './current-user.js';

/**
 * Central authorization policy (AUTH-4 is PROPOSED; this is the minimal, replaceable shape the
 * contracts and schema already express). Pure: no framework, no I/O.
 *
 * Two questions are answered here and nowhere else:
 *   - channel: may this role use this client at all? (AUTH-3; the external representative is
 *     mobile-only. That role does not exist in the contracts or schema yet, so today every role
 *     may use the web; an unknown role has no channel and is denied everywhere - fail closed.)
 *   - route: which roles may call an operation of the route registry? An operation without an
 *     entry is denied for everyone (default deny): granting access is always an explicit line.
 *
 * Data scope (which rows) is not decided here: it delegates to `resolveCustomerScope` in
 * `@salesforce/domain` (see `PolicyService.customerScope`).
 */

export type Channel = 'web' | 'mobile';
export const CHANNELS: readonly Channel[] = ['web', 'mobile'];

export const ROLE_CHANNELS: Readonly<Record<AccountRole, readonly Channel[]>> = {
  admin: ['web', 'mobile'],
  manager: ['web', 'mobile'],
  seller: ['web', 'mobile'],
  // ROLE-1: platform operation only; no mobile use is granted (deny by default).
  technical: ['web'],
  // Owner ruling 2026-11-23 (option A): internal staff of Pedidos/Financeiro; web only (never mobile), release queue only.
  operations: ['web'],
};

export interface RoutePolicy {
  readonly roles: readonly AccountRole[];
}

/** The commercial profiles (ROLE-1: never `technical`). */
const EVERY_ROLE: readonly AccountRole[] = COMMERCIAL_ROLES;
/** D-AC: every commercial profile may refresh; the technical profile too (it sees the detail) and `operations` (the queue's "Atualizar agora"; basic view). The response is cut by role in the service. */
const SYNC_REFRESH_ROLES: readonly AccountRole[] = [...COMMERCIAL_ROLES, 'technical', 'operations'];

/**
 * Explicit grants by `operationId`. Endpoints of later stages are added here together with their
 * matrix test row (`test/integration/authorization-matrix.test.ts` fails when a session route of the
 * registry has no row).
 */
export const ROUTE_POLICY: Readonly<Record<string, RoutePolicy>> = {
  // Any authenticated account may end its own session.
  logout: { roles: ACCOUNT_ROLES },
  // App parameters of the Force configuration (days without sync, default price table): every profile that can sign in.
  getAppConfig: { roles: ACCOUNT_ROLES },
  // Own profile photo only (the routes name no account): every profile that can sign in, `technical` and `operations` included.
  putProfilePhoto: { roles: ACCOUNT_ROLES },
  deleteProfilePhoto: { roles: ACCOUNT_ROLES },
  getProfilePhoto: { roles: ACCOUNT_ROLES },
  // "Usuários, integrações, configurações: Admin" (project-spec 8.2) plus the `technical` profile (ROLE-1: integration
  // and sync status, technical configuration; this is the only route that exposes them). The detail of `/ready`
  // follows this same grant (health.controller.ts), so it is visible to admin and technical only; manager, seller
  // and anonymous callers get the coarse verdict. The least-privilege set (INTEGRATION_ROLES) is the rule.
  getConfiguration: { roles: INTEGRATION_ROLES },
  // W-39 (DISC-3): the discount limits are administration data: admin only (the director level is approved by the admin, Q6).
  // Per-seller limits live in the ERP (read-only mirror): the seller reads only its own rules, for the offline editor.
  getMyDiscountLimits: { roles: ['seller', 'manager', 'admin'] },
  getDiscountLimits: { roles: ['admin'] },
  updateDiscountLimits: { roles: ['admin'] },
  // Owner ruling 2026-11-27: the Force own configuration (settings, per-seller discount rules) is edited on the site by the management profiles.
  getForceSettings: { roles: ['admin', 'manager'] },
  updateForceSettings: { roles: ['admin', 'manager'] },
  getCommissionOutsideSellers: { roles: ['admin', 'manager'] },
  updateCommissionOutsideSellers: { roles: ['admin', 'manager'] },
  listSellerDiscountRules: { roles: ['admin', 'manager'] },
  createSellerDiscountRule: { roles: ['admin', 'manager'] },
  updateSellerDiscountRule: { roles: ['admin', 'manager'] },
  deleteSellerDiscountRule: { roles: ['admin', 'manager'] },
  getMyMinimumOrder: { roles: ['seller', 'manager', 'admin'] },
  getMinimumOrderSettings: { roles: ['admin', 'manager'] },
  updateMinimumOrderAction: { roles: ['admin', 'manager'] },
  createMinimumOrderRule: { roles: ['admin', 'manager'] },
  updateMinimumOrderRule: { roles: ['admin', 'manager'] },
  deleteMinimumOrderRule: { roles: ['admin', 'manager'] },
  // D-AR: creating a customer in the Force: seller, manager and admin (never `technical`). Which seller owns the
  // customer is decided per request (prepareCustomerRegistration), not by this table.
  createCustomer: { roles: EVERY_ROLE },
  // RF-IMP: every commercial profile imports (the external representative included, when that role exists).
  getOrderImportTemplate: { roles: EVERY_ROLE },
  previewImport: { roles: EVERY_ROLE },
  confirmImport: { roles: EVERY_ROLE },
  // RF-DSH-6: export is for the internal profiles only (explicit list, never EVERY_ROLE: a representative role must not inherit it).
  exportCustomers: { roles: ['admin', 'manager'] },
  exportOrders: { roles: ['admin', 'manager'] },
  exportProducts: { roles: ['admin', 'manager'] },
  // D-AP/D-AQ: the register's own list and detail, and the edit of an existing customer. Row scope (own/portfolio) is decided by the services.
  listCustomerRegistrations: { roles: EVERY_ROLE },
  getCustomerRegistration: { roles: EVERY_ROLE },
  updateCustomer: { roles: EVERY_ROLE },
  // CUST-RT: only a manager/admin completes the seller of a pending customer that lacks one.
  setCustomerRegistrationSeller: { roles: ['manager', 'admin'] },
  // Item 7: a manager/admin moves customers to another seller (written to the ERP by the worker); a seller and a representative answer 403.
  changeCustomerSeller: { roles: ['manager', 'admin'] },
  getCustomerSellerChange: { roles: ['manager', 'admin'] },
  undoCustomerSellerChange: { roles: ['manager', 'admin'] },
  // Minimal order-entry slice (never syncStates/gateway/integration/customers/pricing/financial):
  // open to every role that can create an order (seller/manager/admin), unlike getConfiguration above.
  getOrderEntryConfiguration: { roles: EVERY_ROLE },
  // D-AB B3: any signed-in profile can ask for fresh data; the API only records the request (the worker reads Sankhya).
  startSyncRefresh: { roles: SYNC_REFRESH_ROLES },
  getSyncRefresh: { roles: SYNC_REFRESH_ROLES },
  getSyncStatus: { roles: EVERY_ROLE },
  // RT-1: content-free change pings; the same commercial profiles as the other sync reads.
  getSyncEvents: { roles: EVERY_ROLE },
  // Commercial routes (Stage 3A). Each is open to the three roles the schema has; WHICH rows a
  // caller sees is the data scope (`resolveCustomerScope`), never this table. An external
  // representative role does not exist yet (AUTH-3 PROPOSED): when it does it gets no line here
  // until the owner grants it. ASSUMPTION: a seller may create/replace/delete their own drafts, and a
  // manager or admin (whose customer scope is every customer) may create/replace/delete ANY seller's
  // drafts. The second half is not written down anywhere: it follows from the scope rule and stays
  // pending owner ruling R35/R36 (who may act on behalf of whom).
  getDashboard: { roles: EVERY_ROLE },
  // RF-GOL-1/2: every profile reads goals; WHICH sellers it sees is the customer scope (own for a seller, the team for manager/admin).
  getGoals: { roles: EVERY_ROLE },
  // Owner ruling 2026-11-13: the seller directory is for manager and admin only; a seller never sees other sellers.
  listSellers: { roles: ['manager', 'admin'] },
  listCustomers: { roles: EVERY_ROLE },
  listCustomerLetters: { roles: EVERY_ROLE },
  getCustomerSegments: { roles: EVERY_ROLE },
  listCustomerFilterOptions: { roles: EVERY_ROLE },
  getCustomer: { roles: EVERY_ROLE },
  // Read-only financial area (D-I): same roles and the same customer scope as getCustomer; the installation
  // configuration decides whether it exists at all (404 when not shown).
  getCustomerFinancial: { roles: EVERY_ROLE },
  getCustomerOrderHabits: { roles: EVERY_ROLE },
  listProductGroups: { roles: EVERY_ROLE },
  listProducts: { roles: EVERY_ROLE },
  // Carriers (D-C): a read of the mirrored carrier list, open to every role that can create an order.
  listCarriers: { roles: EVERY_ROLE },
  listCities: { roles: EVERY_ROLE },
  listNeighborhoods: { roles: EVERY_ROLE },
  listCustomerPriceTables: { roles: EVERY_ROLE },
  listStreets: { roles: EVERY_ROLE },
  lookupPostalCode: { roles: EVERY_ROLE },
  lookupCnpj: { roles: EVERY_ROLE },
  getProduct: { roles: EVERY_ROLE },
  // Same catalog read as getProduct (product visibility and seller scope are enforced by the handler).
  getProductImage: { roles: EVERY_ROLE },
  // Owner ruling 2026-11-13: list prices of ONE price table the installation uses on the mobile (the handler refuses any other
  // table as 404). List price only, mobility-visible products only (P-20: no cost, no margin).
  getPriceTablePrices: { roles: EVERY_ROLE },
  // ASSUMPTION (pending owner confirmation): resolving pasted/imported product identifiers is a read of the
  // same catalog as listProducts, so it is open to every role; the customer scope still applies to prices.
  resolveProducts: { roles: EVERY_ROLE },
  listOrders: { roles: EVERY_ROLE },
  listOrderFilterOptions: { roles: EVERY_ROLE },
  createOrder: { roles: EVERY_ROLE },
  getOrder: { roles: EVERY_ROLE },
  // 'Enviar para o cliente': scope of the order, enforced by the service.
  createOrderPreviewLink: { roles: EVERY_ROLE },
  // "Aprender" (owner 2026-12-16): every profile that signs in watches (the service keeps the manager track to managers); the
  // management profiles edit, as the rest of Parâmetros.
  getLearnTracks: { roles: ACCOUNT_ROLES },
  setLearnLessonWatched: { roles: ACCOUNT_ROLES },
  getLearnVideo: { roles: ACCOUNT_ROLES },
  getLearnThumbnail: { roles: ACCOUNT_ROLES },
  getLearnCaptions: { roles: ACCOUNT_ROLES },
  getLearnContent: { roles: ['admin', 'manager'] },
  createLearnModule: { roles: ['admin', 'manager'] },
  updateLearnModule: { roles: ['admin', 'manager'] },
  deleteLearnModule: { roles: ['admin', 'manager'] },
  moveLearnModule: { roles: ['admin', 'manager'] },
  createLearnLesson: { roles: ['admin', 'manager'] },
  updateLearnLesson: { roles: ['admin', 'manager'] },
  deleteLearnLesson: { roles: ['admin', 'manager'] },
  moveLearnLesson: { roles: ['admin', 'manager'] },
  importLearnContent: { roles: ['admin', 'manager'] },
  getMailStatus: { roles: EVERY_ROLE },
  // E-mail of an order: scope of the order, enforced by the service and again by the worker at send time.
  sendOrderEmail: { roles: EVERY_ROLE },
  getOrderEmailRequest: { roles: EVERY_ROLE },
  replaceOrder: { roles: EVERY_ROLE },
  /** Owner ruling 2026-11-27 "Editar pedido": scope (own orders for a representative) is enforced by the service, as for replaceOrder. */
  editOrder: { roles: EVERY_ROLE },
  getOrderPriceReview: { roles: EVERY_ROLE },
  resolveOrderPriceReview: { roles: EVERY_ROLE },
  deleteOrder: { roles: EVERY_ROLE },
  submitOrder: { roles: EVERY_ROLE },
  verifyOrderDelivery: { roles: EVERY_ROLE },
  // RT-1: asks the worker to re-read one order now; the order must be visible to the caller.
  refreshOrder: { roles: EVERY_ROLE },
  convertQuote: { roles: EVERY_ROLE },
  // W-20 discount approvals (DISC-4/6): only manager and admin; WHICH level each may decide is enforced in the
  // approvals service (manager: manager level, admin: director level). Technical and seller are denied here.
  listApprovals: { roles: ['manager', 'admin'] },
  approveApproval: { roles: ['manager', 'admin'] },
  rejectApproval: { roles: ['manager', 'admin'] },
  // Release queue (owner decision 2026-11-23, docs/implementation/release-queue.md): read only, Sankhya releases. The route grant lists
  // the roles that CAN hold the permission `release_queue.read:<sector>`; WHICH sector each sees is `visibleReleaseQueueSectors`
  // (admin and manager: all; `operations`: only the sectors the installation configuration lists its user under). A seller NEVER
  // sees it (owner ruling 2026-11-23, option A), even when listed; `technical` neither. Denied by default.
  listReleaseQueue: { roles: ['admin', 'manager', 'operations'] },
  getReleaseQueueCount: { roles: ['admin', 'manager', 'operations'] },
  // "Repetir último pedido" (Phase C): a draft-creation route from the customer's own order history in
  // Sales Force, so it follows the same grant as createOrder.
  repeatLastOrder: { roles: EVERY_ROLE },
  duplicateAsOrder: { roles: EVERY_ROLE },
  // Recurring order templates (Phase E). Reads follow the customer read grant and writes follow the
  // order-draft grant: every role that exists, never more than the order routes give. WHICH customers a
  // caller reaches is the seller scope of the customer (404 outside it), never this table. ASSUMPTION
  // (owner ruling, PLAN): any actor in the customer scope may read, use, edit and delete a template.
  listOrderTemplates: { roles: EVERY_ROLE },
  createOrderTemplate: { roles: EVERY_ROLE },
  getOrderTemplate: { roles: EVERY_ROLE },
  replaceOrderTemplate: { roles: EVERY_ROLE },
  deleteOrderTemplate: { roles: EVERY_ROLE },
  useOrderTemplate: { roles: EVERY_ROLE },
  // Tasks (RF-ACT) and notifications (RF-NOT): seller sees own, manager/admin see all (service rule); technical/operations never.
  listTasks: { roles: ['seller', 'manager', 'admin'] },
  createTask: { roles: ['seller', 'manager', 'admin'] },
  completeTask: { roles: ['seller', 'manager', 'admin'] },
  cancelTask: { roles: ['seller', 'manager', 'admin'] },
  listNotifications: { roles: ['seller', 'manager', 'admin'] },
  markNotificationsRead: { roles: ['seller', 'manager', 'admin'] },
  registerPushDevice: { roles: ['seller', 'manager', 'admin'] },
  unregisterPushDevice: { roles: ['seller', 'manager', 'admin'] },
  // SHARE-1 "Enviar para o cliente": seller (own portfolio), manager and admin (team); the row scope (404 outside it) is the customer scope, never this table.
  // PRICEVER-1: only manager and admin see/edit the customer price version; the seller app reads the exception prices of its scope.
  getCustomerPriceVersion: { roles: ['admin', 'manager'] },
  updateCustomerPriceVersion: { roles: ['admin', 'manager'] },
  listPriceExceptions: { roles: EVERY_ROLE },
  getPriceExceptionPrices: { roles: EVERY_ROLE },
  createCustomerShareLink: { roles: EVERY_ROLE },
  createCustomerUsualShareLink: { roles: EVERY_ROLE },
  getCustomerUsualItems: { roles: EVERY_ROLE },
  listCustomerShareLinks: { roles: EVERY_ROLE },
  revokeShareLink: { roles: EVERY_ROLE },
  // Management panel ("Gestão"): manager ONLY (admin excluded). The service also applies `canUseManagementPanel`
  // (optional login list of the installation).
  getManagementMonth: { roles: ['manager'] },
  getManagementSeller: { roles: ['manager'] },
  exportManagementMonth: { roles: ['manager'] },
  getManagementCustomers: { roles: ['manager'] },
  exportManagementCustomers: { roles: ['manager'] },
  getManagementRegions: { roles: ['manager'] },
  getManagementOutlook: { roles: ['manager'] },
  getManagementOverdue: { roles: ['manager'] },
  getManagementRegionEvolution: { roles: ['manager'] },
  getDaysOff: { roles: ['manager'] },
  // "Visão do dono": the role only opens the door; the service requires the person's own permission, granted by an administrator.
  getOwnerViewAccess: { roles: ['admin', 'manager', 'seller'] },
  getOwnerView: { roles: ['admin', 'manager', 'seller'] },
  setOwnerDigest: { roles: ['admin', 'manager', 'seller'] },
  // The role only opens the door here too: a manager also needs their login listed (`canGrantOwnerView`, checked by the service).
  listOwnerViewAccounts: { roles: ['admin', 'manager'] },
  setOwnerViewAccess: { roles: ['admin', 'manager'] },
  setOwnerViewRecipients: { roles: ['admin', 'manager'] },
  setDayOff: { roles: ['manager'] },
  exportManagementRegions: { roles: ['manager'] },
  getManagementCommission: { roles: ['manager'] },
  getManagementDetail: { roles: ['manager'] },
  getManagementProducts: { roles: ['manager'] },
  exportManagementProducts: { roles: ['manager'] },
  getManagementOrderCommission: { roles: ['manager'] },
  simulateManagementCommission: { roles: ['manager'] },
  exportManagementCommission: { roles: ['manager'] },
  // The seller's own portfolio: only the customers of the caller's seller codes; not part of the panel.
  getMyPortfolio: { roles: ['seller'] },
};

export type PolicyDenial = 'channel_not_permitted' | 'no_policy' | 'role_not_permitted';
export type PolicyDecision = { readonly allowed: true } | { readonly allowed: false; readonly reason: PolicyDenial };

export function isChannelAllowed(role: string, channel: Channel): boolean {
  // Own keys only: `constructor`, `__proto__` and friends are not roles.
  if (!Object.hasOwn(ROLE_CHANNELS, role)) return false;
  return (ROLE_CHANNELS as Readonly<Record<string, readonly Channel[]>>)[role]?.includes(channel) ?? false;
}

export function authorizeRoute(
  actor: { readonly role: string; readonly channel: Channel; /** A login with full access (owner 2026-12-18). */ readonly fullAccess?: boolean },
  operationId: string,
  policy: Readonly<Record<string, RoutePolicy>> = ROUTE_POLICY,
): PolicyDecision {
  if (!isChannelAllowed(actor.role, actor.channel)) return { allowed: false, reason: 'channel_not_permitted' };
  const entry = Object.hasOwn(policy, operationId) ? policy[operationId] : undefined;
  if (entry === undefined) return { allowed: false, reason: 'no_policy' };
  // Full access passes every role gate of a route that has a policy entry; an operation without one stays denied (deny by default).
  if (actor.fullAccess === true) return { allowed: true };
  return (entry.roles as readonly string[]).includes(actor.role)
    ? { allowed: true }
    : { allowed: false, reason: 'role_not_permitted' };
}

/** The identity module's view of an account, in the shape the domain scope rules expect. */
export function toScopeActor(user: Pick<CurrentUser, 'role' | 'username' | 'sellerCodes'>): ScopeActor {
  // The domain scope rules still call the login identifier `accountEmail`.
  return { role: user.role, accountEmail: user.username, linkedSellerCodes: user.sellerCodes };
}
