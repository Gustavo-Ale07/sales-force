import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  mergeServerOrders,
  migrations,
  purgeLocalDraftAfterServerDelete,
  runMigrations,
  saveOrderDraft,
  type OfflineEnv,
  type OrderTransport,
  type RemoteOrder,
  type ServerOrderSummary,
  type SqlDatabase,
} from "../src/index";
import { confirm, REAL } from "./helpers";
import { openNodeDatabase } from "./node-sqlite-connection";

const OWNER = "acct-1";
let n = 0;
const env: OfflineEnv = { now: () => new Date("2026-12-09T12:00:00.000Z"), newId: () => `id-${String(++n).padStart(6, "0")}` };
const summary = (id: string): ServerOrderSummary => ({ id, version: 1, status: "draft", erpNumber: null, deliveryError: null, createdAt: "2026-12-09T10:00:00.000Z", updatedAt: "2026-12-09T10:00:00.000Z" });
const remote = (id: string): RemoteOrder => ({
  id, version: 1, draftNumber: 7, customerCode: 10, customerName: "Cliente", negotiationTypeCode: null, topCode: null, carrierCode: null, freightType: "CIF", notes: null, estimatedTotal: "16.00",
  items: [{ productCode: 1, productDescription: "Produto 1", unit: "UN", quantity: "2", unitListPrice: "8.00", priceState: "priced", priceTableCode: 3, priceVersionId: 1, discountPercent: "0" }],
});

let db: SqlDatabase;
const getOrder = vi.fn<OrderTransport["getOrder"]>();
const transport = { getOrder } as unknown as OrderTransport;

beforeEach(async () => {
  db = openNodeDatabase();
  await runMigrations(db, migrations);
  await confirm(db);
  getOrder.mockReset();
  getOrder.mockImplementation(async (id) => remote(id));
});

describe("deleting a draft the server already deleted, while a sync is running", () => {
  it("both finish on the one connection (no 'database is locked', no leftover transaction), and the draft is gone", async () => {
    const local = await saveOrderDraft(db, env, {
      ownerAccountId: OWNER, customerCode: 10, customerName: "Local", negotiationTypeCode: null, topCode: null, carrierCode: null, notes: null, loadedDataset: REAL,
      items: [{ productCode: 1, description: "P", unit: "UN", quantity: "1", discountPercent: "0", priceJson: "{}", groupCode: null, groupName: null }],
    });
    await db.execute("UPDATE local_order_draft SET remote_id = 's-1', status = 'synced', remote_version = 1 WHERE local_id = ?", [local]);
    // a slow detail read keeps the merge busy while the purge is requested
    getOrder.mockImplementation(async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      return remote(id);
    });
    const merging = mergeServerOrders(db, env, { fetchServerOrders: async () => [summary("s-1"), summary("s-2"), summary("s-3")] }, transport, OWNER);
    const purging = purgeLocalDraftAfterServerDelete(db, OWNER, local);
    await expect(Promise.all([merging, purging])).resolves.toBeDefined();
    expect(await db.query("SELECT 1 FROM local_order_draft WHERE local_id = ?", [local])).toHaveLength(0);
    // the connection is free afterwards: a write transaction starts at once
    await expect(db.transaction(async (tx) => tx.execute("UPDATE local_order_draft SET notes = notes", []))).resolves.toBeDefined();
  });
});
