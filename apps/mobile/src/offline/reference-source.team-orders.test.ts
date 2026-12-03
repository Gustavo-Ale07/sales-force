import type { ApiClient } from "../data/api";
import { createReferenceSource, sourceForRole } from "./reference-source";

const ok = { ok: true, status: 200 } as Response;

type Query = { mine?: string; from?: string; dateField?: string; sort?: string; page: number; pageSize: number };

const item = (id: string, sellerCode: number, over: Record<string, unknown> = {}) => ({
  id,
  version: 1,
  status: "sent",
  erpNumber: 900,
  erpDelivery: null,
  sellerCode,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-02T10:00:00.000Z",
  ...over,
});

/** Owner 2026-12-03: a manager's device reads the own orders (whole) plus the team's recent ones (bounded). */
describe("fetchTeamOrders (manager's device)", () => {
  it("reads the own orders and the team's last 30 days by update, merges them by id and carries the seller", async () => {
    const asked: Query[] = [];
    const api = {
      GET: async (_path: string, init: { params: { query: Query } }) => {
        asked.push(init.params.query);
        const mine = init.params.query.mine === "true";
        return { data: { items: mine ? [item("own", 55), item("shared", 55)] : [item("shared", 55), item("t1", 103), item("t2", 107)], page: 1, pageSize: 100, total: mine ? 2 : 3 }, response: ok };
      },
    } as unknown as ApiClient;
    const now = Date.parse("2026-12-03T15:00:00.000Z");
    const result = await createReferenceSource(api, { now: () => now }).fetchTeamOrders!();
    expect(asked.find((q) => q.mine === "true")).toBeDefined();
    const team = asked.find((q) => q.mine === undefined)!;
    expect(team).toMatchObject({ from: "2026-11-03", dateField: "updatedAt", sort: "-updatedAt" });
    expect(result.map((o) => o.id).sort()).toEqual(["own", "shared", "t1", "t2"]);
    expect(result.find((o) => o.id === "t2")?.sellerCode).toBe(107);
  });

  it("stops the team read at 500 orders, newest first, and keeps every own order", async () => {
    let teamPages = 0;
    const api = {
      GET: async (_path: string, init: { params: { query: Query } }) => {
        const q = init.params.query;
        if (q.mine === "true") return { data: { items: [item("own", 55)], page: 1, pageSize: 100, total: 1 }, response: ok };
        teamPages += 1;
        const items = Array.from({ length: 100 }, (_, i) => item(`t-${q.page}-${i}`, 103));
        return { data: { items, page: q.page, pageSize: 100, total: 5000 }, response: ok };
      },
    } as unknown as ApiClient;
    const result = await createReferenceSource(api).fetchTeamOrders!();
    expect(teamPages).toBe(5);
    expect(result).toHaveLength(501);
    expect(result.some((o) => o.id === "own")).toBe(true);
  });

  it("the seller's own read is unchanged: only mine=true, no team query", async () => {
    const asked: Query[] = [];
    const api = {
      GET: async (_path: string, init: { params: { query: Query } }) => {
        asked.push(init.params.query);
        return { data: { items: [item("own", 55)], page: 1, pageSize: 100, total: 1 }, response: ok };
      },
    } as unknown as ApiClient;
    await createReferenceSource(api).fetchServerOrders!();
    expect(asked).toHaveLength(1);
    expect(asked[0]?.mine).toBe("true");
    expect(asked[0]?.from).toBeUndefined();
  });
});

describe("sourceForRole", () => {
  const source = createReferenceSource({} as ApiClient);
  it("a manager syncs the team orders; a seller (and every other profile) keeps its own", () => {
    expect(sourceForRole("manager", source).fetchServerOrders).toBe(source.fetchTeamOrders);
    expect(sourceForRole("seller", source).fetchServerOrders).toBe(source.fetchServerOrders);
    expect(sourceForRole("admin", source)).toBe(source);
  });
});
