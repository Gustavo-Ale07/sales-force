import { applyFieldFilters, countFieldFilters, decimalOf, EMPTY_FIELD_FILTER, type FieldDef } from "./field-filter";
import { cardCounts, cardMatches } from "./customer-cards";
import { passesDeviceFilters, needsDeviceFilter, DEFAULT_SALES_FILTERS, type SalesRow } from "../offline/sales";
import type { CustomerListItem } from "../data/ports";

interface Row {
  name: string;
  amount: string | null;
  day: string;
  kind: string;
}
const defs: FieldDef<Row>[] = [
  { key: "name", label: "Nome", type: "text", read: (r) => r.name },
  { key: "amount", label: "Valor", type: "number", read: (r) => r.amount },
  { key: "day", label: "Data", type: "date", read: (r) => r.day },
  { key: "kind", label: "Tipo", type: "category", read: (r) => r.kind },
];
const rows: Row[] = [
  { name: "Ação Ltda", amount: "1000.10", day: "2026-12-01T10:00:00Z", kind: "A" },
  { name: "Beta", amount: "1000.1", day: "2026-12-10T10:00:00Z", kind: "B" },
  { name: "Gama", amount: "99.99", day: "2026-11-30T10:00:00Z", kind: "A" },
  { name: "Delta", amount: null, day: "2026-12-12T10:00:00Z", kind: "B" },
];
const names = (list: Row[]) => list.map((r) => r.name);

describe("field filters", () => {
  it("parses decimals exactly, pt-BR or dot", () => {
    expect(decimalOf("1.234,50")).toBe(decimalOf("1234.5"));
    expect(decimalOf("abc")).toBeNull();
  });
  it("text contains ignores accents and case", () => {
    expect(names(applyFieldFilters(rows, defs, { conditions: { name: { text: "acao" } }, sort: null }))).toEqual(["Ação Ltda"]);
  });
  it("category matches any ticked value", () => {
    expect(names(applyFieldFilters(rows, defs, { conditions: { kind: { values: ["B"] } }, sort: null }))).toEqual(["Beta", "Delta"]);
  });
  it("number above, below and between, exact", () => {
    const run = (min?: string, max?: string) => names(applyFieldFilters(rows, defs, { conditions: { amount: { ...(min ? { min } : {}), ...(max ? { max } : {}) } }, sort: null }));
    expect(run("1000.10")).toEqual(["Ação Ltda", "Beta"]);
    expect(run(undefined, "99,99")).toEqual(["Gama"]);
    expect(run("100", "1000")).toEqual([]);
  });
  it("date from/to inclusive", () => {
    expect(names(applyFieldFilters(rows, defs, { conditions: { day: { from: "2026-12-01", to: "2026-12-10" } }, sort: null }))).toEqual(["Ação Ltda", "Beta"]);
  });
  it("sorts by field both ways, empty values last", () => {
    expect(names(applyFieldFilters(rows, defs, { conditions: {}, sort: { key: "amount", descending: true } }))).toEqual(["Ação Ltda", "Beta", "Gama", "Delta"]);
    expect(names(applyFieldFilters(rows, defs, { conditions: {}, sort: { key: "amount", descending: false } }))).toEqual(["Gama", "Ação Ltda", "Beta", "Delta"]);
    expect(countFieldFilters(EMPTY_FIELD_FILTER)).toBe(0);
  });
});

describe("customer cards (São Paulo days)", () => {
  const now = new Date("2026-12-15T15:00:00Z"); // Tuesday
  it("matches today, week, month, idle and never", () => {
    expect(cardMatches("today", "2026-12-15T12:00:00Z", now)).toBe(true);
    expect(cardMatches("today", "2026-12-14T12:00:00Z", now)).toBe(false);
    expect(cardMatches("week", "2026-12-14T12:00:00Z", now)).toBe(true); // Monday
    expect(cardMatches("week", "2026-12-13T12:00:00Z", now)).toBe(false); // Sunday
    expect(cardMatches("month", "2026-12-01T12:00:00Z", now)).toBe(true);
    expect(cardMatches("month", "2026-11-30T12:00:00Z", now)).toBe(false);
    expect(cardMatches("idle30", "2026-11-10T12:00:00Z", now)).toBe(true);
    expect(cardMatches("idle30", "2026-12-01T12:00:00Z", now)).toBe(false);
    expect(cardMatches("never", undefined, now)).toBe(true);
    expect(cardMatches("never", "2026-12-01T12:00:00Z", now)).toBe(false);
  });
  it("late-evening order counts as the same São Paulo day", () => {
    expect(cardMatches("today", "2026-12-16T01:30:00Z", now)).toBe(true);
  });
  it("counts per card", () => {
    const customers = [{ code: 1 }, { code: 2 }, { code: 3 }] as CustomerListItem[];
    const counts = cardCounts(customers, new Map([[1, "2026-12-15T12:00:00Z"], [2, "2026-10-01T12:00:00Z"]]), now);
    expect(counts).toEqual({ month: 1, week: 1, today: 1, idle30: 2, never: 1 });
  });
});

describe("sales device filters", () => {
  const draft = (over: Record<string, unknown>) => ({ draft: { topCode: null, erpNumber: 2511, erpStage: { stage: "invoiced", invoiceNumber: 77, nunota: 2511 }, serverSnapshot: null, sendState: null, ...over }, value: { amount: "10", partial: false } }) as unknown as SalesRow;
  it("order and invoice numbers", () => {
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, orderNumber: "251" }, null)).toBe(true);
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, orderNumber: "999" }, null)).toBe(false);
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, invoiceNumber: "77" }, null)).toBe(true);
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, invoiceNumber: "78" }, null)).toBe(false);
  });
  it("operation: only the chosen operations stay, one without an operation never does", () => {
    const filters = { group: "all" as const, ...DEFAULT_SALES_FILTERS, operations: [2309, 1010] };
    expect(needsDeviceFilter(filters)).toBe(true);
    expect(passesDeviceFilters(draft({ topCode: 2309 }), filters, null)).toBe(true);
    expect(passesDeviceFilters(draft({ topCode: 1001 }), filters, null)).toBe(false);
    expect(passesDeviceFilters(draft({ topCode: null }), filters, null)).toBe(false);
  });
  it("kind and Hoje preserved by default", () => {
    expect(needsDeviceFilter({ group: "all", ...DEFAULT_SALES_FILTERS })).toBe(false);
    expect(DEFAULT_SALES_FILTERS.period).toBe("today");
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, kind: "sale" }, null)).toBe(true);
    expect(passesDeviceFilters(draft({}), { group: "all", ...DEFAULT_SALES_FILTERS, kind: "quote" }, null)).toBe(false);
  });
});
