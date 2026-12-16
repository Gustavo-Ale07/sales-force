import { Inject, Injectable } from '@nestjs/common';
import type { OrderPreviewLink } from '@salesforce/contracts';
import { account, erpCustomer, orderPreviewLink, salesOrder, salesOrderErpStage, type Database } from '@salesforce/db';
import { documentStatusLabels, isCustomerInScope, resolveCustomerScopeOutcome, type AccountRole, type CustomerScope, type OrderDocumentModel } from '@salesforce/domain';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { ConfigurationVersionService } from '../configuration/configuration-version.service.js';
import { hashShareToken, newShareToken } from '../customer-share/share-link.js';
import { AppError } from '../http/app-error.js';
import { AccountRepository } from '../iam/account.repository.js';
import { AUDIT_ACTIONS, AuditService } from '../iam/audit.service.js';
import { throttleAddress } from '../iam/client-address.js';
import type { CurrentUser } from '../iam/current-user.js';
import { ROUTE_POLICY, toScopeActor } from '../iam/policy.js';
import { PolicyService } from '../iam/policy.service.js';
import { ThrottleRepository } from '../iam/throttle.repository.js';
import { OrderMailDataReader } from '../mail/order-mail-data.js';
import { erpStageOf } from '../orders/order.mapper.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, DATABASE, DOCUMENT_BRAND_NAME, type Clock } from '../platform/tokens.js';
import { renderOrderPdf } from './order-pdf.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days the link stays readable (owner 2026-12-15). */
export const ORDER_PREVIEW_VALID_DAYS = 7;
const WINDOW_MS = 60_000;
export const ORDER_PREVIEW_THROTTLE = { createPerAccount: 30, readPerAddress: 60, readPerLink: 10 } as const;
/** PDFs drawn at the same time: the rendering is synchronous work on the API's event loop. */
export const ORDER_PREVIEW_MAX_RENDERS = 2;

/** Force states of an order still being assembled: its document is sealed "Não confirmado". */
const BEING_ASSEMBLED: ReadonlySet<string> = new Set(['draft', 'awaiting_approval', 'approved', 'approval_rejected']);

/**
 * The seal follows the stage of the order (owner 2026-12-16): "Não confirmado" while being assembled; afterwards the Sankhya number
 * (when there is one) and the current situation, the same words as the printed order.
 */
export function sealed(model: OrderDocumentModel, status: string, stage: { readonly label: string; readonly nunota: number | null } | null = null): OrderDocumentModel {
  const number = model.erpNumber ?? stage?.nunota ?? null;
  if (number === null && BEING_ASSEMBLED.has(status)) return { ...model, statusLabel: documentStatusLabels.unconfirmed };
  const word = model.kind === 'quote' ? 'Orçamento' : 'Pedido';
  const situation = stage?.label ?? model.statusLabel;
  return { ...model, statusLabel: number === null ? situation : `${word} nº ${number} · ${situation}` };
}

/** An order born in Sankhya shows Sankhya's own total, no local IPI estimate and no ERP note, as in the app (PAR-1). */
export function erpFigures(model: OrderDocumentModel, erp: { readonly total: string } | undefined): OrderDocumentModel {
  if (erp === undefined) return model;
  const { ipi: _estimate, ...rest } = model;
  // The ERP note may be internal to the back office: it never goes to the customer.
  return { ...rest, notes: null, totals: { ...model.totals, estimatedTotal: erp.total } };
}

/** A link opens only for the customer it was made for. */
export function stillOpens(order: { readonly customerCode: number }, link: { readonly customerCode: number }): boolean {
  return order.customerCode === link.customerCode;
}

/**
 * "Enviar para o cliente": a public, read-only, 7-day link to the PDF of an order in any stage. The browser sends no content;
 * the document is built from the order on every opening, and only while the creator of the link is active, keeps the role and the
 * scope that reach the order and its customer. Never touches the ERP.
 */
@Injectable()
export class OrderPreviewService {
  private readonly reader: OrderMailDataReader;
  private rendering = 0;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(ConfigurationVersionService) private readonly versions: ConfigurationVersionService,
    @Inject(AccountRepository) private readonly accounts: AccountRepository,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ThrottleRepository) private readonly throttle: ThrottleRepository,
    @Inject(DOCUMENT_BRAND_NAME) private readonly brandName: string,
  ) {
    this.reader = new OrderMailDataReader(db);
  }

  async create(user: CurrentUser, orderId: string): Promise<OrderPreviewLink> {
    const now = this.clock();
    const bucket = await this.throttle.bumpWindow(`preview:create:acct:${user.accountId}`, now, WINDOW_MS);
    if (bucket.count > ORDER_PREVIEW_THROTTLE.createPerAccount) {
      const left = Math.ceil((bucket.windowStartedAt.getTime() + WINDOW_MS - now.getTime()) / 1000);
      throw new AppError('rate_limited', { retryAfterSeconds: Math.min(60, Math.max(1, left)) });
    }
    const { scope } = await this.policy.accessContext(user);
    const order = await this.reachableOrder(scope, orderId);
    const token = newShareToken();
    const id = uuidv7();
    const expiresAt = new Date(now.getTime() + ORDER_PREVIEW_VALID_DAYS * DAY_MS);
    await this.db.transaction(async (tx) => {
      await tx
        .insert(orderPreviewLink)
        .values({ id, tokenHash: hashShareToken(token), orderId, customerCode: order.customerCode, createdByAccountId: user.accountId, createdAt: now, expiresAt });
      await this.audit.record({ action: AUDIT_ACTIONS.orderPreviewLinkCreated, actorAccountId: user.accountId, detail: { linkId: id, orderId } }, tx);
    });
    return { path: `/api/v1/public/order-preview/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Unknown, expired, replaced by a newer link, owner without access, order gone or moved to another customer: all the
   * same 404. Sending again is how a link sent to the wrong number is revoked.
   */
  async pdf(token: string, ip: string): Promise<Buffer> {
    const now = this.clock();
    const bucket = await this.throttle.bumpWindow(`preview:read:ip:${throttleAddress(ip)}`, now, WINDOW_MS);
    if (bucket.count > ORDER_PREVIEW_THROTTLE.readPerAddress) throw new AppError('rate_limited', { retryAfterSeconds: 60 });
    const [link] = await this.db.select().from(orderPreviewLink).where(eq(orderPreviewLink.tokenHash, hashShareToken(token))).limit(1);
    if (link === undefined || link.expiresAt.getTime() <= now.getTime()) throw new AppError('not_found');
    const perLink = await this.throttle.bumpWindow(`preview:read:link:${link.id}`, now, WINDOW_MS);
    if (perLink.count > ORDER_PREVIEW_THROTTLE.readPerLink) throw new AppError('rate_limited', { retryAfterSeconds: 60 });
    const [newest] = await this.db
      .select({ id: orderPreviewLink.id })
      .from(orderPreviewLink)
      .where(eq(orderPreviewLink.orderId, link.orderId))
      .orderBy(desc(orderPreviewLink.createdAt), desc(orderPreviewLink.id))
      .limit(1);
    if (newest?.id !== link.id) throw new AppError('not_found');
    const order = await this.reachableOrder(await this.ownerScope(link.createdByAccountId), link.orderId);
    if (!stillOpens(order, link)) throw new AppError('not_found');
    if (this.rendering >= ORDER_PREVIEW_MAX_RENDERS) throw new AppError('rate_limited', { retryAfterSeconds: 5 });
    this.rendering += 1;
    try {
      const data = await this.reader.load(link.orderId);
      if (data === null) throw new AppError('not_found');
      const { model: estimated, detail } = await this.reader.documentOf(data);
      const model = erpFigures(estimated, detail.erpDocument);
      // Checked again on what is about to be printed: the order may have changed between the two reads.
      if (model.customerCode !== link.customerCode) throw new AppError('not_found');
      const [stageRow] = await this.db.select().from(salesOrderErpStage).where(eq(salesOrderErpStage.orderId, order.id));
      return await renderOrderPdf(sealed(model, order.status, erpStageOf(order, stageRow) ?? null), { brandName: this.brandName, issuedAt: now.toISOString() });
    } finally {
      this.rendering -= 1;
    }
  }

  /** The order, only while it exists and both it and its customer sit inside the scope. */
  private async reachableOrder(scope: CustomerScope, orderId: string) {
    const [order] = await this.db.select().from(salesOrder).where(eq(salesOrder.id, orderId)).limit(1);
    if (order === undefined || order.erpRemovedAt !== null || !isCustomerInScope({ sellerCode: order.sellerCode }, scope)) {
      throw new AppError('not_found');
    }
    const [customer] = await this.db
      .select({ sellerCode: erpCustomer.sellerCode })
      .from(erpCustomer)
      .where(and(eq(erpCustomer.code, order.customerCode), isNull(erpCustomer.deletedAt)))
      .limit(1);
    if (customer === undefined || !isCustomerInScope({ sellerCode: customer.sellerCode }, scope)) throw new AppError('not_found');
    return order;
  }

  /** The scope the link's creator has NOW (status, role and seller links read from current data); anything less is a 404. */
  private async ownerScope(accountId: string): Promise<CustomerScope> {
    const [owner] = await this.db.select({ status: account.status, role: account.role, username: account.email }).from(account).where(eq(account.id, accountId)).limit(1);
    if (owner === undefined || owner.status !== 'active') throw new AppError('not_found');
    const actor = { role: owner.role as AccountRole, username: owner.username, sellerCodes: await this.accounts.sellerCodesOf(accountId) };
    // The creator must still hold a role that may create these links.
    if (!(ROUTE_POLICY['createOrderPreviewLink']?.roles as readonly string[] | undefined)?.includes(actor.role)) throw new AppError('not_found');
    try {
      const { configuration } = await this.versions.requireEnabled();
      // Same rule as a session (`PolicyService`), without auditing an anonymous reader as a denial of the owner.
      const outcome = resolveCustomerScopeOutcome(toScopeActor(actor), configuration);
      if (!outcome.ok) throw new AppError('not_found');
      return outcome.scope;
    } catch (error) {
      if (error instanceof AppError && error.code === 'installation_not_enabled') throw new AppError('not_found');
      throw error;
    }
  }
}
