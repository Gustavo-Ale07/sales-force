import { z } from 'zod';
import { ManagementMonthKeySchema, ManagementRefSchema, PortfolioCountsSchema } from './management.js';
import { DecimalStringSchema, IsoTimestampSchema, codeInt, named } from './primitives.js';

/**
 * Tabs "Clientes", "Regiões" and "Comissão" of the management panel (manager only, same access as the month view), and the
 * seller's own portfolio ("Carteira"), which is a different surface: only the caller's customers, never panel data.
 *
 * A customer's situation is read at the reference date from the last purchase: active (less than 3 months), at risk
 * (3 to 6 months), stopped (7 to 24 months; later the customer leaves the wallet). New = first purchase in the month; reactivated = bought in the month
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

/** "Deve fechar em" and days from order to invoice. `forecast` only for the month in progress, once a worked day is closed. */
export const ManagementOutlookSchema = named(
  'ManagementOutlook',
  z.object({
    month: ManagementMonthKeySchema,
    forecast: z
      .object({
        expected: DecimalStringSchema,
        /** Likely range; null with fewer than three closed worked days. */
        low: DecimalStringSchema.nullable(),
        high: DecimalStringSchema.nullable(),
        goalPercent: z.string().nullable(),
        closedDays: z.number().min(0),
        remainingDays: z.number().min(0),
        /** Accumulated invoiced value by worked day; `current` is null for days still to come. */
        curve: z.array(z.object({ workDay: count(), current: DecimalStringSchema.nullable(), previous: DecimalStringSchema.nullable() })),
      })
      .nullable(),
    /** Median days from the order to the invoice, by invoice month, oldest first. */
    leadTimes: z.array(z.object({ month: ManagementMonthKeySchema, medianDays: z.number().min(0), invoices: count() })),
  }),
);
export type ManagementOutlook = z.infer<typeof ManagementOutlookSchema>;

/** "Já devia ter comprado": four or more purchases and past the customer's own interval. Largest delay first. */
export const ManagementOverdueSchema = named(
  'ManagementOverdue',
  z.object({
    total: count(),
    /** At most 200. */
    items: z.array(
      z.object({
        customerCode: codeInt(),
        name: z.string(),
        city: z.string().nullable(),
        sellerName: z.string().nullable(),
        lastPurchase: z.string(),
        intervalDays: count(),
        lateDays: count(),
        averageOrder: DecimalStringSchema,
      }),
    ),
  }),
);
export type ManagementOverdue = z.infer<typeof ManagementOverdueSchema>;

export const ManagementRegionEvolutionQuerySchema = z.strictObject({
  month: ManagementMonthKeySchema.optional(),
  group: z.coerce.number().int().min(0).optional(),
  supervisor: z.coerce.number().int().min(0).optional(),
  uf: z.string().regex(/^[A-Z]{2}$/),
});
export type ManagementRegionEvolutionQuery = z.infer<typeof ManagementRegionEvolutionQuerySchema>;

/** Invoiced in one state: the last twelve months up to the selected one, and each day of the selected month. */
export const ManagementRegionEvolutionSchema = named(
  'ManagementRegionEvolution',
  z.object({
    uf: z.string(),
    month: ManagementMonthKeySchema,
    months: z.array(z.object({ month: ManagementMonthKeySchema, value: DecimalStringSchema })),
    days: z.array(z.object({ day: z.string(), value: DecimalStringSchema })),
  }),
);
export type ManagementRegionEvolution = z.infer<typeof ManagementRegionEvolutionSchema>;

/** `worked`: the manager says the day is worked, against an automatic holiday. */
export const DayOffKindSchema = z.enum(['holiday', 'vacation', 'half', 'worked']);

export const DayOffPathSchema = z.strictObject({ day: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/) });
/** null = remove what the manager registered (a normal day, or the automatic holiday again). */
export const SetDayOffRequestSchema = named('SetDayOffRequest', z.strictObject({ kind: DayOffKindSchema.nullable() }));
export type SetDayOffRequest = z.infer<typeof SetDayOffRequestSchema>;
/**
 * Days without work, oldest first: what the manager registered and the holidays that enter by themselves (`automatic`, with
 * the holiday's `name`; the name is also kept on a day the manager changed). Weekends are never worked and are not listed.
 */
export const DaysOffSchema = named(
  'DaysOff',
  z.object({ days: z.array(z.object({ day: z.string(), kind: DayOffKindSchema, automatic: z.boolean(), name: z.string().nullable() })) }),
);
export type DaysOff = z.infer<typeof DaysOffSchema>;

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
  /** What is invoiced plus the orders still in the company, by the same ERP functions. */
  forecast: z.string(),
};

export const CommissionBandSchema = named(
  'CommissionBand',
  z.object({
    ruleCode: z.number().int().nullable(),
    ruleName: z.string(),
    /** Product groups the rule is restricted to; empty = general rule. */
    groups: z.array(z.string()),
    /** Discount above this (the previous ceiling); null = first band. */
    floorPercent: z.string().nullable(),
    /** Discount up to this, inclusive; null = above the last band. */
    ceilingPercent: z.string().nullable(),
    ratePercent: z.string(),
    base: z.string(),
    value: z.string(),
  }),
);
export type CommissionBand = z.infer<typeof CommissionBandSchema>;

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
        invoiced: DecimalStringSchema,
        /** True = commission calculated outside the Force: every commission field below is null, no bands, not in the totals. */
        outsideForce: z.boolean(),
        conventional: z.string().nullable(),
        promo: z.string().nullable(),
        billing: z.string().nullable(),
        payable: z.string().nullable(),
        forecast: z.string().nullable(),
        averageDiscountPercent: z.string().nullable(),
        /** Conventional commission by the band of the rule registered in the ERP, general rule first, then by ceiling. */
        bands: z.array(CommissionBandSchema),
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
  'servedCustomers',
  'productsSold',
  'performance',
  'abcA',
  'abcB',
  'abcC',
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
  /** Filters of the "Produtos" tab (cards abcA/B/C). */
  period: z.enum(['month', 'quarter', 'semester', 'year']).optional(),
  productGroup: z.coerce.number().int().min(0).optional(),
  productSubgroup: z.coerce.number().int().min(0).optional(),
  customer: z.coerce.number().int().min(0).optional(),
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
    kind: z.enum(['document', 'customer', 'billing', 'product', 'month']),
    /** Product name for kind product. */
    label: z.string().nullable().optional(),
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
    /** percent: only card=performance; `total` is the card's percent and the items (kind month) hold money. */
    unit: z.enum(['money', 'count', 'percent']),
    /** card=performance: the average of the six months. */
    average: z.string().nullable().optional(),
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

// --- "Produtos": ABC curve by invoiced item value ---

export const AbcClassSchema = z.enum(['A', 'B', 'C']);
export type AbcClass = z.infer<typeof AbcClassSchema>;

export const ManagementProductsQuerySchema = z.strictObject({
  month: ManagementMonthKeySchema.optional(),
  /** Ending at `month`: quarter and semester are rolling, year is the year to date. Default month. */
  period: z.enum(['month', 'quarter', 'semester', 'year']).optional(),
  productGroup: z.coerce.number().int().min(0).optional(),
  productSubgroup: z.coerce.number().int().min(0).optional(),
  seller: z.coerce.number().int().min(0).optional(),
  customer: z.coerce.number().int().min(0).optional(),
});
export type ManagementProductsQuery = z.infer<typeof ManagementProductsQuerySchema>;

export const ManagementProductsSchema = named(
  'ManagementProducts',
  z.object({
    month: ManagementMonthKeySchema,
    availableMonths: z.array(ManagementMonthKeySchema),
    syncedAt: IsoTimestampSchema.nullable(),
    period: z.enum(['month', 'quarter', 'semester', 'year']),
    /** First and last month actually covered (the ERP may not have the whole period). */
    from: ManagementMonthKeySchema,
    to: ManagementMonthKeySchema,
    total: DecimalStringSchema,
    classes: z.array(z.object({ abc: AbcClassSchema, count: z.number().int().min(0), value: DecimalStringSchema, share: z.string().nullable() })),
    /** Largest value first. */
    items: z.array(
      z.object({ productCode: codeInt(), name: z.string(), value: DecimalStringSchema, share: z.string(), cumulative: z.string(), abc: AbcClassSchema }),
    ),
    /** Filter options. A group is the parent of subgroups. */
    productGroups: z.array(ManagementRefSchema),
    productSubgroups: z.array(z.object({ code: codeInt(), name: z.string(), groupCode: codeInt() })),
    sellers: z.array(ManagementRefSchema),
    /** Name of the filtered customer. */
    customerName: z.string().nullable(),
  }),
);
export type ManagementProducts = z.infer<typeof ManagementProductsSchema>;

// --- Commission forecast (manager only) ---

const CommissionLineSchema = z.object({
  productCode: codeInt(),
  productName: z.string(),
  /** Before discount. */
  gross: DecimalStringSchema,
  discountPercent: z.string(),
  base: DecimalStringSchema,
  ratePercent: z.string(),
  commission: z.string(),
  ruleName: z.string().nullable(),
});

export const ManagementOrderCommissionSchema = named(
  'ManagementOrderCommission',
  z.object({
    /** False while the rules were never read, or when the rules read do not reproduce the ERP function: show nothing. */
    available: z.boolean(),
    /** True = the seller's commission is calculated outside the Force: `available` is false and nothing is shown. */
    outsideForce: z.boolean(),
    sellerCode: codeInt().nullable(),
    sellerName: z.string().nullable(),
    base: DecimalStringSchema,
    commission: z.string(),
    /** Also the starting point of the simulator. */
    lines: z.array(CommissionLineSchema),
  }),
);
export type ManagementOrderCommission = z.infer<typeof ManagementOrderCommissionSchema>;

export const CommissionSimulationRequestSchema = named(
  'CommissionSimulationRequest',
  z.strictObject({
    sellerCode: z.number().int().min(0),
    lines: z
      .array(z.strictObject({ productCode: z.number().int().min(0).nullable(), gross: DecimalStringSchema, discountPercent: DecimalStringSchema }))
      .min(1)
      .max(500),
    /** null = each line keeps its own discount; otherwise that discount on every line. */
    scenarios: z.array(z.strictObject({ discountPercent: DecimalStringSchema.nullable() })).min(1).max(6),
  }),
);
export type CommissionSimulationRequest = z.infer<typeof CommissionSimulationRequestSchema>;

export const CommissionSimulationSchema = named(
  'CommissionSimulation',
  z.object({
    available: z.boolean(),
    /** True = the seller's commission is calculated outside the Force: scenarios keep base, commission is '0.00', rate null. */
    outsideForce: z.boolean(),
    scenarios: z.array(
      z.object({ discountPercent: z.string().nullable(), base: DecimalStringSchema, commission: z.string(), ratePercent: z.string().nullable() }),
    ),
  }),
);
export type CommissionSimulation = z.infer<typeof CommissionSimulationSchema>;
