import { z } from 'zod';
import { ManagementMonthKeySchema, ManagementRefSchema, PortfolioCountsSchema } from './management.js';
import { DecimalStringSchema, IsoTimestampSchema, codeInt, named } from './primitives.js';

/**
 * Tabs "Clientes", "Regiões" and "Comissão" of the management panel (manager only, same access as the month view), and the
 * seller's own portfolio ("Carteira"), which is a different surface: only the caller's customers, never panel data.
 *
 * A customer's situation is read at the reference date from the last purchase: active (less than 3 months), at risk
 * (3 to 6 months), stopped (more than 6 months). New = first purchase in the month; reactivated = bought in the month
 * after more than 6 months without buying. A customer that never bought is in none of them.
 */
const Header = {
  month: ManagementMonthKeySchema,
  availableMonths: z.array(ManagementMonthKeySchema),
  syncedAt: IsoTimestampSchema.nullable(),
  referenceDate: z.string(),
  groupOptions: z.array(ManagementRefSchema),
  supervisorOptions: z.array(ManagementRefSchema),
};

const count = () => z.number().int().min(0);

/** `previous`: the same figure of the previous month; null when unknown. */
const Compared = z.object({ value: count(), previous: count().nullable() });

export const PortfolioCustomerSchema = named(
  'PortfolioCustomer',
  z.object({
    customerCode: codeInt(),
    name: z.string(),
    city: z.string().nullable(),
    /** Portfolio seller; null when the customer has none. */
    sellerName: z.string().nullable(),
    /** Whole months since the last purchase (at risk and stopped), or without buying before returning (reactivated). */
    months: count(),
    /** Reactivated: bought in the month. At risk and stopped: what the customer used to buy per month. */
    value: DecimalStringSchema,
  }),
);
export type PortfolioCustomer = z.infer<typeof PortfolioCustomerSchema>;

const CustomerList = z.object({
  total: count(),
  /** Sum of `value` of the whole list (not only of `items`). */
  value: DecimalStringSchema,
  /** Largest value first, at most 200; the export has them all. */
  items: z.array(PortfolioCustomerSchema),
});

export const ManagementCustomersSchema = named(
  'ManagementCustomers',
  z.object({
    ...Header,
    counts: PortfolioCountsSchema,
    newCustomers: Compared,
    reactivated: Compared,
    atRisk: Compared,
    stopped: Compared,
    /** Lowest share of active customers first. */
    bySeller: z.array(
      z.object({ sellerCode: codeInt(), name: z.string(), active: count(), atRisk: count(), stopped: count(), activePercent: z.string().nullable() }),
    ),
    /** Last 12 months ending at `month`, oldest first. `stopped` = customers that passed 6 months without buying in that month. */
    movement: z.array(z.object({ month: ManagementMonthKeySchema, newCustomers: count(), reactivated: count(), stopped: count() })),
    reactivations: CustomerList,
    atRiskList: CustomerList,
    stoppedList: CustomerList,
  }),
);
export type ManagementCustomers = z.infer<typeof ManagementCustomersSchema>;

export const ManagementRegionsQuerySchema = z.strictObject({
  month: ManagementMonthKeySchema.optional(),
  group: z.coerce.number().int().min(0).optional(),
  supervisor: z.coerce.number().int().min(0).optional(),
  /** Two-letter state. */
  uf: z.string().regex(/^[A-Z]{2}$/).optional(),
  /** City name as returned in `areas[].key` of the state level. Needs `uf`. */
  city: z.string().min(1).max(120).optional(),
  /** Neighbourhood as returned in `areas[].key` of the city level. Needs `city`. */
  neighborhood: z.string().min(1).max(120).optional(),
});
export type ManagementRegionsQuery = z.infer<typeof ManagementRegionsQuerySchema>;

const Area = z.object({
  /** State: UF. City: city name. Neighbourhood: neighbourhood name. */
  key: z.string(),
  name: z.string(),
  /** IBGE city code when known (map matching). */
  ibge: z.string().nullable(),
  value: DecimalStringSchema,
  share: z.string().nullable(),
});

export const ManagementRegionsSchema = named(
  'ManagementRegions',
  z.object({
    ...Header,
    level: z.enum(['country', 'state', 'city', 'neighborhood']),
    uf: z.string().nullable(),
    city: z.string().nullable(),
    neighborhood: z.string().nullable(),
    /** Invoiced in the month in the current area, by the customer's address. */
    value: DecimalStringSchema,
    /** Share of the parent area; null at country level. */
    share: z.string().nullable(),
    /** Country level only (Norte, Nordeste, ...). */
    macroRegions: z.array(z.object({ name: z.string(), value: DecimalStringSchema, share: z.string().nullable() })),
    /** Largest first. Empty at neighbourhood level. */
    areas: z.array(Area),
    /** Neighbourhood level only. `orders` = invoices of the month. */
    customers: z.array(z.object({ customerCode: codeInt(), name: z.string(), orders: count(), value: DecimalStringSchema })),
    /** Representatives with sales in the area (state and below). */
    sellers: z.array(z.object({ sellerCode: codeInt(), name: z.string(), region: z.string().nullable() })),
    /** Up to five, by value in the area. */
    products: z.array(z.object({ productCode: codeInt(), name: z.string(), value: DecimalStringSchema, share: z.string().nullable() })),
  }),
);
export type ManagementRegions = z.infer<typeof ManagementRegionsSchema>;

const CommissionAmounts = {
  invoiced: DecimalStringSchema,
  /** Per item, by the ERP's own rule, outside the promo operations. May be negative (returns). */
  conventional: z.string(),
  promo: z.string(),
  /** The ERP's rule over the month's invoicing, for the sellers it applies to. */
  billing: z.string(),
  /** conventional + promo + billing */
  payable: z.string(),
};

export const ManagementCommissionSchema = named(
  'ManagementCommission',
  z.object({
    ...Header,
    total: z.object(CommissionAmounts),
    /** Alphabetical. */
    sellers: z.array(
      z.object({
        sellerCode: codeInt(),
        name: z.string(),
        region: z.string().nullable(),
        ...CommissionAmounts,
        averageDiscountPercent: z.string().nullable(),
        /** Conventional commission by applied rate, highest rate first. Discounts are the ones found on those items. */
        bands: z.array(
          z.object({ ratePercent: z.string(), discountFrom: z.string(), discountTo: z.string(), base: z.string(), value: z.string() }),
        ),
        promoBase: z.string(),
      }),
    ),
  }),
);
export type ManagementCommission = z.infer<typeof ManagementCommissionSchema>;

/** The seller's own portfolio. */
export const MyPortfolioSchema = named(
  'MyPortfolio',
  z.object({
    month: ManagementMonthKeySchema,
    syncedAt: IsoTimestampSchema.nullable(),
    counts: PortfolioCountsSchema,
    newCustomers: count(),
    reactivated: count(),
    /** Longest without buying first within each list. */
    atRisk: z.array(z.object({ customerCode: codeInt(), name: z.string(), city: z.string().nullable(), months: count(), phone: z.string().nullable() })),
    stopped: z.array(z.object({ customerCode: codeInt(), name: z.string(), city: z.string().nullable(), months: count(), phone: z.string().nullable() })),
  }),
);
export type MyPortfolio = z.infer<typeof MyPortfolioSchema>;

/**
 * Detail behind one number card: the same total as the card, split by representative, and what adds up to it. Manager only.
 */
export const MANAGEMENT_DETAIL_CARDS = [
  'invoiced',
  'invoicedWeek',
  'openOrders',
  'previousBalance',
  'monthSales',
  'newCustomers',
  'reactivated',
  'atRisk',
  'stopped',
  'commissionConventional',
  'commissionPromo',
  'commissionBilling',
  'commissionPayable',
] as const;
export const ManagementDetailCardSchema = z.enum(MANAGEMENT_DETAIL_CARDS);
export type ManagementDetailCard = z.infer<typeof ManagementDetailCardSchema>;

export const ManagementDetailQuerySchema = z.strictObject({
  card: ManagementDetailCardSchema,
  month: ManagementMonthKeySchema.optional(),
  group: z.coerce.number().int().min(0).optional(),
  supervisor: z.coerce.number().int().min(0).optional(),
  /** Narrows to one representative (cards of the "Representantes" tab). */
  seller: z.coerce.number().int().min(0).optional(),
  /** `region` = asked from the "Regiões" tab: its rule (the filter follows the customer's portfolio seller). Only with card=invoiced. */
  scope: z.enum(['region']).optional(),
  /** Area of the "Regiões" tab; only with card=invoiced. */
  uf: z.string().regex(/^[A-Z]{2}$/).optional(),
  city: z.string().min(1).max(120).optional(),
  neighborhood: z.string().min(1).max(120).optional(),
});
export type ManagementDetailQuery = z.infer<typeof ManagementDetailQuerySchema>;

export const ManagementDetailItemSchema = named(
  'ManagementDetailItem',
  z.object({
    key: z.string(),
    /** document: an invoice or order. customer: a portfolio card. billing: commission over invoicing, no document. */
    kind: z.enum(['document', 'customer', 'billing']),
    /** Note or order number. */
    number: z.number().int().nullable(),
    customerCode: codeInt().nullable(),
    customerName: z.string().nullable(),
    sellerName: z.string().nullable(),
    /** `YYYY-MM-DD` for documents, `YYYY-MM` (last purchase) for customers. */
    date: z.string().nullable(),
    /** BRL, signed. */
    value: z.string(),
    /** The Force order to open (the order itself, or the order the note came from); null when it is not in the Force. */
    orderId: z.string().uuid().nullable(),
  }),
);
export type ManagementDetailItem = z.infer<typeof ManagementDetailItemSchema>;

export const ManagementDetailSchema = named(
  'ManagementDetail',
  z.object({
    card: ManagementDetailCardSchema,
    month: ManagementMonthKeySchema,
    /** money: `total` and `bySeller` are BRL. count: they are numbers of customers. */
    unit: z.enum(['money', 'count']),
    total: z.string(),
    /** Largest first; sums to `total`. */
    bySeller: z.array(z.object({ sellerCode: codeInt().nullable(), name: z.string(), value: z.string() })),
    /** Only card=monthSales: invoiced (+), openOrders (+), previousBalance (-). */
    parts: z.array(z.object({ card: ManagementDetailCardSchema, value: z.string(), sign: z.union([z.literal(1), z.literal(-1)]) })),
    /** Every item (no paging; the search is done on the client). For money cards their values sum to `total`; for count cards their number is `total`. Empty for monthSales. */
    items: z.array(ManagementDetailItemSchema),
  }),
);
export type ManagementDetail = z.infer<typeof ManagementDetailSchema>;
