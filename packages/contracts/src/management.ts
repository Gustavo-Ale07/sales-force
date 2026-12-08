import { z } from 'zod';
import { DecimalStringSchema, IsoTimestampSchema, codeInt, named } from './primitives.js';

/**
 * Management panel ("Gestão"): manager profile only, enforced server-side. Never part of any sync payload nor of a
 * local database. Values are BRL decimal strings; percents are decimal strings with one place ("63.9"), `null` when
 * there is no goal (shown as "—"), never zero by default. No cost or margin; commission only in its own tab
 * (management-tabs.ts), never in the month view.
 */
export const ManagementMonthKeySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const ManagementFiguresSchema = named(
  'ManagementFigures',
  z.object({
    goal: DecimalStringSchema.nullable(),
    /** Invoiced in the reference week (see `weekStart`), within the month. */
    week: DecimalStringSchema,
    invoiced: DecimalStringSchema,
    /** Sales orders of up to the month not yet invoiced at its end (today, for the current month). */
    openOrders: DecimalStringSchema,
    /** invoiced + openOrders */
    total: DecimalStringSchema,
    /** Part of `invoiced` that came from orders of earlier months. */
    previousBalance: DecimalStringSchema,
    /** total - previousBalance */
    monthSales: DecimalStringSchema,
    /** goal - total, never negative; null without a goal. */
    missing: DecimalStringSchema.nullable(),
    invoicedPercent: z.string().nullable(),
    openPercent: z.string().nullable(),
    missingPercent: z.string().nullable(),
    totalPercent: z.string().nullable(),
    /** monthSales / goal ("Atingido"). */
    attainedPercent: z.string().nullable(),
  }),
);
export type ManagementFigures = z.infer<typeof ManagementFiguresSchema>;

export const ManagementRefSchema = named('ManagementRef', z.object({ code: codeInt(), name: z.string() }));
export type ManagementRef = z.infer<typeof ManagementRefSchema>;

const ManagementSellerIdentity = {
  sellerCode: codeInt(),
  name: z.string(),
  /** Null when not registered in the ERP: the screen omits it. */
  region: z.string().nullable(),
  supervisor: ManagementRefSchema.nullable(),
  group: ManagementRefSchema.nullable(),
};

export const ManagementSellerRowSchema = named(
  'ManagementSellerRow',
  z.object({ ...ManagementSellerIdentity, figures: ManagementFiguresSchema }),
);
export type ManagementSellerRow = z.infer<typeof ManagementSellerRowSchema>;

export const ManagementMonthQuerySchema = z.strictObject({
  /** Default: the current month. */
  month: ManagementMonthKeySchema.optional(),
  group: z.coerce.number().int().min(0).optional(),
  supervisor: z.coerce.number().int().min(0).optional(),
});
export type ManagementMonthQuery = z.infer<typeof ManagementMonthQuerySchema>;

export const ManagementMonthSchema = named(
  'ManagementMonth',
  z.object({
    month: ManagementMonthKeySchema,
    /** Selectable months, newest first. */
    availableMonths: z.array(ManagementMonthKeySchema),
    /** Null while the summary was never read: the screen shows no numbers. */
    syncedAt: IsoTimestampSchema.nullable(),
    /** Monday of the reference week (`YYYY-MM-DD`). */
    weekStart: z.string(),
    /** Today for the current month, otherwise the last day of the month (`YYYY-MM-DD`). */
    referenceDate: z.string(),
    /** Totals of the rows below (filters applied). */
    total: ManagementFiguresSchema,
    /** One entry per ERP seller group present in the rows; empty when no group is registered. */
    groups: z.array(z.object({ code: codeInt(), name: z.string(), figures: ManagementFiguresSchema })),
    /** Filter options of the month, not narrowed by the filters. */
    groupOptions: z.array(ManagementRefSchema),
    supervisorOptions: z.array(ManagementRefSchema),
    /** Alphabetical by name. Sellers with a goal or any value in the month. */
    sellers: z.array(ManagementSellerRowSchema),
  }),
);
export type ManagementMonth = z.infer<typeof ManagementMonthSchema>;

export const ManagementSellerPathSchema = z.strictObject({ sellerCode: z.coerce.number().int().min(0) });
export const ManagementSellerQuerySchema = z.strictObject({ month: ManagementMonthKeySchema.optional() });

const ComparisonSchema = z.object({
  value: DecimalStringSchema,
  /** Variation against the comparison period, signed ("-3.3"); null when that period has no value. */
  percent: z.string().nullable(),
  againstFrom: ManagementMonthKeySchema,
  againstTo: ManagementMonthKeySchema,
});

const count = () => z.number().int().min(0);

export const PortfolioCountsSchema = named('PortfolioCounts', z.object({ active: count(), atRisk: count(), stopped: count(), total: count() }));
export type PortfolioCounts = z.infer<typeof PortfolioCountsSchema>;

/** Added to the representative detail. */
export const ManagementSellerPortfolioSchema = named(
  'ManagementSellerPortfolio',
  z.object({
    counts: PortfolioCountsSchema,
    newCustomers: count(),
    reactivated: count(),
    /** Customers of the portfolio that bought in the month, and the difference against the previous month. */
    served: count(),
    servedDelta: z.number().int().nullable(),
  }),
);
export type ManagementSellerPortfolio = z.infer<typeof ManagementSellerPortfolioSchema>;

export const ManagementSellerDetailSchema = named(
  'ManagementSellerDetail',
  z.object({
    month: ManagementMonthKeySchema,
    seller: z.object(ManagementSellerIdentity),
    figures: ManagementFiguresSchema,
    /** Month sales against the average of the six previous months. */
    performance: z.object({ level: z.enum(['high', 'medium', 'low']).nullable(), percent: z.string().nullable() }),
    productCount: z.number().int().min(0),
    /** Against the previous month. */
    productCountDelta: z.number().int().nullable(),
    evolution: z.object({
      year: z.number().int(),
      previousYear: z.number().int(),
      /** Twelve entries, January first. `current` is null for months after the selected one. */
      months: z
        .array(
          z.object({
            month: z.number().int().min(1).max(12),
            current: DecimalStringSchema.nullable(),
            previous: DecimalStringSchema.nullable(),
            goal: DecimalStringSchema.nullable(),
          }),
        )
        .length(12),
    }),
    comparisons: z.object({ quarter: ComparisonSchema, semester: ComparisonSchema, year: ComparisonSchema }),
    /** Customer portfolio of the representative; null while never read. */
    portfolio: ManagementSellerPortfolioSchema.nullable().optional(),
    /** Up to five, by invoiced value in the month. */
    topProducts: z.array(z.object({ productCode: codeInt(), name: z.string(), value: DecimalStringSchema })),
  }),
);
export type ManagementSellerDetail = z.infer<typeof ManagementSellerDetailSchema>;
