import { z } from 'zod';
import { named } from './primitives.js';

/**
 * "Enviar para o cliente" (owner 2026-12-15): a link to read, as a PDF, a Force order still being assembled. The browser asks for the
 * link of an order that already exists on the server and sends no content: the server builds the document from that order every time the
 * link is opened, with the seal "Não confirmado".
 */
export const OrderPreviewLinkSchema = named(
  'OrderPreviewLink',
  z.object({
    /** Path of the public document, under the application origin. Returned once; only the hash of its secret is stored. */
    path: z.string().max(200),
    expiresAt: z.iso.datetime(),
  }),
);
export type OrderPreviewLink = z.infer<typeof OrderPreviewLinkSchema>;

export const OrderPreviewTokenPathSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
