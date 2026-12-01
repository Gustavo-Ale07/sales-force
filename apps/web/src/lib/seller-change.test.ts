import { describe, expect, it } from "vitest";
import { batchPending, batchProblems, batchUndoable, MAX_SELLER_CHANGE_CUSTOMERS, selectionForCall, type SellerChangeBatch } from "./seller-change";

const item = (customerCode: number, state: "pending" | "sent" | "refused" | "skipped", undoable = false) => ({
  customerCode,
  fromSellerCode: 1,
  toSellerCode: 2,
  state,
  updateId: null,
  reasonCode: null,
  reasonMessage: state === "refused" ? "recusado" : null,
  undoable,
});

const batch = (items: ReturnType<typeof item>[], pending: number): SellerChangeBatch =>
  ({ batchId: "b", kind: "change", items, total: items.length, sent: 0, pending, refused: 0, skipped: 0 }) as SellerChangeBatch;

describe("seller change batch", () => {
  it("is pending only while the worker has customers left", () => {
    expect(batchPending(undefined)).toBe(false);
    expect(batchPending(batch([item(1, "pending")], 1))).toBe(true);
    expect(batchPending(batch([item(1, "sent")], 0))).toBe(false);
  });

  it("lists refused and skipped customers as problems and sent ones as undoable", () => {
    const b = batch([item(1, "sent", true), item(2, "refused"), item(3, "skipped")], 0);
    expect(batchProblems(b).map((i) => i.customerCode)).toEqual([2, 3]);
    expect(batchUndoable(b)).toEqual([1]);
  });

  it("caps and de-duplicates the selection", () => {
    expect(selectionForCall([3, 3, 4])).toEqual([3, 4]);
    expect(selectionForCall(Array.from({ length: 300 }, (_, i) => i + 1))).toHaveLength(MAX_SELLER_CHANGE_CUSTOMERS);
  });
});
