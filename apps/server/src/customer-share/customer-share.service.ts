import { Inject, Injectable } from '@nestjs/common';
import {
  SHARE_LINK_MAX_ACTIVE_PER_CUSTOMER,
  SHARE_LINK_TTL_DAYS,
  SHARE_ORDER_MAX_ITEMS,
  SHARE_ORDER_MAX_QUANTITY,
  stripNotesControlChars,
  type CreateShareLinkResponse,
  type UsualItemsAvailability,
  type ShareLinkPage,
  type ShareLinksResponse,
  type ShareLinkView,
  type ShareProduct,
  type SubmitShareOrderRequest,
  type SubmitShareOrderResponse,
} from '@salesforce/contracts';
import { notification, type DbHandle } from '@salesforce/db';
import type { CustomerShareLinkRow } from '@salesforce/db';
import {
  customerOrderBlock,
  ipiRefOf,
  isProductSellable,
  isProductVisible,
  isNonSaleTopCode,
  shareOrderNotification,
  usualItemsOf,
  USUAL_ITEMS_MIN_APPEARANCES,
  USUAL_ITEMS_ORDER_WINDOW,
  type InstallationConfiguration,
} from '@salesforce/domain';
import { enqueueOrderEmail } from '../mail/outbound-email.queue.js';
import { ConfigurationVersionService } from '../configuration/configuration-version.service.js';
import { toDomainProduct, productFilterOf } from '../catalog/catalog.service.js';
import { PricingService, type PriceBook } from '../catalog/pricing.service.js';
import { ProductImageService, type ServedImage } from '../catalog/product-image.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { AppError } from '../http/app-error.js';
import { ServerCodeRejection } from '../http/server-code-rejection.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { throttleAddress } from '../iam/client-address.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { ThrottleRepository } from '../iam/throttle.repository.js';
import { isBlockedRaw, MirrorRepository, type CustomerRow } from '../mirror/mirror.repository.js';
import { errorLogFields, type Logger } from '../observability/logger.js';
import { OrdersService } from '../orders/orders.service.js';
import { uuidv7 } from '../platform/ids.js';
import { notifyTopic } from '../platform/pg-listener.js';
import { CLOCK, DATABASE_HANDLE, LOGGER, type Clock } from '../platform/tokens.js';
import { CustomerShareRepository } from './customer-share.repository.js';
import { hashShareToken, isShareLinkUsable, newShareToken, sameHash, toShareIssue, toShareLinkView } from './share-link.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const THROTTLE_WINDOW_MS = 60_000;
const THROTTLE_PURGE_INTERVAL_MS = 10 * 60_000;
/**
 * Requests per minute, one fixed window per bucket. Separate buckets so heavy image traffic never blocks the send, nor the
 * reverse: reading the page (60 per address), sending the order (20 per address, a rare action) and images (3000 per
 * address: one request per product of the grid, several customers may share one NAT address).
 */
export const SHARE_THROTTLE = {
  page: { perAddress: 60, perToken: 60 },
  send: { perAddress: 20, perToken: 20 },
  image: { perAddress: 3000, perToken: 3000 },
} as const;
/**
 * "Itens de sempre" seller routes, requests per minute per signed-in account (fixed one-minute window): the POST computes the whole cart
 * (history + prices), the GET only counts orders. Generous but finite; past it the answer is 429 `rate_limited` with `Retry-After`.
 */
export const USUAL_ITEMS_THROTTLE = { createPerAccount: 30, availabilityPerAccount: 120 } as const;
const PRODUCT_PAGE_SIZE = 500;
const MAX_PRODUCT_PAGES = 20;

type ThrottleBucket = keyof typeof SHARE_THROTTLE;

/**
 * "Enviar para o cliente" (SHARE-1). The seller-side methods run as the signed-in actor under the customer scope. The public
 * methods are authorised by the token alone: the link row is looked up by its SHA-256, and everything that is not a usable
 * link (unknown, expired, revoked, used, customer no longer eligible) is the same 404. Prices, sellability and closed packs
 * are always the server's (same draft builder as any order); the customer's body carries product and quantity only.
 */
@Injectable()
export class CustomerShareService {
  constructor(
    @Inject(CustomerShareRepository) private readonly links: CustomerShareRepository,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(ConfigurationVersionService) private readonly versions: ConfigurationVersionService,
    @Inject(MirrorRepository) private readonly mirror: MirrorRepository,
    @Inject(PricingService) private readonly pricing: PricingService,
    @Inject(ProductImageService) private readonly images: ProductImageService,
    @Inject(OrdersService) private readonly orders: OrdersService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ThrottleRepository) private readonly throttle: ThrottleRepository,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(DATABASE_HANDLE) private readonly handle: DbHandle,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  #lastThrottlePurgeAt = 0;

  /* ---------- seller side (session) ---------- */

  async create(user: CurrentUser, customerCode: number): Promise<CreateShareLinkResponse> {
    return this.createLink(user, customerCode, false);
  }

  /** "Mandar itens de sempre": the same link, opening with the cart of the customer's usual items (computed on every read). */
  async createUsual(user: CurrentUser, customerCode: number): Promise<CreateShareLinkResponse> {
    await this.throttleAccount('create', user.accountId, USUAL_ITEMS_THROTTLE.createPerAccount);
    return this.createLink(user, customerCode, true);
  }

  /** Whether the customer has the history (at least 2 valid orders); carries no product or quantity. */
  async usualAvailability(user: CurrentUser, customerCode: number): Promise<UsualItemsAvailability> {
    await this.throttleAccount('availability', user.accountId, USUAL_ITEMS_THROTTLE.availabilityPerAccount);
    const { scope, configuration } = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(scope, customerCode);
    const orders = await this.usualHistory(customer.code, configuration);
    return { available: orders.length >= USUAL_ITEMS_MIN_APPEARANCES };
  }

  /** One bucket per account and route (`share:usual:<route>:acct:<id>`); over the limit is 429 `rate_limited` with the seconds left in the window. */
  private async throttleAccount(route: 'create' | 'availability', accountId: string, limit: number): Promise<void> {
    const now = this.clock();
    const { count, windowStartedAt } = await this.throttle.bumpWindow(`share:usual:${route}:acct:${accountId}`, now, THROTTLE_WINDOW_MS);
    if (count <= limit) return;
    const left = Math.ceil((windowStartedAt.getTime() + THROTTLE_WINDOW_MS - now.getTime()) / 1000);
    throw new AppError('rate_limited', { retryAfterSeconds: Math.min(60, Math.max(1, left)) });
  }

  private usualHistory(customerCode: number, configuration: InstallationConfiguration) {
    return this.links.recentOrdersWithItems(customerCode, (topCode) => isNonSaleTopCode(topCode, configuration.sales), USUAL_ITEMS_ORDER_WINDOW);
  }

  /** The cart: usual items of the last orders, only of products on the customer's page (sellable, priced), within the send limits. */
  private async usualCart(customerCode: number, configuration: InstallationConfiguration, items: readonly ShareProduct[]): Promise<ShareLinkPage['cart']> {
    const orders = await this.usualHistory(customerCode, configuration);
    const steps = new Map(items.map((item) => [item.code, item.quantityStep] as const));
    const usual = usualItemsOf({ orders, stepOf: (code) => steps.get(code) ?? null });
    return usual
      .filter((item) => steps.has(item.productCode) && Number(item.quantity) <= SHARE_ORDER_MAX_QUANTITY)
      .slice(0, SHARE_ORDER_MAX_ITEMS)
      .map((item) => ({ productCode: item.productCode, quantity: item.quantity }));
  }

  private async createLink(user: CurrentUser, customerCode: number, usual: boolean): Promise<CreateShareLinkResponse> {
    const { scope, configuration } = await this.policy.accessContext(user);
    // 404 outside the scope (a seller reaches only the own portfolio).
    const customer = await this.customers.requireForOrder(scope, customerCode);
    this.assertEligible(customer, configuration);

    if (usual) {
      const orders = await this.usualHistory(customer.code, configuration);
      if (orders.length < USUAL_ITEMS_MIN_APPEARANCES) {
        throw new AppError('conflict', {
          message: 'Este cliente ainda não tem itens de sempre. Use "Link para o cliente montar" e deixe o cliente escolher os produtos.',
          details: { reason: 'no_usual_items' },
        });
      }
      const book = await this.pricing.open(this.pricing.forCustomer(customer, configuration), this.clock());
      const cart = await this.usualCart(customer.code, configuration, await this.productsFor(book, configuration));
      if (cart.length === 0) {
        throw new AppError('conflict', {
          message:
            'Nenhum produto se repetiu nos últimos pedidos deste cliente. Use "Link para o cliente montar" e deixe o cliente escolher os produtos.',
          details: { reason: 'no_usual_items' },
        });
      }
    }

    const now = this.clock();
    const token = newShareToken();
    const row = {
      id: uuidv7(now.getTime()),
      tokenHash: hashShareToken(token),
      customerCode: customer.code,
      createdByAccountId: user.accountId,
      createdAt: now,
      expiresAt: new Date(now.getTime() + SHARE_LINK_TTL_DAYS * DAY_MS),
      prefillUsual: usual,
    };
    const created = await this.links.insertWithinLimit(row, now, SHARE_LINK_MAX_ACTIVE_PER_CUSTOMER, (tx) =>
      this.audit.record(
        {
          action: AUDIT_ACTIONS.shareLinkCreated,
          actorAccountId: user.accountId,
          detail: { linkId: row.id, customerCode: customer.code, expiresAt: row.expiresAt.toISOString(), ...(usual ? { usualItems: true } : {}) },
        },
        tx,
      ),
    );
    if (!created) throw new AppError('conflict', { message: 'Este cliente já tem 10 links ativos. Revogue um deles para gerar outro.' });
    const view = toShareLinkView({ ...row, openedAt: null, usedAt: null, revokedAt: null, orderId: null }, now);
    return { link: view, token, path: `/p/${token}` };
  }

  async list(user: CurrentUser, customerCode: number): Promise<ShareLinksResponse> {
    const { scope } = await this.policy.accessContext(user);
    const customer = await this.customers.requireForOrder(scope, customerCode);
    const now = this.clock();
    const rows = await this.links.listByCustomer(customer.code);
    return { items: rows.map((row) => toShareLinkView(row, now)) };
  }

  async revoke(user: CurrentUser, id: string): Promise<ShareLinkView> {
    const { scope } = await this.policy.accessContext(user);
    const link = await this.links.findById(id);
    if (link === null) throw new AppError('not_found');
    // A link of a customer outside the actor's scope does not exist for them.
    await this.customers.requireForOrder(scope, link.customerCode);
    const now = this.clock();
    await this.links.transaction(async (tx) => {
      if (await this.links.revoke(id, now, tx)) {
        await this.audit.record({ action: AUDIT_ACTIONS.shareLinkRevoked, actorAccountId: user.accountId, detail: { linkId: id } }, tx);
      }
    });
    const current = await this.links.findById(id);
    if (current === null) throw new AppError('not_found');
    return toShareLinkView(current, this.clock());
  }

  /* ---------- public (token) ---------- */

  async page(token: string, ip: string): Promise<ShareLinkPage> {
    const { link, customer, configuration } = await this.openUsable(token, ip, 'page');
    const now = this.clock();
    const book = await this.pricing.open(this.pricing.forCustomer(customer, configuration), now);
    const items = await this.productsFor(book, configuration);
    const groups = await this.mirror.listProductGroups(configuration.products.showInactive);
    // Recomputed on every read from the customer's current history and current prices; the link stores only the flag.
    const cart = link.prefillUsual ? await this.usualCart(customer.code, configuration, items) : [];
    // The first read is recorded once, with the page already built (a failure above leaves the link unopened).
    await this.links.transaction(async (tx) => {
      if (await this.links.markOpened(link.id, now, tx)) {
        await this.audit.record({ action: AUDIT_ACTIONS.shareLinkOpened, actorAccountId: null, detail: { linkId: link.id } }, tx);
      }
    });
    return {
      customerName: customer.name,
      sellerName: customer.sellerName ?? '',
      groups: groups.items,
      items,
      cart,
      expiresAt: link.expiresAt.toISOString(),
    };
  }

  async image(token: string, productCode: number, ip: string, ifNoneMatch: string | undefined): Promise<ServedImage> {
    const { customer, configuration } = await this.openUsable(token, ip, 'image');
    const book = await this.pricing.open(this.pricing.forCustomer(customer, configuration), this.clock());
    const row = await this.mirror.findProduct(productCode, book.versionId);
    if (row === null) throw new AppError('not_found');
    const product = toDomainProduct(row);
    const price = this.pricing.priceOf(book, row.code, row.unitPrice);
    // Only an image of a product this very customer can buy: same visibility and sellability as the page.
    if (!isProductVisible(product, configuration, price.state) || !isProductSellable(product, configuration)) {
      throw new AppError('not_found');
    }
    const served = await this.images.serve(productCode, 'thumb', ifNoneMatch);
    if (served === null) throw new AppError('not_found');
    return served;
  }

  async submit(token: string, body: SubmitShareOrderRequest, ip: string): Promise<SubmitShareOrderResponse> {
    await this.admitAddress(ip, 'send');
    const tokenHash = hashShareToken(token);
    const link = await this.links.findByHash(tokenHash);
    if (link === null || !sameHash(link.tokenHash, tokenHash)) throw new AppError('not_found');
    await this.admitToken(tokenHash, 'send');
    // A repeat of a send that already worked: the same confirmation, nothing created.
    if (link.usedAt !== null) return { received: true };
    const now = this.clock();
    if (!isShareLinkUsable(link, now)) throw new AppError('not_found');

    const { customer, configuration, configVersionId } = await this.usableContext(link);
    this.assertSendable(body);

    // Defensive (the contract already strips them): control characters never reach the order.
    const cleaned = body.notes === undefined ? '' : stripNotesControlChars(body.notes).trim();
    const notes = cleaned === '' ? null : cleaned;
    let created: Awaited<ReturnType<OrdersService['createFromCustomerLink']>>;
    try {
      created = await this.orders.createFromCustomerLink({
        configuration,
        configVersionId,
        customer,
        linkId: link.id,
        ownerAccountId: link.createdByAccountId,
        items: body.items.map((item) => ({ productCode: item.productCode, quantity: item.quantity })),
        notes,
        ownerRole: await this.links.roleOf(link.createdByAccountId),
        belowMinimumAccepted: body.belowMinimumAccepted,
        claim: (tx) => this.links.claimUse(link.id, now, tx),
        afterInsert: async (tx, order) => {
          await this.links.setOrder(link.id, order.id, tx);
          await this.audit.record(
            {
              action: AUDIT_ACTIONS.shareLinkOrderReceived,
              actorAccountId: null,
              detail: { linkId: link.id, orderId: order.id, itemCount: order.itemCount },
            },
            tx,
          );
          // The seller learns of it on the notification center and by push (the worker sweep delivers pending pushes).
          const content = shareOrderNotification({ orderId: order.id, customerName: customer.name });
          await tx
            .insert(notification)
            .values({
              id: uuidv7(now.getTime()),
              accountId: link.createdByAccountId,
              category: content.category,
              title: content.title,
              body: content.body,
              refType: content.refType,
              refId: content.refId,
              dedupeKey: content.dedupeKey,
              createdAt: now,
            })
            .onConflictDoNothing();
          // The customer's own "we received your order" e-mail (queued with the order, sent by the worker; no address, no content here).
          await enqueueOrderEmail(tx, 'order_received', order.id, now);
        },
      });
    } catch (error) {
      // The public contract has no 409: the question about the minimum goes as an issue the page recognizes.
      if (error instanceof AppError && error.code === 'conflict' && error.details?.['reason'] === 'minimum_order_warning') {
        throw new AppError('validation_failed', { details: { issues: [{ path: 'items', code: 'minimum_order_warning', message: error.message }] } });
      }
      if (error instanceof AppError && error.code === 'validation_failed') {
        const issues = (error.details?.issues ?? []).map(toShareIssue);
        throw new AppError('validation_failed', { details: { issues } });
      }
      throw error;
    }

    if (created === null) {
      // Lost the race to another send of the same link: that one wins, this repeat gets the same confirmation.
      const current = await this.links.findById(link.id);
      if (current !== null && current.usedAt !== null) return { received: true };
      throw new AppError('not_found');
    }
    // Realtime: the seller's list and the Sales screens refresh (content-free ping; a lost one is covered by the fallback poll).
    await notifyTopic(this.handle.pool, 'orders').catch((error: unknown) =>
      this.logger.warn(errorLogFields(error), 'could not send the orders realtime ping'),
    );
    return { received: true };
  }

  /* ---------- internals ---------- */

  /**
   * Throttle in two steps (fixed one-minute windows, PostgreSQL counters; over the limit is a bodiless 429). The address counter
   * comes first and alone: a flood of unknown tokens ends there and never creates a per-token row. The token counter (keyed by
   * the hash prefix, never the token) is bumped only once the token is known to exist.
   */
  private async admitAddress(ip: string, bucket: ThrottleBucket): Promise<void> {
    await this.maybePurgeThrottle();
    const address = await this.throttle.bumpWindow(`share:${bucket}:ip:${throttleAddress(ip)}`, this.clock(), THROTTLE_WINDOW_MS);
    if (address.count > SHARE_THROTTLE[bucket].perAddress) throw new ServerCodeRejection(429);
  }

  /** Amortised, at most once per interval per process: drops `share:*` counters whose window ended (same effect as a reset). */
  private async maybePurgeThrottle(): Promise<void> {
    const now = this.clock();
    if (now.getTime() - this.#lastThrottlePurgeAt < THROTTLE_PURGE_INTERVAL_MS) return;
    this.#lastThrottlePurgeAt = now.getTime();
    try {
      await this.throttle.purgeExpiredWindows('share:', now, THROTTLE_WINDOW_MS);
    } catch (error) {
      this.logger.warn(errorLogFields(error), 'could not purge expired share throttle keys');
    }
  }

  private async admitToken(tokenHash: string, bucket: ThrottleBucket): Promise<void> {
    const perToken = await this.throttle.bumpWindow(`share:${bucket}:tok:${tokenHash.slice(0, 32)}`, this.clock(), THROTTLE_WINDOW_MS);
    if (perToken.count > SHARE_THROTTLE[bucket].perToken) throw new ServerCodeRejection(429);
  }

  /** Throttle, token lookup and every "can the customer still use this" check; anything wrong is the same 404. */
  private async openUsable(token: string, ip: string, bucket: ThrottleBucket) {
    await this.admitAddress(ip, bucket);
    const tokenHash = hashShareToken(token);
    const link = await this.links.findByHash(tokenHash);
    if (link === null || !sameHash(link.tokenHash, tokenHash)) throw new AppError('not_found');
    await this.admitToken(tokenHash, bucket);
    if (!isShareLinkUsable(link, this.clock())) throw new AppError('not_found');
    return { link, ...(await this.usableContext(link)) };
  }

  private async usableContext(link: CustomerShareLinkRow): Promise<{
    customer: CustomerRow;
    configuration: InstallationConfiguration;
    configVersionId: string;
  }> {
    // A link of a disabled seller account is dead: the same neutral refusal, nothing created for an inactive owner.
    if (!(await this.links.ownerIsActive(link.createdByAccountId))) throw new AppError('not_found');
    let enabled;
    try {
      enabled = await this.versions.requireEnabled();
    } catch (error) {
      if (error instanceof AppError && error.code === 'installation_not_enabled') throw new AppError('not_found');
      throw error;
    }
    const customer = await this.mirror.findCustomer({ kind: 'all' }, link.customerCode, { includeHidden: true });
    if (customer === null) throw new AppError('not_found');
    // The customer was reassigned away from the seller who generated the link: the link is dead (same neutral refusal).
    if (!(await this.links.ownerStillReaches(link.createdByAccountId, customer.sellerCode ?? null))) throw new AppError('not_found');
    try {
      this.assertEligible(customer, enabled.configuration);
    } catch (error) {
      if (error instanceof AppError) throw new AppError('not_found');
      throw error;
    }
    return { customer, configuration: enabled.configuration, configVersionId: enabled.versionId };
  }

  private assertEligible(customer: CustomerRow, _configuration: InstallationConfiguration): void {
    const block = customerOrderBlock({
      active: customer.active,
      blocked: isBlockedRaw(customer.blockedRaw),
      sellerCode: customer.sellerCode,
    });
    if (block === null) return;
    if (block === 'customer_without_seller') throw new AppError('customer_without_seller', { details: { reason: block } });
    throw new AppError('customer_ineligible', { details: { reason: block } });
  }

  /** The limits the contract cannot express: one line per product and the per-line quantity ceiling. */
  private assertSendable(body: SubmitShareOrderRequest): void {
    const issues: { path: string; code: string }[] = [];
    const seen = new Set<number>();
    body.items.forEach((item, index) => {
      if (seen.has(item.productCode)) issues.push({ path: `items[${index}].productCode`, code: 'duplicate_product' });
      seen.add(item.productCode);
      if (Number(item.quantity) > SHARE_ORDER_MAX_QUANTITY) issues.push({ path: `items[${index}].quantity`, code: 'quantity_above_ceiling' });
    });
    if (issues.length > 0) throw new AppError('validation_failed', { details: { issues: issues.map(toShareIssue) } });
  }

  /** The products this customer can buy now, from his own price table (list price only: no cost, margin or discount). */
  private async productsFor(book: PriceBook, configuration: InstallationConfiguration): Promise<ShareProduct[]> {
    const result: ShareProduct[] = [];
    for (let page = 1; page <= MAX_PRODUCT_PAGES; page += 1) {
      const { rows } = await this.mirror.listProducts(
        { ...productFilterOf(configuration), sellable: true, sort: 'description' },
        book.versionId,
        { page, pageSize: PRODUCT_PAGE_SIZE },
      );
      const images = await this.images.metadataFor(rows.map((row) => row.code));
      const ipi = await this.mirror.ipiLookup(rows.map((row) => row.code));
      for (const row of rows) {
        const product = toDomainProduct(row);
        const price = this.pricing.priceOf(book, row.code, row.unitPrice);
        if (price.state !== 'priced' || !isProductVisible(product, configuration, price.state) || !isProductSellable(product, configuration)) continue;
        result.push({
          code: row.code,
          description: row.description,
          unit: product.unit,
          groupCode: row.groupCode,
          groupName: row.groupName,
          quantityStep: product.quantityStep ?? null,
          unitPrice: price.unitPrice,
          ipi: ipiRefOf(ipi.codes.get(row.code), ipi.rates),
          hasImage: images.has(row.code),
        });
      }
      if (rows.length < PRODUCT_PAGE_SIZE) break;
    }
    return result;
  }
}
