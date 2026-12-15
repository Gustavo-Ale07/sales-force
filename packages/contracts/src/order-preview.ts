import { z } from 'zod';
import { named } from './primitives.js';

/**
 * "Enviar para o cliente" (owner 2026-12-15): the document of an order still being assembled, sent to the customer through a link that
 * only reads it. The document is the allow-list of the order document of the domain (never cost, margin, the customer's tax id,
 * seller or approval data); the server stamps the seal "Não confirmado" itself, whatever the client sent.
 */
const text = (max: number) => z.string().max(max);
const optionalText = (max: number) => text(max).nullable().optional();
const decimal = z.string().regex(/^\d{1,14}(\.\d{1,6})?$/, 'Expected a plain non-negative decimal string');

export const OrderPreviewDocumentSchema = named(
  'OrderPreviewDocument',
  z.object({
    kind: z.enum(['order', 'quote']).optional(),
    conditions: z.array(z.object({ label: text(80), value: text(300) })).max(20).optional(),
    customerCode: z.number().int().min(0),
    customerName: text(200),
    customerRegistry: z
      .object({
        postalCode: optionalText(20),
        street: optionalText(200),
        number: optionalText(30),
        complement: optionalText(100),
        neighborhood: optionalText(100),
        city: optionalText(100),
        state: optionalText(4),
        mobile: optionalText(30),
        phone: optionalText(30),
        email: optionalText(200),
      })
      .optional(),
    carrierName: optionalText(200),
    createdAt: text(40),
    notes: optionalText(2000),
    items: z
      .array(
        z.object({
          lineNo: z.number().int().min(1),
          productCode: z.number().int().min(0),
          productDescription: text(300),
          unit: text(10),
          quantity: decimal,
          unitListPrice: decimal.nullable(),
          discountPercent: decimal,
          estimatedLineTotal: decimal.nullable(),
          ipiPercent: decimal.nullable().optional(),
          barcode: optionalText(30),
        }),
      )
      .min(1)
      .max(500),
    totals: z.object({ estimatedTotal: decimal, isPartial: z.boolean(), unpricedLineCount: z.number().int().min(0) }),
    ipi: z.object({ ipiEstimated: decimal, grandTotalEstimated: decimal, isPartial: z.boolean() }).optional(),
  }),
);
export type OrderPreviewDocument = z.infer<typeof OrderPreviewDocumentSchema>;

/** Brand lines printed with the document (the installation's own text, supplied by the client like the print of the site). */
export const OrderPreviewBrandSchema = named(
  'OrderPreviewBrand',
  z.object({
    name: text(80),
    company: z
      .object({ legalName: text(200).optional(), cnpj: text(30).optional(), address: text(300).optional(), phone: text(40).optional(), email: text(200).optional() })
      .optional(),
    sellerName: text(120).optional(),
  }),
);

export const CreateOrderPreviewLinkRequestSchema = named(
  'CreateOrderPreviewLinkRequest',
  z.object({ document: OrderPreviewDocumentSchema, brand: OrderPreviewBrandSchema }),
);
export type CreateOrderPreviewLinkRequest = z.infer<typeof CreateOrderPreviewLinkRequestSchema>;

export const OrderPreviewLinkSchema = named(
  'OrderPreviewLink',
  z.object({
    /** Public address of the document, path only (the client puts its own origin in front). Shown once. */
    path: z.string(),
    expiresAt: z.string(),
  }),
);
export type OrderPreviewLink = z.infer<typeof OrderPreviewLinkSchema>;

export const OrderPreviewTokenPathSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
