import { z } from 'zod';
import { ManagementOutlookSchema } from './management-tabs.js';
import { DecimalStringSchema, IsoTimestampSchema, codeInt, named } from './primitives.js';

/**
 * "Visão do dono": a permission per person, apart from the role, granted only by an administrator. Never synchronized and never
 * stored on a device. No cost, margin, profit or accounts payable. A card that could not be read is `null` ("sem dados agora").
 */
const count = () => z.number().int().min(0);
const Named = { customerCode: codeInt(), name: z.string() };
const Customer = z.object({ ...Named, value: DecimalStringSchema });

export const OwnerViewAccessSchema = named('OwnerViewAccess', z.object({ granted: z.boolean(), digestEnabled: z.boolean(), /** May release it to other people (Parâmetros, site). */ canGrant: z.boolean() }));
export type OwnerViewAccess = z.infer<typeof OwnerViewAccessSchema>;

export const SetOwnerDigestRequestSchema = named('SetOwnerDigestRequest', z.strictObject({ enabled: z.boolean() }));
export type SetOwnerDigestRequest = z.infer<typeof SetOwnerDigestRequestSchema>;

export const OwnerViewAccountsSchema = named(
  'OwnerViewAccounts',
  z.object({
    accounts: z.array(
      z.object({
        accountId: z.string(),
        name: z.string(),
        role: z.string(),
        granted: z.boolean(),
        email: z.string().nullable(),
        /** Further addresses of the same person. */
        extraEmails: z.array(z.string()),
      }),
    ),
    /** Addresses that only receive the 7h summary: no account in the Force, no access to the screen. */
    recipients: z.array(z.string()),
  }),
);
export type OwnerViewAccounts = z.infer<typeof OwnerViewAccountsSchema>;

const MailAddress = z.email().max(254);
export const OwnerViewAccountPathSchema = z.strictObject({ accountId: z.uuid() });
export const SetOwnerViewAccessRequestSchema = named(
  'SetOwnerViewAccessRequest',
  z.strictObject({
    granted: z.boolean(),
    /** Where the 7h summary is e-mailed; required to grant. */
    email: MailAddress.optional(),
    /** Replaces the person's further addresses when sent (at most 5). */
    extraEmails: z.array(MailAddress).max(5).optional(),
  }),
);
export type SetOwnerViewAccessRequest = z.infer<typeof SetOwnerViewAccessRequestSchema>;

/** The whole list of "Só recebem o resumo por e-mail" (at most 20). */
export const SetOwnerViewRecipientsRequestSchema = named('SetOwnerViewRecipientsRequest', z.strictObject({ emails: z.array(MailAddress).max(20) }));
export type SetOwnerViewRecipientsRequest = z.infer<typeof SetOwnerViewRecipientsRequestSchema>;

export const OwnerViewSchema = named(
  'OwnerView',
  z.object({
    today: z.string(),
    /** Last reading of the invoices from the ERP. */
    syncedAt: IsoTimestampSchema.nullable(),
    forecast: z
      .object({
        month: z.string(),
        invoiced: DecimalStringSchema,
        goal: DecimalStringSchema.nullable(),
        outlook: ManagementOutlookSchema.shape.forecast,
      })
      .nullable(),
    /** Only what has a problem. */
    attention: z
      .array(
        z.object({
          kind: z.enum(['sales_below', 'out_of_stock', 'overdue', 'overdue_customers']),
          value: z.string(),
          /** The customers behind `overdue` (amount fallen due) and `overdue_customers` (average order), largest first. */
          customers: z.array(z.object({ customerCode: z.number().int(), name: z.string(), value: z.string() })).optional(),
        }),
      )
      .nullable(),
    receivables: z
      .object({
        overdue: DecimalStringSchema,
        upTo30: DecimalStringSchema,
        from31To90: DecimalStringSchema,
        over90: DecimalStringSchema,
        next30: DecimalStringSchema,
        debtors: z.array(z.object({ ...Named, value: DecimalStringSchema, days: count() })),
        coming: z.array(z.object({ ...Named, value: DecimalStringSchema, dueDate: z.string() })),
      })
      .nullable(),
    customers: z
      .object({
        /** Who came in this month: `newCustomers` plus `reactivated`, as in the Clientes tab. */
        entered: count(),
        newCustomers: count(),
        reactivated: count(),
        stopped: count(),
        active: count(),
        atRisk: count(),
        stoppedTotal: count(),
        /** `value`: what each used to buy per month. */
        atRiskList: z.array(Customer),
      })
      .nullable(),
    production: z
      .object({
        total: count(),
        out: count(),
        short: count(),
        items: z.array(
          z.object({
            productCode: codeInt(),
            name: z.string(),
            rank: count(),
            state: z.enum(['out', 'short']),
            free: z.string(),
            perDay: z.string(),
            daysLeft: z.string(),
          }),
        ),
      })
      .nullable(),
    growth: z
      .object({
        month: z.string(),
        previous: z.string(),
        states: z.array(z.object({ uf: z.string(), value: DecimalStringSchema, previous: DecimalStringSchema, changePercent: z.string().nullable() })),
      })
      .nullable(),
    /** Orders invoiced without some item. */
    incomplete: z
      .object({
        /** Month of the invoice: the last closed one. */
        month: z.string(),
        invoicedOrders: z.number().int(),
        missingOrders: z.number().int(),
        /** Share of the invoiced orders with something missing; `null` with no invoiced order. */
        percent: DecimalStringSchema.nullable(),
        /** Value without IPI of what was missing, and how much of it is of discontinued products. */
        value: DecimalStringSchema,
        discontinuedValue: DecimalStringSchema,
        products: z.array(
          z.object({ productCode: codeInt(), name: z.string(), orders: z.number().int(), quantity: DecimalStringSchema, value: DecimalStringSchema, discontinued: z.boolean() }),
        ),
      })
      .nullable(),
    goalGap: z
      .object({
        missing: DecimalStringSchema,
        openOrders: DecimalStringSchema,
        quotes: DecimalStringSchema,
        overdueCustomers: DecimalStringSchema,
        openOrdersList: z.array(Customer),
        quotesList: z.array(Customer),
        overdueList: z.array(Customer),
      })
      .nullable(),
    /** Absent while there is not enough purchase history to tell (the card stays hidden); `null` = could not be read. */
    dropped: z
      .object({
        total: count(),
        items: z.array(z.object({ ...Named, group: z.string(), months: count(), value: DecimalStringSchema })),
      })
      .nullable()
      .optional(),
    dependency: z
      .object({
        percent: z.string().nullable(),
        total: DecimalStringSchema,
        customers: z.array(z.object({ ...Named, value: DecimalStringSchema, percent: z.string() })),
      })
      .nullable(),
  }),
);
export type OwnerView = z.infer<typeof OwnerViewSchema>;
