import { beforeEach, describe, expect, it } from "vitest";
import { countDraftsByGroup, migrations, queryDrafts, runMigrations, saveOrderDraft, SENT_STATUSES, UNSENT_STATUSES, type DraftStatus, type OfflineEnv, type SqlDatabase } from "../src/index";
import { REAL } from "./helpers";
import { confirm } from "./helpers";
import { openNodeDatabase } from "./node-sqlite-connection";

const OWNER = "acct-1";
let db: SqlDatabase;
let clock: number;
let seq: number;
const env: OfflineEnv = { now: () => new Date(clock), newId: () => `id-${String(++seq).padStart(4, "0")}` };

async function draft(customerCode: number, customerName: string, status: DraftStatus, extra: { at?: string; owner?: string; remoteNumber?: number; sankhyaNumber?: number; sentToSankhya?: boolean } = {}): Promise<string> {
  clock = Date.parse(extra.at ?? "2026-09-30T12:00:00.000Z");
  const id = await saveOrderDraft(db, env, {
    ownerAccountId: extra.owner ?? OWNER,
    customerCode,
    customerName,
    negotiationTypeCode: null,
    notes: null,
    items: [{ productCode: 1, description: "P", unit: "UN", quantity: "1", discountPercent: "0", priceJson: "{}", groupCode: null, groupName: null }],
    loadedDataset: REAL,
  });
  await db.execute("UPDATE local_order_draft SET status = ?, remote_draft_number = ?, erp_number = ?, remote_id = ?, send_state = ? WHERE local_id = ?", [
    status,
    extra.remoteNumber ?? null,
    extra.sankhyaNumber ?? null,
    extra.remoteNumber === undefined ? null : `r-${id}`,
    extra.sentToSankhya === true || (status === "synced" && extra.sentToSankhya !== false) ? "submitted" : null,
    id,
  ]);
  return id;
}

beforeEach(async () => {
  db = openNodeDatabase();
  await runMigrations(db, migrations);
  await confirm(db);
  clock = Date.parse("2026-09-30T12:00:00.000Z");
  seq = 0;
});

const page = { limit: 25, offset: 0 };

describe("queryDrafts — grouping", () => {
  it("puts every non-synced status in 'unsent' and only synced in 'sent'", () => {
    expect([...UNSENT_STATUSES].sort()).toEqual(["conflict", "local_only", "needs_review", "pending_sync", "sync_error", "syncing"]);
    expect([...SENT_STATUSES]).toEqual(["synced"]);
  });

  it("filters by group and counts both groups for the same other filters", async () => {
    await draft(1, "Ana", "pending_sync");
    await draft(2, "Bia", "sync_error");
    await draft(3, "Caio", "conflict");
    await draft(4, "Dora", "synced", { remoteNumber: 10 });
    const unsent = await queryDrafts(db, { ownerAccountId: OWNER, group: "unsent" }, page);
    expect(unsent.total).toBe(3);
    expect(unsent.rows.map((r) => r.customerName).sort()).toEqual(["Ana", "Bia", "Caio"]);
    const sent = await queryDrafts(db, { ownerAccountId: OWNER, group: "sent" }, page);
    expect(sent.rows.map((r) => r.customerName)).toEqual(["Dora"]);
    expect(await countDraftsByGroup(db, { ownerAccountId: OWNER })).toEqual({ unsent: 3, sent: 1 });
    expect(await countDraftsByGroup(db, { ownerAccountId: OWNER, customerCode: 4 })).toEqual({ unsent: 0, sent: 1 });
  });

  it("a saved order the Force backend already holds as a draft (synced, never submitted) stays unsent: it never went to Sankhya", async () => {
    await draft(1, "Ana", "synced", { remoteNumber: 11, sentToSankhya: false });
    await draft(2, "Bia", "synced", { remoteNumber: 12 });
    expect((await queryDrafts(db, { ownerAccountId: OWNER, group: "unsent" }, page)).rows.map((r) => r.customerName)).toEqual(["Ana"]);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, group: "sent" }, page)).rows.map((r) => r.customerName)).toEqual(["Bia"]);
    expect(await countDraftsByGroup(db, { ownerAccountId: OWNER })).toEqual({ unsent: 1, sent: 1 });
  });

  it("never returns another account's drafts", async () => {
    await draft(1, "Ana", "pending_sync", { owner: "acct-2" });
    expect((await queryDrafts(db, { ownerAccountId: OWNER }, page)).total).toBe(0);
  });
});

describe("queryDrafts — filters", () => {
  it("filters by exact status, customer and created-at range (local creation date)", async () => {
    await draft(1, "Ana", "pending_sync", { at: "2026-09-01T10:00:00.000Z" });
    await draft(1, "Ana", "sync_error", { at: "2026-09-20T10:00:00.000Z" });
    await draft(2, "Bia", "sync_error", { at: "2026-09-29T10:00:00.000Z" });
    expect((await queryDrafts(db, { ownerAccountId: OWNER, statuses: ["sync_error"] }, page)).total).toBe(2);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, customerCode: 1 }, page)).total).toBe(2);
    const ranged = await queryDrafts(db, { ownerAccountId: OWNER, createdFrom: "2026-09-15T00:00:00.000Z", createdBefore: "2026-09-29T00:00:00.000Z" }, page);
    expect(ranged.rows.map((r) => r.customerName)).toEqual(["Ana"]);
  });

  it("combines filters (group + status + customer)", async () => {
    await draft(1, "Ana", "sync_error");
    await draft(1, "Ana", "pending_sync");
    await draft(2, "Bia", "sync_error");
    const r = await queryDrafts(db, { ownerAccountId: OWNER, group: "unsent", statuses: ["sync_error"], customerCode: 1 }, page);
    expect(r.total).toBe(1);
  });
});

describe("queryDrafts — product filter and period field", () => {
  async function withItems(id: string, items: [number, string][]): Promise<void> {
    await db.execute("DELETE FROM local_order_item WHERE draft_local_id = ?", [id]);
    let position = 0;
    for (const [code, description] of items) {
      await db.execute(
        "INSERT INTO local_order_item (draft_local_id, position, product_code, description, unit, quantity, discount_percent, price_json) VALUES (?, ?, ?, ?, 'UN', '1', '0', '{}')",
        [id, position++, code, description],
      );
    }
  }

  it("filters by product codes (any / all) and by product text", async () => {
    const a = await draft(1, "Ana", "pending_sync");
    const b = await draft(2, "Bia", "pending_sync");
    await withItems(a, [[10, "Tinta Azul"], [20, "Rolo"]]);
    await withItems(b, [[20, "Rolo"]]);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, productCodes: [10, 20] }, page)).total).toBe(2);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, productCodes: [10, 20], productMatch: "all" }, page)).rows.map((r) => r.customerName)).toEqual(["Ana"]);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, productSearch: "azul" }, page)).rows.map((r) => r.customerName)).toEqual(["Ana"]);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, productSearch: "20" }, page)).total).toBe(2);
    expect((await countDraftsByGroup(db, { ownerAccountId: OWNER, productCodes: [10] })).unsent).toBe(1);
  });

  it("the period applies to the creation date by default and to the update date on request", async () => {
    const id = await draft(1, "Ana", "pending_sync", { at: "2026-09-01T10:00:00.000Z" });
    await db.execute("UPDATE local_order_draft SET updated_at = ? WHERE local_id = ?", ["2026-09-20T10:00:00.000Z", id]);
    const range = { createdFrom: "2026-09-15T00:00:00.000Z", createdBefore: "2026-09-29T00:00:00.000Z" };
    expect((await queryDrafts(db, { ownerAccountId: OWNER, ...range }, page)).total).toBe(0);
    expect((await queryDrafts(db, { ownerAccountId: OWNER, ...range, dateField: "updatedAt" }, page)).total).toBe(1);
  });
});

describe("queryDrafts — text search", () => {
  it("matches customer name (case-insensitive), customer code and Sankhya order number (never the internal Force number); never fuzzy", async () => {
    await draft(101, "Padaria Central", "synced", { remoteNumber: 7, sankhyaNumber: 42 });
    await draft(202, "Mercado Sul", "pending_sync");
    const by = async (text: string) => (await queryDrafts(db, { ownerAccountId: OWNER, text }, page)).rows.map((r) => r.customerName);
    expect(await by("padaria")).toEqual(["Padaria Central"]);
    expect(await by("202")).toEqual(["Mercado Sul"]);
    expect(await by("42")).toEqual(["Padaria Central"]);
    expect(await by("7")).toEqual([]);
    expect(await by("zzz")).toEqual([]);
    expect(await by("Pa%")).toEqual([]);
  });

  it("matches a local id prefix", async () => {
    const id = await draft(1, "Ana", "pending_sync");
    expect((await queryDrafts(db, { ownerAccountId: OWNER, text: id.slice(0, 6) }, page)).total).toBe(1);
  });
});

describe("queryDrafts — paging and order", () => {
  it("orders by last update (newest first) and pages without losing rows", async () => {
    for (let i = 1; i <= 7; i += 1) await draft(i, `Cliente ${i}`, "pending_sync", { at: `2026-09-${String(10 + i).padStart(2, "0")}T10:00:00.000Z` });
    const first = await queryDrafts(db, { ownerAccountId: OWNER }, { limit: 3, offset: 0 });
    const second = await queryDrafts(db, { ownerAccountId: OWNER }, { limit: 3, offset: 3 });
    const third = await queryDrafts(db, { ownerAccountId: OWNER }, { limit: 3, offset: 6 });
    expect(first.total).toBe(7);
    expect([...first.rows, ...second.rows, ...third.rows].map((r) => r.customerCode)).toEqual([7, 6, 5, 4, 3, 2, 1]);
  });
});

describe("queryDrafts — sort", () => {
  async function stage(id: string, erpStage: string | null): Promise<void> {
    await db.execute("UPDATE local_order_draft SET erp_stage = ? WHERE local_id = ?", [erpStage, id]);
  }
  const names = async (sort: Parameters<typeof queryDrafts>[3]) => (await queryDrafts(db, { ownerAccountId: OWNER }, page, sort)).rows.map((r) => r.customerName);

  it("sorts by Sankhya number with orders without a number last, in both directions", async () => {
    await draft(1, "Ana", "synced", { remoteNumber: 1, sankhyaNumber: 300, at: "2026-09-30T10:00:00.000Z" });
    await draft(2, "Bia", "pending_sync", { at: "2026-09-30T11:00:00.000Z" });
    await draft(3, "Caio", "synced", { remoteNumber: 3, sankhyaNumber: 100, at: "2026-09-30T12:00:00.000Z" });
    expect(await names({ field: "nunota", descending: false })).toEqual(["Caio", "Ana", "Bia"]);
    expect(await names({ field: "nunota", descending: true })).toEqual(["Ana", "Caio", "Bia"]);
  });

  it("sorts by customer name ignoring case", async () => {
    await draft(1, "bia", "pending_sync");
    await draft(2, "Ana", "pending_sync");
    await draft(3, "Caio", "pending_sync");
    expect(await names({ field: "customer", descending: false })).toEqual(["Ana", "bia", "Caio"]);
    expect(await names({ field: "customer", descending: true })).toEqual(["Caio", "bia", "Ana"]);
  });

  it("sorts by creation and by update date", async () => {
    const a = await draft(1, "Ana", "pending_sync", { at: "2026-09-01T10:00:00.000Z" });
    await draft(2, "Bia", "pending_sync", { at: "2026-09-02T10:00:00.000Z" });
    await db.execute("UPDATE local_order_draft SET updated_at = ? WHERE local_id = ?", ["2026-10-01T10:00:00.000Z", a]);
    expect(await names({ field: "createdAt", descending: false })).toEqual(["Ana", "Bia"]);
    expect(await names({ field: "createdAt", descending: true })).toEqual(["Bia", "Ana"]);
    expect(await names({ field: "updatedAt", descending: true })).toEqual(["Ana", "Bia"]);
    expect(await names(undefined)).toEqual(["Ana", "Bia"]);
  });

  it("sorts by the Sankhya flow (not alphabetically) and keeps orders without a stage last", async () => {
    const a = await draft(1, "Ana", "synced", { remoteNumber: 1 });
    const b = await draft(2, "Bia", "synced", { remoteNumber: 2 });
    const c = await draft(3, "Caio", "synced", { remoteNumber: 3 });
    await draft(4, "Dora", "pending_sync");
    await stage(a, "invoiced");
    await stage(b, "received");
    await stage(c, "financial_check");
    expect(await names({ field: "stage", descending: false })).toEqual(["Bia", "Caio", "Ana", "Dora"]);
    expect(await names({ field: "stage", descending: true })).toEqual(["Ana", "Caio", "Bia", "Dora"]);
  });
});
