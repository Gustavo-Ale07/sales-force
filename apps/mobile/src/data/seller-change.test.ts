import { followBatch, undoableCodes, type SellerChangeBatch, type SellerChangePort } from "./seller-change";

const item = (customerCode: number, state: "pending" | "sent" | "refused" | "skipped", undoable = false) => ({
  customerCode,
  fromSellerCode: 1,
  toSellerCode: 2,
  state,
  updateId: null,
  reasonCode: null,
  reasonMessage: null,
  undoable,
});

const batch = (kind: "change" | "undo", items: ReturnType<typeof item>[]): SellerChangeBatch => ({
  batchId: "11111111-1111-4111-8111-111111111111",
  kind,
  items,
  total: items.length,
  sent: items.filter((entry) => entry.state === "sent").length,
  pending: items.filter((entry) => entry.state === "pending").length,
  refused: items.filter((entry) => entry.state === "refused").length,
  skipped: items.filter((entry) => entry.state === "skipped").length,
});

describe("seller change batch", () => {
  it("lists only the confirmed, undoable customers of a change", () => {
    const done = batch("change", [item(1, "sent", true), item(2, "sent", false), item(3, "refused"), item(4, "pending")]);
    expect(undoableCodes(done)).toEqual([1]);
    expect(undoableCodes(batch("undo", [item(1, "sent", true)]))).toEqual([]);
  });

  it("polls until the worker settles every customer", async () => {
    const answers = [batch("change", [item(1, "pending")]), batch("change", [item(1, "sent", true)])];
    const get = jest.fn(async () => answers.shift() as SellerChangeBatch);
    const port: SellerChangePort = { change: jest.fn(), get, undo: jest.fn() };
    const updates: number[] = [];
    const settled = await followBatch(port, batch("change", [item(1, "pending")]), { wait: async () => undefined, onUpdate: (next) => updates.push(next.pending) });
    expect(settled.sent).toBe(1);
    expect(get).toHaveBeenCalledTimes(2);
    expect(updates).toEqual([1, 0]);
  });

  it("stops after the poll limit while still pending", async () => {
    const pending = batch("change", [item(1, "pending")]);
    const get = jest.fn(async () => pending);
    const port: SellerChangePort = { change: jest.fn(), get, undo: jest.fn() };
    const result = await followBatch(port, pending, { wait: async () => undefined, maxPolls: 3 });
    expect(result.pending).toBe(1);
    expect(get).toHaveBeenCalledTimes(3);
  });
});
