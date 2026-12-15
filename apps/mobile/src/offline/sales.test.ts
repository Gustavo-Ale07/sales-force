import { DEFAULT_SALES_FILTERS, EMPTY_SALES_FILTERS, filterOf, parseLocalDate, periodRange } from "./sales";

const now = new Date("2026-09-30T18:30:00.000Z"); // 30/09/2026 15:30 in São Paulo (UTC−3), whatever the process zone
/** 00:00 of a São Paulo civil day, as an ISO instant. */
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d, 3)).toISOString();
/** An instant given in São Paulo wall-clock time. */
const sp = (y: number, m: number, d: number, h = 0, min = 0, s = 0, ms = 0) => new Date(Date.UTC(y, m - 1, d, h + 3, min, s, ms));

describe("periodRange (São Paulo days)", () => {
  it("has no bounds for 'all'", () => {
    expect(periodRange({ period: "all", customFrom: null, customTo: null }, now)).toEqual({});
  });

  it("covers today, the last 7 and the last 30 days including today, in local days", () => {
    expect(periodRange({ period: "today", customFrom: null, customTo: null }, now)).toEqual({ from: iso(2026, 9, 30), before: iso(2026, 10, 1) });
    expect(periodRange({ period: "7d", customFrom: null, customTo: null }, now)).toEqual({ from: iso(2026, 9, 24), before: iso(2026, 10, 1) });
    expect(periodRange({ period: "30d", customFrom: null, customTo: null }, now)).toEqual({ from: iso(2026, 9, 1), before: iso(2026, 10, 1) });
  });

  it("makes a custom range inclusive of its last day and ignores unreadable dates", () => {
    expect(periodRange({ period: "custom", customFrom: "2026-09-10", customTo: "2026-09-12" }, now)).toEqual({ from: iso(2026, 9, 10), before: iso(2026, 9, 13) });
    expect(periodRange({ period: "custom", customFrom: "2026-09-10", customTo: null }, now)).toEqual({ from: iso(2026, 9, 10) });
    expect(periodRange({ period: "custom", customFrom: "2026-13-40", customTo: "abc" }, now)).toEqual({});
    expect(periodRange({ period: "custom", customFrom: null, customTo: "2026-09-12" }, now)).toEqual({ before: iso(2026, 9, 13) });
  });

  it("'Escolher datas' with no date chosen applies Hoje (same as the site)", () => {
    expect(periodRange({ period: "custom", customFrom: null, customTo: null }, now)).toEqual({ from: iso(2026, 9, 30), before: iso(2026, 10, 1) });
  });

  it("'Hoje' follows São Paulo near midnight: 02:30Z is still 14/12, 03:00Z is already 15/12", () => {
    const today = { period: "today" as const, customFrom: null, customTo: null };
    expect(periodRange(today, new Date("2026-12-15T02:30:00.000Z"))).toEqual({ from: "2026-12-14T03:00:00.000Z", before: "2026-12-15T03:00:00.000Z" });
    expect(periodRange(today, new Date("2026-12-15T02:59:59.999Z"))).toEqual({ from: "2026-12-14T03:00:00.000Z", before: "2026-12-15T03:00:00.000Z" });
    expect(periodRange(today, new Date("2026-12-15T03:00:00.000Z"))).toEqual({ from: "2026-12-15T03:00:00.000Z", before: "2026-12-16T03:00:00.000Z" });
    // 7 days / 30 days and the empty custom range follow the same São Paulo day.
    expect(periodRange({ period: "7d", customFrom: null, customTo: null }, new Date("2026-12-15T02:30:00.000Z"))).toEqual({ from: "2026-12-08T03:00:00.000Z", before: "2026-12-15T03:00:00.000Z" });
    expect(periodRange({ period: "custom", customFrom: null, customTo: null }, new Date("2026-12-15T03:00:00.000Z"))).toEqual({ from: "2026-12-15T03:00:00.000Z", before: "2026-12-16T03:00:00.000Z" });
  });
});

describe("default period and inclusive custom range", () => {
  it("the screen default is today, the empty filter (customer ficha) stays whole-period, and 'countActive' is not affected here", () => {
    expect(DEFAULT_SALES_FILTERS.period).toBe("today");
    expect(EMPTY_SALES_FILTERS.period).toBe("all");
  });

  it("'today' filters exactly 00:00 of the day up to (excluding) 00:00 of the next", () => {
    const filter = filterOf("owner", { group: "all", ...DEFAULT_SALES_FILTERS }, "", sp(2026, 12, 14, 23, 59, 59), null);
    expect(filter.createdFrom).toBe(sp(2026, 12, 14).toISOString());
    expect(filter.createdBefore).toBe(sp(2026, 12, 15).toISOString());
  });

  it("a custom range includes the whole first and the whole last civil day", () => {
    const filter = filterOf("owner", { group: "all", ...EMPTY_SALES_FILTERS, period: "custom", customFrom: "2026-12-12", customTo: "2026-12-13" }, "", now, null);
    const from = Date.parse(filter.createdFrom ?? "");
    const before = Date.parse(filter.createdBefore ?? "");
    const inside = (date: Date) => date.getTime() >= from && date.getTime() < before;
    expect(inside(sp(2026, 12, 12, 0, 0, 0, 0))).toBe(true);
    expect(inside(sp(2026, 12, 13, 23, 59, 59, 999))).toBe(true);
    expect(inside(sp(2026, 12, 11, 23, 59, 59, 999))).toBe(false);
    expect(inside(sp(2026, 12, 14, 0, 0, 0, 0))).toBe(false);
  });
});

describe("parseLocalDate", () => {
  it("accepts only real calendar dates", () => {
    expect(parseLocalDate("2026-02-28")).not.toBeNull();
    expect(parseLocalDate("2026-02-30")).toBeNull();
    expect(parseLocalDate("30/09/2026")).toBeNull();
  });
});

describe("filterOf (product and date-field filters)", () => {
  const base = { group: "unsent" as const, ...EMPTY_SALES_FILTERS };
  it("maps the products (at most 20) and the match, and the date field only with a period", () => {
    const products = Array.from({ length: 25 }, (_, index) => ({ code: index + 1, name: `P${index + 1}` }));
    const filter = filterOf("owner", { ...base, products, productMatch: "all", period: "today", dateField: "updatedAt" }, "", now, null);
    expect(filter.productCodes).toHaveLength(20);
    expect(filter.productMatch).toBe("all");
    expect(filter.dateField).toBe("updatedAt");
    const noPeriod = filterOf("owner", { ...base, dateField: "updatedAt" }, "", now, null);
    expect(noPeriod.dateField).toBeUndefined();
    expect(noPeriod.productCodes).toBeUndefined();
  });

  it("'Todos' sends no group (no send-state filter); the others keep theirs, and the stage filter applies to 'Todos' and 'Enviados' (Situação is one field, owner 2026-12-09), never to 'Não enviados'", () => {
    expect("group" in filterOf("owner", { ...base, group: "all", stages: ["x"] }, "", now, null)).toBe(false);
    expect(filterOf("owner", { ...base, group: "all", stages: ["x"] }, "", now, null).erpStages).toEqual(["x"]);
    expect(filterOf("owner", { ...base, group: "unsent", stages: ["x"] }, "", now, null).erpStages).toBeUndefined();
    expect(filterOf("owner", { ...base, group: "unsent" }, "", now, null).group).toBe("unsent");
    expect(filterOf("owner", { ...base, group: "sent", stages: ["x"] }, "", now, null)).toMatchObject({ group: "sent", erpStages: ["x"] });
  });
});
