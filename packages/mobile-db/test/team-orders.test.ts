import { beforeEach, describe, expect, it, vi } from "vitest";
import { mergeServerOrders, migrations, queryDrafts, runMigrations, type OfflineEnv, type OrderTransport, type RemoteOrder, type ServerOrderSummary, type SqlDatabase } from "../src/index";
import { confirm, REAL } from "./helpers";
import { openNodeDatabase } from "./node-sqlite-connection";

/** Owner 2026-12-03: a manager's device holds the team's orders and the sales list filters them by seller. */
const OWNER = "manager-1";
let n = 0;
const env: OfflineEnv = { now: () => new Date("2026-12-03T12:00:00.000Z"), newId: () => `id-${String(++n).padStart(6, "0")}` };

const summary = (id: string, sellerCode: number | null, over: Partial<ServerOrderSummary> = {}): ServerOrderSummary => ({
  id,
  version: 1,
  status: "sent",
  erpNumber: 900,
  deliveryError: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  sellerCode,
  ...over,
});

const remote = (id: string): RemoteOrder => ({
  id,
  version: 1,
  draftNumber: 7,
  customerCode: 10,
  customerName: "Cliente",
  negotiationTypeCode: null,
  topCode: null,
  carrierCode: null,
  freightType: "CIF",
  notes: null,
  estimatedTotal: "16.00",
  items: [{ productCode: 1, productDescription: "Produto 1", unit: "UN", quantity: "2", unitListPrice: "8.00", priceState: "priced", priceTableCode: 3, priceVersionId: 1, discountPercent: "0" }],
});

let db: SqlDatabase;
const getOrder = vi.fn<OrderTransport["getOrder"]>();
const transport = { getOrder } as unknown as OrderTransport;
const run = (list: ServerOrderSummary[]) => mergeServerOrders(db, env, { fetchServerOrders: async () => list }, transport, OWNER);
const listed = async (sellerCodes?: number[]) =>
  (await queryDrafts(db, { ownerAccountId: OWNER, dataset: REAL, ...(sellerCodes === undefined ? {} : { sellerCodes }) }, { limit: 100, offset: 0 })).rows.map((row) => row.remoteId).sort();

beforeEach(async () => {
  db = openNodeDatabase();
  await runMigrations(db, migrations);
  await confirm(db);
  getOrder.mockReset();
  getOrder.mockImplementation(async (id) => remote(id));
});

describe("a manager's device with the team's orders", () => {
  it("keeps the seller of each order and the list filters by one or several sellers", async () => {
    await run([summary("a1", 103), summary("a2", 103), summary("b1", 107), summary("c1", 110)]);
    expect(await listed()).toEqual(["a1", "a2", "b1", "c1"]);
    expect(await listed([103])).toEqual(["a1", "a2"]);
    expect(await listed([107, 110])).toEqual(["b1", "c1"]);
    expect(await listed([999])).toEqual([]);
  });

  it("an order the server reports without a seller (older server) has none and shows without the filter", async () => {
    await run([summary("old", null)]);
    expect(await listed()).toEqual(["old"]);
    expect(await listed([103])).toEqual([]);
  });

  it("reading the order again fills the seller of a row that had none, and never erases a known one", async () => {
    await run([summary("x", null)]);
    await run([summary("x", 103, { updatedAt: "2026-12-02T11:00:00.000Z" })]);
    expect(await listed([103])).toEqual(["x"]);
    await run([summary("x", null, { updatedAt: "2026-12-02T12:00:00.000Z" })]);
    expect(await listed([103])).toEqual(["x"]);
  });

  it("an order that leaves the team window (absent from the list, settled) leaves the device; the others stay", async () => {
    await run([summary("keep", 103), summary("old", 107)]);
    await run([summary("keep", 103)]);
    expect(await listed()).toEqual(["keep"]);
  });
});
