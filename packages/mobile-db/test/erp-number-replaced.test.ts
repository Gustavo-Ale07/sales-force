import { beforeEach, describe, expect, it } from "vitest";
import {
  createSyncManager,
  draftErpNumber,
  getDraft,
  mergeServerOrders,
  migrations,
  noteErpReplacement,
  queryDrafts,
  refreshOrderErpStatuses,
  runMigrations,
  type DraftErpStage,
  type OfflineEnv,
  type OrderErpStatus,
  type OrderTransport,
  type ReferenceSource,
  type RemoteOrder,
  type ServerOrderSummary,
  type SqlDatabase,
} from "../src/index";
import { confirm, REAL } from "./helpers";
import { openNodeDatabase } from "./node-sqlite-connection";

/** Real case: quotation 27018 became order 27019 (the old note is deleted in Sankhya and a new one created). */
const OWNER = "acct-1";
let n = 0;
const env: OfflineEnv = { now: () => new Date("2026-12-07T12:00:00.000Z"), newId: () => `id-${String(++n).padStart(6, "0")}` };

const summary = (over: Partial<ServerOrderSummary> = {}): ServerOrderSummary => ({
  id: "s-1", version: 3, status: "sent", erpNumber: 27018, deliveryError: null, createdAt: "2026-12-04T10:00:00.000Z", updatedAt: "2026-12-04T10:00:00.000Z", ...over,
});
const remote: RemoteOrder = {
  id: "s-1", version: 3, draftNumber: 7, customerCode: 10, customerName: "Cliente", negotiationTypeCode: null, topCode: null, carrierCode: null, freightType: "CIF", notes: null, estimatedTotal: "16.00",
  items: [{ productCode: 1, productDescription: "P", unit: "UN", quantity: "2", unitListPrice: "8.00", priceState: "priced", priceTableCode: 3, priceVersionId: 1, discountPercent: "0" }],
};
const transport = { getOrder: async () => remote } as unknown as OrderTransport;
const stage = (nunota: number | null, code = "quotation"): DraftErpStage => ({ stage: code, label: code, pendingSector: null, nunota, invoiceNumber: null, updatedAt: "x", checkedAt: null, readError: null });
const read = (erpNumber: number | null, over: Partial<OrderErpStatus> = {}): OrderErpStatus => ({ orderId: "s-1", erpNumber, code: null, label: null, invoiceNumber: null, checkedAt: null, ...over });

let db: SqlDatabase;
let localId: string;
const merge = (over: Partial<ServerOrderSummary>) => mergeServerOrders(db, env, { fetchServerOrders: async () => [summary(over)] }, transport, OWNER);
const status = (answer: OrderErpStatus) => refreshOrderErpStatuses(db, env, { fetchOrderStatuses: async () => [answer] }, OWNER);
const shown = async () => draftErpNumber((await getDraft(db, localId))!);

beforeEach(async () => {
  db = openNodeDatabase();
  await runMigrations(db, migrations);
  await confirm(db);
  await merge({});
  localId = (await queryDrafts(db, { ownerAccountId: OWNER, dataset: REAL }, { limit: 10, offset: 0 })).rows[0]!.localId;
  await status(read(27018, { orderStatus: "sent", version: 3, stage: stage(27018) }));
});

describe("a replaced Sankhya number never comes back (27018 -> 27019)", () => {
  it("the accepted conversion drops 27018 at once, even though the server still answers it", async () => {
    await noteErpReplacement(db, env, OWNER, { id: "s-1", status: "queued", version: 4, erpNumber: 27018 });
    expect(await shown()).toBeNull();

    // The worker has not deleted the old note yet: list and status still carry 27018.
    await merge({ status: "queued", version: 4 });
    await status(read(27018, { orderStatus: "queued", version: 4, stage: stage(27018) }));
    await status(read(27018, { stage: stage(27018) }));
    // A late answer from before the conversion.
    await status(read(27018, { orderStatus: "sent", version: 3, stage: stage(27018) }));
    expect(await shown()).toBeNull();
    expect((await getDraft(db, localId))!.erpStage).toBeNull();

    // Old note deleted, the new number not there yet.
    await status(read(null, { orderStatus: "queued", version: 5, stage: stage(null, "awaiting_send") }));
    await merge({ status: "queued", version: 5, erpNumber: null });
    expect(await shown()).toBeNull();

    await merge({ status: "sent", version: 6, erpNumber: 27019 });
    await status(read(27019, { orderStatus: "sent", version: 6, stage: stage(27019, "in_review") }));
    expect(await shown()).toBe(27019);
  });

  it("an edit made on the site (sent -> queued with the same note) hides the number too", async () => {
    await merge({ status: "queued", version: 4 });
    expect(await shown()).toBeNull();
    await merge({ status: "queued", version: 5, erpNumber: null });
    expect(await shown()).toBeNull();
    await merge({ status: "sent", version: 6, erpNumber: 27019 });
    expect(await shown()).toBe(27019);
  });

  it("the server's null clears the number and the stage of the old note, even with no new stage", async () => {
    await status(read(null, { orderStatus: "unknown", version: 5 }));
    expect(await shown()).toBeNull();
    expect((await getDraft(db, localId))!.erpStage).toBeNull();
  });

  it("a refused edit leaves the old note in Sankhya, so its number returns", async () => {
    await noteErpReplacement(db, env, OWNER, { id: "s-1", status: "queued", version: 4, erpNumber: 27018 });
    await merge({ status: "sent", version: 5 });
    expect(await shown()).toBe(27018);
  });

  it("readOrderNumber never falls back to the number held before the read", async () => {
    const source = { fetchOrderStatuses: async () => [read(null, { orderStatus: "queued", version: 5 })] } as unknown as ReferenceSource;
    const sync = createSyncManager({ db, env, transport, source, ownerAccountId: OWNER, internetState: () => "online" });
    expect(await sync.readOrderNumber!(localId)).toBeNull();
    expect(await shown()).toBeNull();
  });
});
