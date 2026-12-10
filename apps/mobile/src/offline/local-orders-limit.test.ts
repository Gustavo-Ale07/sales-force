import { getCachedProduct, getDraft, getDraftItems, listProductGroupTree, readSellerDiscountLimits, type OfflineEnv, type OrderTransport, type SqlDatabase } from "@salesforce/mobile-db";
import { linesAboveLimit } from "../data/order-draft";
import { draftRecord, product } from "../test-doubles";
import { createLocalOrdersPort } from "./local-orders";

jest.mock("@salesforce/mobile-db", () => ({
  ...jest.requireActual("@salesforce/mobile-db"),
  getDraft: jest.fn(),
  getDraftItems: jest.fn(),
  getCachedProduct: jest.fn(),
  readSellerDiscountLimits: jest.fn(),
  listProductGroupTree: jest.fn(async () => null),
}));

const port = createLocalOrdersPort({ db: { query: async () => [] } as unknown as SqlDatabase, env: {} as OfflineEnv, transport: {} as OrderTransport, ownerAccountId: "acct-1", onChanged: () => undefined });

const item = {
  position: 1,
  productCode: 5,
  description: "Copo",
  unit: "UN",
  quantity: "1",
  discountPercent: "10",
  priceJson: JSON.stringify({ state: "priced", unitPrice: "10.00", tableCode: 1, versionId: 1 }),
  groupCode: null,
  groupName: null,
  ipiJson: null,
  maxDiscountPercent: "20",
};

beforeEach(() => {
  jest.mocked(getDraft).mockResolvedValue(draftRecord({ localId: "d1", ownerAccountId: "acct-1" }));
  jest.mocked(getDraftItems).mockResolvedValue([item] as never);
  jest.mocked(listProductGroupTree).mockResolvedValue(null);
});

describe("reopened local draft: the limit is today's cached rule, not the saved snapshot", () => {
  it("a rule lowered after the draft was saved puts the old line above the limit (offline)", async () => {
    jest.mocked(getCachedProduct).mockResolvedValue(product(5, { maxDiscountPercent: "50" }) as never);
    jest.mocked(readSellerDiscountLimits).mockResolvedValue({ sellerCode: 103, rules: [{ kind: "general", code: null, percent: "8" }] });
    const opened = await port.open("d1");
    expect(opened?.lines[0]?.maxDiscountPercent).toBe("8");
    expect(linesAboveLimit(opened?.lines ?? [])).toHaveLength(1);
  });

  it("a product no longer cached keeps the saved limit", async () => {
    jest.mocked(getCachedProduct).mockResolvedValue(null);
    jest.mocked(readSellerDiscountLimits).mockResolvedValue(null);
    const opened = await port.open("d1");
    expect(opened?.lines[0]?.maxDiscountPercent).toBe("20");
  });
});
