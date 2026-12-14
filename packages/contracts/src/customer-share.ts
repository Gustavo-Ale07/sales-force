import { z } from 'zod';
import { IpiRefSchema, ProductGroupSchema } from './catalog.js';
import { DecimalStringSchema, IsoTimestampSchema, UuidSchema, codeInt, named } from './primitives.js';

/**
 * "Enviar para o cliente" (SHARE-1): the seller generates a one-use link, the customer opens `/p/<token>` (no login, no
 * server code), builds an order and sends it; it comes back to the seller as a draft with origin `customer_link`.
 * Seller-side routes need a session; the `/public/share/*` routes are the only public surface of the system and are
 * authorised by the token alone (its SHA-256 is the only thing stored).
 */

/** Link validity and the active-link ceiling are installation constants (no screen): 7 days, 10 active per customer. */
export const SHARE_LINK_TTL_DAYS = 7;
export const SHARE_LINK_MAX_ACTIVE_PER_CUSTOMER = 10;
/** Order limits of the public submit. */
export const SHARE_ORDER_MAX_ITEMS = 200;
export const SHARE_ORDER_MAX_QUANTITY = 99999;
export const SHARE_ORDER_NOTES_MAX_LENGTH = 500;
/** 32 random bytes in base64url (no padding) = 43 characters. */
export const SHARE_TOKEN_LENGTH = 43;
export const ShareTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const ShareTokenPathSchema = z.object({ token: ShareTokenSchema });
export const ShareProductPathSchema = z.object({ token: ShareTokenSchema, code: z.coerce.number().int().min(0) });

/** C0 controls except \n and \t, DEL and C1: never part of a customer's note. */
// eslint-disable-next-line no-control-regex
const NOTES_CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
export function stripNotesControlChars(value: string): string {
  return value.replace(NOTES_CONTROL_CHARS, '');
}

export const ShareLinkStateSchema = named(
  'ShareLinkState',
  z.enum(['generated', 'opened', 'answered', 'expired', 'revoked']),
);
export type ShareLinkState = z.infer<typeof ShareLinkStateSchema>;

export const ShareLinkViewSchema = named(
  'ShareLinkView',
  z.object({
    id: UuidSchema,
    customerCode: codeInt(),
    state: ShareLinkStateSchema,
    createdAt: IsoTimestampSchema,
    expiresAt: IsoTimestampSchema,
    openedAt: IsoTimestampSchema.nullable(),
    usedAt: IsoTimestampSchema.nullable(),
    revokedAt: IsoTimestampSchema.nullable(),
    /** The order the customer sent (a draft owned by the seller), or `null`. */
    orderId: UuidSchema.nullable(),
  }),
);
export type ShareLinkView = z.infer<typeof ShareLinkViewSchema>;

/** The token is returned ONCE, at creation; afterwards only its hash exists. `path` is `/p/<token>` (same origin). */
export const CreateShareLinkResponseSchema = named(
  'CreateShareLinkResponse',
  z.object({ link: ShareLinkViewSchema, token: ShareTokenSchema, path: z.string() }),
);
export type CreateShareLinkResponse = z.infer<typeof CreateShareLinkResponseSchema>;

export const ShareLinksResponseSchema = named('ShareLinksResponse', z.object({ items: z.array(ShareLinkViewSchema) }));
export type ShareLinksResponse = z.infer<typeof ShareLinksResponseSchema>;

export const ShareLinkPathSchema = z.object({ id: UuidSchema });
export const CustomerShareLinksPathSchema = z.object({ code: z.coerce.number().int().min(0) });

/* ---------- public ---------- */

/** One product the customer can buy: only list data of the customer's own price table (never cost, margin or discount). */
export const ShareProductSchema = named(
  'ShareProduct',
  z.object({
    code: codeInt(),
    description: z.string(),
    unit: z.string(),
    groupCode: codeInt().nullable(),
    groupName: z.string().nullable(),
    /** Selling step (closed pack); `null` = hundredths. */
    quantityStep: z.string().nullable(),
    unitPrice: DecimalStringSchema,
    ipi: IpiRefSchema.optional(),
    /** The image is read at `/public/share/{token}/products/{code}/image` when `true`. */
    hasImage: z.boolean(),
  }),
);
export type ShareProduct = z.infer<typeof ShareProductSchema>;

export const ShareOrderItemSchema = z.strictObject({
  productCode: codeInt(),
  /** Plain decimal string; the server re-checks step, positivity and ceiling. */
  quantity: DecimalStringSchema,
});

export const ShareLinkPageSchema = named(
  'ShareLinkPage',
  z.object({
    customerName: z.string(),
    sellerName: z.string(),
    groups: z.array(ProductGroupSchema),
    items: z.array(ShareProductSchema),
    /**
     * "Itens de sempre": the cart the link opens with (products of `items` only, quantity already on the selling step). Empty for
     * an ordinary link. The customer may change it freely; the server revalidates everything on send.
     */
    cart: z.array(ShareOrderItemSchema),
    expiresAt: IsoTimestampSchema,
  }),
);
export type ShareLinkPage = z.infer<typeof ShareLinkPageSchema>;

/** Whether the customer has enough order history (at least 2 orders) for a "Mandar itens de sempre" link. */
export const UsualItemsAvailabilitySchema = named('UsualItemsAvailability', z.object({ available: z.boolean() }));
export type UsualItemsAvailability = z.infer<typeof UsualItemsAvailabilitySchema>;

export const SubmitShareOrderRequestSchema = named(
  'SubmitShareOrderRequest',
  z.strictObject({
    items: z.array(ShareOrderItemSchema).min(1).max(SHARE_ORDER_MAX_ITEMS),
    /** Plain text, trimmed; never interpreted. */
    notes: z.string().max(SHARE_ORDER_NOTES_MAX_LENGTH).transform((value) => stripNotesControlChars(value).trim()).optional(),
    /** Minimum order that only warns: `false` = ask before creating, `true` = the user confirmed; absent = never ask. */
    belowMinimumAccepted: z.boolean().optional(),
  }),
);
export type SubmitShareOrderRequest = z.infer<typeof SubmitShareOrderRequestSchema>;

/** Same body for the first send and for every repeat: no order id, no totals, nothing of the customer. */
export const SubmitShareOrderResponseSchema = named('SubmitShareOrderResponse', z.object({ received: z.literal(true) }));
export type SubmitShareOrderResponse = z.infer<typeof SubmitShareOrderResponseSchema>;
