import { z } from 'zod';
import { IsoTimestampSchema, named } from './primitives.js';

/**
 * Public order tracking ("acompanhamento"): the customer opens `/acompanhar/<code>` (no login) with the code `PLC-XXXXXX` and sees
 * where the order is. The code is authorised by itself (a bearer); the route is the second public surface. The view carries NO
 * price, amount, address, tax id, e-mail, phone of the customer, cost, margin or item description (P-20); an internal problem is
 * only `inAnalysis`, never a reason.
 */

/**
 * The path parameter is deliberately permissive: a malformed code and an unknown code answer the same 404 (the server
 * normalizes it), never a 400 that would tell them apart.
 */
export const TrackingCodePathSchema = z.object({ code: z.string().max(64) });

export const TrackingStepSchema = z.object({
  key: z.enum(['received', 'review', 'separation', 'invoiced']),
  label: z.string(),
  state: z.enum(['done', 'current', 'upcoming']),
});

export const TrackingViewSchema = named(
  'TrackingView',
  z.object({
    /** The order number in the ERP. */
    orderNumber: z.number().int(),
    customerName: z.string(),
    /** `YYYY-MM-DD`. */
    orderDate: z.iso.date(),
    itemCount: z.number().int().min(0),
    /** Only once invoiced. */
    invoiceNumber: z.number().int().nullable(),
    carrierName: z.string().nullable(),
    /** An internal problem (held, refused...) is only this flag on the current step. */
    inAnalysis: z.boolean(),
    steps: z.array(TrackingStepSchema),
    /** Oldest first. */
    history: z.array(z.object({ label: z.string(), at: IsoTimestampSchema })),
    seller: z.object({ name: z.string(), whatsappUrl: z.string().nullable() }).nullable(),
  }),
);
export type TrackingView = z.infer<typeof TrackingViewSchema>;
