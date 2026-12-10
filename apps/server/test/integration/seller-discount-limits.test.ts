import { randomUUID } from 'node:crypto';
import { auditLog, erpProduct, erpProductGroup, sellerDiscountRule } from '@salesforce/db';
import { MyDiscountLimitsResponseSchema } from '@salesforce/contracts';
import { getDemoDataset } from '@salesforce/sankhya';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startCommercialApp, type CommercialApp } from '../helpers/commercial-app.js';
import { closeAllThenStop, startPostgres, type TestPostgres } from '../helpers/postgres.js';

/** Per-seller discount limits kept in the Force database (owner ruling 2026-11-27): rules managed on the site, scope of the seller's own rules. */
const dataset = getDemoDataset();
const SELLER_1 = 103;
const SELLER_2 = 107;
const PRODUCT = dataset.products[0]!.code;
const GROUP = dataset.productGroups[0]!.code;

let postgres: TestPostgres;
const opened: (() => Promise<unknown>)[] = [];
let ctx: CommercialApp;

beforeAll(async () => {
  postgres = await startPostgres();
  ctx = await startCommercialApp(postgres, opened);
  const row = (code: number, name: string, parentCode: number | null) => ({ code, name, parentCode, degree: 1, analytic: parentCode !== null, active: true, contentHash: `h${code}`, syncedAt: new Date("2026-11-26T00:00:00.000Z") });
  await ctx.database.handle.db.insert(erpProductGroup).values([row(9001, "Pai", null), row(GROUP, "Filho", 9001)]);
});

afterAll(async () => {
  await closeAllThenStop(opened, postgres);
});

const NOW = new Date('2026-11-26T00:00:00.000Z');
const rule = (sellerCode: number, targetKind: string, targetCode: number | null, maxPercent: string) => ({
  id: randomUUID(), sellerCode, targetKind, targetCode, maxPercent, createdAt: NOW, updatedAt: NOW,
});

describe('seller discount limits read from the Force rules', () => {
  it('the old per-seller management routes stay absent (404)', async () => {
    expect((await ctx.call('manager', 'GET', '/seller-discount-limits?sellerCode=103')).status).toBe(404);
  });

  it('a seller with no rule has none', async () => {
    const mine = await ctx.call('seller1', 'GET', '/discount-limits/mine');
    expect(mine.status).toBe(200);
    expect(MyDiscountLimitsResponseSchema.safeParse(mine.body).success).toBe(true);
    expect(mine.body).toEqual({ sellerCode: SELLER_1, rules: [] });
  });

  it("a seller receives only its own rules (none maps to general), never another seller's", async () => {
    const db = ctx.database.handle.db;
    await db.insert(sellerDiscountRule).values([
      rule(SELLER_1, 'none', null, '9.5'),
      rule(SELLER_1, 'product', PRODUCT, '3'),
      rule(SELLER_1, 'subgroup', GROUP, '6'),
      rule(SELLER_2, 'none', null, '2'),
      rule(SELLER_2, 'group', 9001, '4'),
    ]);
    const mine = await ctx.call('seller1', 'GET', '/discount-limits/mine');
    expect(mine.body.sellerCode).toBe(SELLER_1);
    expect(mine.body.rules).toEqual(expect.arrayContaining([
      { kind: 'general', code: null, percent: '9.5' },
      { kind: 'product', code: PRODUCT, percent: '3' },
      { kind: 'subgroup', code: GROUP, percent: '6' },
    ]));
    expect(mine.body.rules).toHaveLength(3);
    const other = await ctx.call('seller2', 'GET', '/discount-limits/mine');
    expect(other.body.rules).toHaveLength(2);
    expect((await ctx.call('manager', 'GET', '/discount-limits/mine')).body.rules).toEqual([]);
  });

  it('a deleted rule stops applying', async () => {
    const db = ctx.database.handle.db;
    await db.delete(sellerDiscountRule).where(eq(sellerDiscountRule.targetKind, 'product'));
    const mine = await ctx.call('seller1', 'GET', '/discount-limits/mine');
    expect(mine.body.rules).toHaveLength(2);
  });
});

describe("the seller limit is a gate: save, replace and send (owner 2026-12-09)", () => {
  const MESSAGE = "Desconto acima do permitido. Fale com o time comercial.";
  let customer: number;
  let productCode: number;
  const setRules = async (rows: ReturnType<typeof rule>[]) => {
    const db = ctx.database.handle.db;
    await db.delete(sellerDiscountRule);
    if (rows.length > 0) await db.insert(sellerDiscountRule).values(rows);
  };
  const order = (discount: string) => ({
    clientRequestId: randomUUID(),
    customerCode: customer,
    negotiationTypeCode: 2,
    notes: null,
    items: [{ productCode, quantity: "2", discountPercent: discount }],
  });
  beforeAll(async () => {
    customer = dataset.customers.find((c) => c.sellerCode === SELLER_1 && c.active && !c.blocked && c.priceTableCode === 21)!.code;
    productCode = (await ctx.call("manager", "GET", `/products?customerCode=${customer}&pageSize=5&sellable=true&priceState=priced`)).body.items[0].code;
  });

  it("within the limit passes; above it is refused on save with the fixed message and the line named", async () => {
    await setRules([rule(SELLER_1, "none", null, "10")]);
    expect((await ctx.call("seller1", "POST", "/orders", order("10"))).status).toBe(201);
    const refused = await ctx.call("seller1", "POST", "/orders", order("10.5"));
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.body.message).toBe(MESSAGE);
    expect(refused.body.details.issues).toEqual([{ path: "items[0].discountPercent", code: "discount_above_limit" }]);
  });

  it("replace is checked too", async () => {
    await setRules([rule(SELLER_1, "none", null, "10")]);
    const created = await ctx.call("seller1", "POST", "/orders", order("5"));
    const { clientRequestId: _unused, ...rest } = order("20");
    const replaced = await ctx.call("seller1", "PUT", `/orders/${created.body.id}`, { ...rest, expectedVersion: created.body.version });
    expect(replaced.status).toBeGreaterThanOrEqual(400);
    expect(replaced.body.message).toBe(MESSAGE);
  });

  it("an old draft above the limit still opens, but sending is refused until it is corrected", async () => {
    await setRules([]);
    const old = await ctx.call("seller1", "POST", "/orders", order("40"));
    expect(old.status).toBe(201);
    await setRules([rule(SELLER_1, "none", null, "10")]);
    expect((await ctx.call("seller1", "GET", `/orders/${old.body.id}`)).status).toBe(200);
    const sent = await ctx.call("seller1", "POST", `/orders/${old.body.id}/submit`);
    expect(sent.status).toBeGreaterThanOrEqual(400);
    expect(sent.body.message).toBe(MESSAGE);
    const rows = await ctx.database.handle.db.select().from(auditLog).where(eq(auditLog.action, "order.submit_discount_above_limit"));
    expect(rows.length).toBeGreaterThan(0);
  });

  it("a manager is not limited by the per-seller rules", async () => {
    await setRules([rule(SELLER_1, "none", null, "1")]);
    expect((await ctx.call("manager", "POST", "/orders", order("50"))).status).toBe(201);
  });

  it("the default rule (Todos os representantes) only applies to a product without its own ceiling, after the seller general rule", async () => {
    const setCeiling = (value: string | null) => ctx.database.handle.db.update(erpProduct).set({ maxDiscountPercent: value }).where(eq(erpProduct.code, productCode));
    await setRules([rule(0, "none", null, "5")]);
    expect((await ctx.call("seller1", "GET", "/discount-limits/mine")).body.rules).toEqual([{ kind: "default", code: null, percent: "5" }]);
    await setCeiling(null);
    expect((await ctx.call("seller1", "POST", "/orders", order("5"))).status).toBe(201);
    expect((await ctx.call("seller1", "POST", "/orders", order("6"))).body.message).toBe(MESSAGE);
    await setCeiling("2");
    expect((await ctx.call("seller1", "POST", "/orders", order("2"))).status).toBe(201);
    expect((await ctx.call("seller1", "POST", "/orders", order("3"))).body.message).toBe(MESSAGE);
    await setRules([rule(0, "none", null, "5"), rule(SELLER_1, "none", null, "8")]);
    expect((await ctx.call("seller1", "POST", "/orders", order("8"))).status).toBe(201);
    expect((await ctx.call("seller1", "POST", "/orders", order("9"))).body.message).toBe(MESSAGE);
    await setCeiling(null);
  });

  it("the product rule beats the group rule, which beats the general rule, which beats the default", async () => {
    await setRules([rule(0, "none", null, "2"), rule(SELLER_1, "none", null, "4"), rule(SELLER_1, "product", productCode, "7")]);
    expect((await ctx.call("seller1", "POST", "/orders", order("7"))).status).toBe(201);
    expect((await ctx.call("seller1", "POST", "/orders", order("7.5"))).body.message).toBe(MESSAGE);
  });
});
