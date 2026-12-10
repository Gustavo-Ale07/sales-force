import { z } from 'zod';
import { IsoTimestampSchema, UuidSchema, named } from './primitives.js';

/**
 * Minimum order (owner 2026-12-10): one rule per seller (or "Todos os representantes", seller 0), per state or per city
 * kept in the Force, plus one single choice of what happens below the negotiation type's own minimum. Edited on the site by admin and manager.
 */
export const MinimumOrderActionSchema = named('MinimumOrderAction', z.enum(['block', 'warn']));
export type MinimumOrderActionDto = z.infer<typeof MinimumOrderActionSchema>;

/** Money as text, greater than zero, up to two decimals. */
const MinimumValueSchema = z
  .string()
  .regex(/^\d{1,9}(\.\d{1,2})?$/)
  .refine((value) => Number(value) > 0, { message: 'minimumValue' });

export const MinimumOrderScopeSchema = named('MinimumOrderScope', z.enum(['seller', 'state', 'city']));
export type MinimumOrderScope = z.infer<typeof MinimumOrderScopeSchema>;

const UfSchema = z.string().regex(/^[A-Z]{2}$/);

export const MinimumOrderRuleRecordSchema = named(
  'MinimumOrderRuleRecord',
  z.object({
    id: UuidSchema,
    scope: MinimumOrderScopeSchema,
    /** Seller rules only; 0 = "Todos os representantes". */
    sellerCode: z.number().int().min(0).nullable(),
    sellerName: z.string().nullable(),
    /** State and city rules: the UF and, for a city, its name as in the ERP. */
    state: z.string().nullable(),
    city: z.string().nullable(),
    minimumValue: z.string(),
    action: MinimumOrderActionSchema,
    updatedAt: IsoTimestampSchema,
  }),
);
export type MinimumOrderRuleRecord = z.infer<typeof MinimumOrderRuleRecordSchema>;

/** `GET /minimum-order`. */
export const MinimumOrderSettingsSchema = named(
  'MinimumOrderSettings',
  z.object({ negotiationAction: MinimumOrderActionSchema, items: z.array(MinimumOrderRuleRecordSchema) }),
);
export type MinimumOrderSettings = z.infer<typeof MinimumOrderSettingsSchema>;

/** `PUT /minimum-order/negotiation-action`. */
export const UpdateMinimumOrderActionRequestSchema = named(
  'UpdateMinimumOrderActionRequest',
  z.strictObject({ negotiationAction: MinimumOrderActionSchema }),
);
export type UpdateMinimumOrderActionRequest = z.infer<typeof UpdateMinimumOrderActionRequestSchema>;

/**
 * `POST /minimum-order/rules`: 409 when the seller, state or city already has a rule. `scope` absent = seller rule
 * (`sellerCode`); a state rule takes `state`, a city rule takes `state` and `city`.
 */
export const CreateMinimumOrderRuleRequestSchema = named(
  'CreateMinimumOrderRuleRequest',
  z.strictObject({
    scope: MinimumOrderScopeSchema.optional(),
    sellerCode: z.number().int().min(0).optional(),
    state: UfSchema.optional(),
    city: z.string().min(1).max(100).optional(),
    minimumValue: MinimumValueSchema,
    action: MinimumOrderActionSchema,
  }),
);
export type CreateMinimumOrderRuleRequest = z.infer<typeof CreateMinimumOrderRuleRequestSchema>;

/** `PUT /minimum-order/rules/{id}`: whom a rule applies to does not change. */
export const UpdateMinimumOrderRuleRequestSchema = named(
  'UpdateMinimumOrderRuleRequest',
  z.strictObject({ minimumValue: MinimumValueSchema, action: MinimumOrderActionSchema }),
);
export type UpdateMinimumOrderRuleRequest = z.infer<typeof UpdateMinimumOrderRuleRequestSchema>;

export const MinimumOrderRulePathSchema = z.object({ id: UuidSchema });

/** `GET /minimum-order/mine`: what applies to the caller (kept on the device). A manager gets no rules. */
export const MyMinimumOrderResponseSchema = named(
  'MyMinimumOrderResponse',
  z.object({
    negotiationAction: MinimumOrderActionSchema,
    rule: z.object({ minimumValue: z.string(), action: MinimumOrderActionSchema }).nullable(),
    /** Every state and city rule: which one applies depends on the customer of the order. */
    places: z.array(z.object({ state: z.string(), city: z.string().nullable(), minimumValue: z.string(), action: MinimumOrderActionSchema })),
  }),
);
export type MyMinimumOrderResponse = z.infer<typeof MyMinimumOrderResponseSchema>;
