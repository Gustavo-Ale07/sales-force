import { Inject, Injectable } from '@nestjs/common';
import type { CreateOrderPreviewLinkRequest, OrderPreviewDocument, OrderPreviewLink } from '@salesforce/contracts';
import { orderPreviewLink, type Database } from '@salesforce/db';
import { documentStatusLabels, renderOrderHtml, toOrderDocument } from '@salesforce/domain';
import { eq } from 'drizzle-orm';
import { CustomersService } from '../customers/customers.service.js';
import { AppError } from '../http/app-error.js';
import { throttleAddress } from '../iam/client-address.js';
import type { CurrentUser } from '../iam/current-user.js';
import { PolicyService } from '../iam/policy.service.js';
import { ThrottleRepository } from '../iam/throttle.repository.js';
import { newShareToken, hashShareToken } from '../customer-share/share-link.js';
import { uuidv7 } from '../platform/ids.js';
import { CLOCK, DATABASE, type Clock } from '../platform/tokens.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Days the link stays readable (owner 2026-12-15). */
export const ORDER_PREVIEW_VALID_DAYS = 7;
const WINDOW_MS = 60_000;
export const ORDER_PREVIEW_THROTTLE = { createPerAccount: 30, readPerAddress: 60 } as const;

/** The seal the server prints, whatever the client sent. */
export const ORDER_PREVIEW_SEAL = documentStatusLabels.unconfirmed;

/** Pure: the printable HTML of a stored preview document. The seal is forced here, never read from the stored data. */
export function renderOrderPreviewHtml(document: OrderPreviewDocument, brand: CreateOrderPreviewLinkRequest['brand'], issuedAt: string): string {
  const model = toOrderDocument({
    ...(document.kind === undefined ? {} : { kind: document.kind }),
    ...(document.conditions === undefined ? {} : { conditions: document.conditions }),
    erpNumber: null,
    customerCode: document.customerCode,
    customerName: document.customerName,
    ...(document.customerRegistry === undefined ? {} : { customerRegistry: document.customerRegistry }),
    ...(document.carrierName === undefined ? {} : { carrierName: document.carrierName }),
    statusLabel: ORDER_PREVIEW_SEAL,
    createdAt: document.createdAt,
    notes: document.notes ?? null,
    items: document.items,
    totals: document.totals,
    ...(document.ipi === undefined ? {} : { ipi: document.ipi }),
  });
  return renderOrderHtml(model, {
    brandName: brand.name,
    issuedAt,
    ...(brand.sellerName === undefined ? {} : { sellerName: brand.sellerName }),
    ...(brand.company === undefined ? {} : { company: brand.company }),
  });
}

/** "Enviar para o cliente" before saving: a public, read-only, 7-day link to the document. Never touches the ERP. */
@Injectable()
export class OrderPreviewService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(PolicyService) private readonly policy: PolicyService,
    @Inject(CustomersService) private readonly customers: CustomersService,
    @Inject(ThrottleRepository) private readonly throttle: ThrottleRepository,
  ) {}

  async create(user: CurrentUser, request: CreateOrderPreviewLinkRequest): Promise<OrderPreviewLink> {
    const now = this.clock();
    const bucket = await this.throttle.bumpWindow(`preview:create:acct:${user.accountId}`, now, WINDOW_MS);
    if (bucket.count > ORDER_PREVIEW_THROTTLE.createPerAccount) {
      const left = Math.ceil((bucket.windowStartedAt.getTime() + WINDOW_MS - now.getTime()) / 1000);
      throw new AppError('rate_limited', { retryAfterSeconds: Math.min(60, Math.max(1, left)) });
    }
    const { scope } = await this.policy.accessContext(user);
    // 404 outside the scope (a seller reaches only the own portfolio).
    await this.customers.requireForOrder(scope, request.document.customerCode);
    const token = newShareToken();
    const expiresAt = new Date(now.getTime() + ORDER_PREVIEW_VALID_DAYS * DAY_MS);
    await this.db.insert(orderPreviewLink).values({
      id: uuidv7(),
      tokenHash: hashShareToken(token),
      customerCode: request.document.customerCode,
      createdByAccountId: user.accountId,
      createdAt: now,
      expiresAt,
      document: request,
    });
    return { path: `/api/v1/public/order-preview/${token}`, expiresAt: expiresAt.toISOString() };
  }

  /** Unknown and expired links are the same 404. */
  async html(token: string, ip: string): Promise<string> {
    const now = this.clock();
    const bucket = await this.throttle.bumpWindow(`preview:read:ip:${throttleAddress(ip)}`, now, WINDOW_MS);
    if (bucket.count > ORDER_PREVIEW_THROTTLE.readPerAddress) throw new AppError('rate_limited', { retryAfterSeconds: 60 });
    const [row] = await this.db.select().from(orderPreviewLink).where(eq(orderPreviewLink.tokenHash, hashShareToken(token))).limit(1);
    if (row === undefined || row.expiresAt.getTime() <= now.getTime()) throw new AppError('not_found');
    const stored = row.document as CreateOrderPreviewLinkRequest;
    return renderOrderPreviewHtml(stored.document, stored.brand, now.toISOString());
  }
}
