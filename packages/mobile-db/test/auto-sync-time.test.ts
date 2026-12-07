import { beforeEach, describe, expect, it } from "vitest";
import { createSyncManager, getMeta, migrations, runMigrations, TransportError, type OfflineEnv, type OrderTransport, type ReferenceSource, type SqlDatabase } from "../src/index";
import { confirm, REAL } from "./helpers";
import { openNodeDatabase } from "./node-sqlite-connection";

let clock = new Date("2026-12-04T19:27:00.000Z");
const env: OfflineEnv = { now: () => clock, newId: () => "id" };
let db: SqlDatabase;
let version: string | null;
let ordersDown: boolean;

const source = (): ReferenceSource =>
  ({
    fetchDatasetIdentity: async () => REAL,
    fetchCustomers: async () => [],
    fetchProducts: async () => [],
    fetchEntryConfiguration: async () => ({ negotiationTypes: [] }),
    fetchReferenceVersion: async () => version,
    fetchServerOrders: async () => {
      if (ordersDown) throw new TransportError("network", "down");
      return [];
    },
    fetchOrderStatuses: async () => [],
  }) as unknown as ReferenceSource;
const manager = () => createSyncManager({ db, env, transport: {} as OrderTransport, source: source(), ownerAccountId: "a", internetState: () => "online" });
const later = () => (clock = new Date(clock.getTime() + 39 * 60_000));

beforeEach(async () => {
  clock = new Date("2026-12-04T19:27:00.000Z");
  version = "v1";
  ordersDown = false;
  db = openNodeDatabase();
  await runMigrations(db, migrations);
  await confirm(db);
});

describe("time of the last successful sync with the automatic checks", () => {
  it("advances when orders and reference are confirmed, also with nothing to download, and is persisted", async () => {
    const sync = manager();
    await sync.sync("manual");
    later();
    expect(await sync.backgroundRefresh!({ orders: true, reference: true })).toBe(true);
    expect(sync.getStatus().lastSyncedAt).toBe("2026-12-04T20:06:00.000Z");
    expect(await getMeta(db, "sync.last_success_at")).toBe("2026-12-04T20:06:00.000Z");
    expect(sync.getStatus().phase).toBe("idle");
  });

  it("does not advance on a single-topic refresh, a push, a failed read or an unreadable marker", async () => {
    const sync = manager();
    await sync.sync("manual");
    const first = sync.getStatus().lastSyncedAt;
    later();
    await sync.backgroundRefresh!({ orders: true });
    await sync.backgroundRefresh!({ reference: true });
    await sync.sync("timer", { pull: false });
    ordersDown = true;
    await sync.backgroundRefresh!({ orders: true, reference: true });
    ordersDown = false;
    version = null;
    await sync.backgroundRefresh!({ orders: true, reference: true });
    expect(sync.getStatus().lastSyncedAt).toBe(first);
  });
});
