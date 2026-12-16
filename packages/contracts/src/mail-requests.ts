import { z } from 'zod';
import { named } from './primitives.js';

/**
 * "Enviar para o cliente" by e-mail (owner 2026-12-16): Force itself sends the PDF of the order, attached. The browser and the app
 * send only the address; the server builds the message and the worker delivers it. The request is followed by polling.
 */
export const MailStatusSchema = named(
  'MailStatus',
  z.object({
    /** `false` = this installation does not send e-mail: clients do not offer it. */
    enabled: z.boolean(),
  }),
);
export type MailStatus = z.infer<typeof MailStatusSchema>;

export const SendOrderEmailRequestSchema = named('SendOrderEmailRequest', z.object({ to: z.string().trim().min(3).max(254) }));
export type SendOrderEmailRequest = z.infer<typeof SendOrderEmailRequestSchema>;

export const OrderEmailRequestCreatedSchema = named('OrderEmailRequestCreated', z.object({ requestId: z.uuid() }));
export type OrderEmailRequestCreated = z.infer<typeof OrderEmailRequestCreatedSchema>;

export const OrderEmailRequestStatusSchema = named(
  'OrderEmailRequestStatus',
  z.object({
    status: z.enum(['pending', 'sending', 'sent', 'failed']),
    /** Set only when `failed`: what the person can do about it. */
    problem: z.enum(['auth', 'unavailable', 'recipient_rejected', 'unknown']).nullable(),
  }),
);
export type OrderEmailRequestStatus = z.infer<typeof OrderEmailRequestStatusSchema>;

export const OrderEmailRequestPathSchema = z.object({ requestId: z.uuid() });
