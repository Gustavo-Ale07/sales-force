import { getMeta, type SqlDatabase } from "@salesforce/mobile-db";
import { isIpiFreeTopRules } from "@salesforce/domain";
import { draftRecord } from "../test-doubles";
import type { EditorLine } from "../data/order-draft";
import { previewDraft } from "../data/order-draft";
import { orderDocumentOf } from "./order-pdf";
import { cachedIpiFree, saleValue } from "./sales";

jest.mock("@salesforce/mobile-db", () => ({
  ...jest.requireActual("@salesforce/mobile-db"),
  getMeta: jest.fn(),
}));

const read = getMeta as jest.MockedFunction<typeof getMeta>;

// Rules as the device stored them from the reference sync (Sankhya's own columns), no TOP name anywhere.
const RULES = [
  { code: 2209, hasIpi: false, addsIpiToTotal: false, priceBase: "P", bonus: false, quote: null, sharedDifal: false, alwaysRequiresRelease: true },
  { code: 1001, hasIpi: true, addsIpiToTotal: true, priceBase: "P", bonus: false, quote: null, sharedDifal: true, alwaysRequiresRelease: true },
];
const cachedConfiguration = JSON.stringify({ sales: { orderTops: { rules: RULES } } });

const line = (): EditorLine => ({
  key: "k1",
  productCode: 2001,
  description: "Cabo",
  unit: "RL",
  quantityText: "10",
  discountText: "",
  price: { state: "priced", unitPrice: "10", tableCode: 5, versionId: 9 },
  ipi: { status: "rate", percentual: "5" },
});

describe("TOP rules stored on the device drive the IPI offline (owner 2026-12-01)", () => {
  const db = {} as SqlDatabase;
  const draft = draftRecord({ status: "pending_sync" });

  it("the new-order estimate: the rule of the no-IPI TOP gives IPI zero, the other TOP keeps the IPI", () => {
    const zero = previewDraft([line()], { ipiFree: isIpiFreeTopRules(RULES, 2209) });
    const normal = previewDraft([line()], { ipiFree: isIpiFreeTopRules(RULES, 1001) });
    expect(zero.ipi.ipiEstimated).toBe("0.00");
    expect(zero.ipi.grandTotalEstimated).toBe("100.00");
    expect(normal.ipi.ipiEstimated).toBe("5.00");
    expect(normal.ipi.grandTotalEstimated).toBe("105.00");
  });

  it("reads the rules from the configuration stored on the device, with no network", async () => {
    read.mockResolvedValue(cachedConfiguration);
    expect(await cachedIpiFree(db, 2209)).toBe(true);
    expect(await cachedIpiFree(db, 1001)).toBe(false);
    expect(await cachedIpiFree(db, 777)).toBe(false);
    expect(await cachedIpiFree(db, null)).toBe(false);
  });

  it("no stored configuration (or without rules) keeps the current estimate", async () => {
    read.mockResolvedValue(null);
    expect(await cachedIpiFree(db, 2209)).toBe(false);
    read.mockResolvedValue(JSON.stringify({ sales: { orderTops: {} } }));
    expect(await cachedIpiFree(db, 2209)).toBe(false);
  });

  it("the unsynced orders list and the PDF show the same value, without IPI for the no-IPI TOP", () => {
    expect(saleValue(draft, [line()], true).amount).toBe("100.00");
    expect(saleValue(draft, [line()], false).amount).toBe("105.00");
    const pdf = orderDocumentOf(draft, [line()], { ipiFree: true });
    expect(pdf.ipi?.ipiEstimated).toBe("0.00");
    expect(pdf.ipi?.grandTotalEstimated).toBe("100.00");
    expect(pdf.items[0]?.ipiPercent).toBeNull();
    const withIpi = orderDocumentOf(draft, [line()], { ipiFree: false });
    expect(withIpi.ipi?.grandTotalEstimated).toBe("105.00");
    expect(withIpi.items[0]?.ipiPercent).toBe("5");
  });
});
