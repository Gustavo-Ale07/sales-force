import { orderItem, product } from "../test-doubles";
import {
  applyDiscount,
  applyGroupDiscounts,
  describeIssue,
  discountProblemMessages,
  discountTextOf,
  groupKeyOf,
  groupOfLine,
  groupRowsOf,
  decrementLineQuantity,
  incrementLineQuantity,
  orderSignature,
  isLinePriceOrderable,
  lineAmountsOf,
  lineFromOrderItem,
  lineFromProduct,
  parseDiscountInput,
  parseQuantityInput,
  previewDraft,
  quantityProblemMessages,
  summarizeCart,
  toRequestItems,
  type EditorLine,
} from "./order-draft";

const line = (overrides: Partial<EditorLine> = {}): EditorLine => ({
  key: "k",
  productCode: 1,
  description: "Item",
  unit: "UN",
  quantityText: "1",
  discountText: "",
  price: { state: "priced", unitPrice: "10", tableCode: 5, versionId: 9 },
  ...overrides,
});

describe("parseQuantityInput", () => {
  it.each([
    ["2", "2"],
    ["2,5", "2.5"],
    ["0,0001", "0.0001"],
    ["2.5", "2.5"],
    ["0.2", "0.2"],
    ["1,2", "1.2"],
    ["0.0001", "0.0001"],
    [" 1,25 ", "1.25"],
  ])("accepts %s", (text, value) => {
    expect(parseQuantityInput(text)).toEqual({ ok: true, value });
  });

  it.each([
    ["", "empty"],
    ["  ", "empty"],
    ["abc", "not_a_decimal"],
    ["1.234,5", "not_a_decimal"],
    ["1,2,3", "not_a_decimal"],
    ["0", "not_positive"],
    ["1,00001", "too_many_decimals"],
    ["1.00001", "too_many_decimals"],
    ["-1", "negative"],
  ])("rejects %j as %s", (text, problem) => {
    expect(parseQuantityInput(text)).toEqual({ ok: false, problem });
  });

  it("has a pt-BR message for every problem", () => {
    for (const key of Object.keys(quantityProblemMessages)) {
      expect(quantityProblemMessages[key as keyof typeof quantityProblemMessages]).toEqual(expect.any(String));
    }
  });
});

describe("parseDiscountInput", () => {
  it.each([
    ["", "0"],
    ["  ", "0"],
    ["10", "10"],
    ["12,5", "12.5"],
    ["7,25%", "7.25"],
    ["7 %", "7"],
    ["99,99", "99.99"],
  ])("accepts %j as %s", (text, value) => {
    expect(parseDiscountInput(text)).toEqual({ ok: true, value });
  });

  it.each([
    ["12.5", "dot_separator"],
    ["abc", "not_a_decimal"],
    ["-1", "negative"],
    ["1,234", "too_many_decimals"],
    ["100", "out_of_range"],
  ])("rejects %j as %s", (text, problem) => {
    expect(parseDiscountInput(text)).toEqual({ ok: false, problem });
  });

  it("has a pt-BR message for every problem", () => {
    for (const key of Object.keys(discountProblemMessages)) {
      expect(discountProblemMessages[key as keyof typeof discountProblemMessages]).toEqual(expect.any(String));
    }
  });

  it("shows a stored percentage with a decimal comma and no discount as empty", () => {
    expect(discountTextOf("0")).toBe("");
    expect(discountTextOf("12.5")).toBe("12,5");
  });
});

describe("lineFromProduct", () => {
  it("starts a product line with quantity 1, no discount and the product's list price", () => {
    const built = lineFromProduct(
      product(1, { description: "Copo 200 ml", unit: "UN", listPrice: { state: "priced", unitPrice: "9.9", tableCode: 1, versionId: 2 } }),
      "k",
    );
    expect(built).toMatchObject({
      key: "k",
      productCode: 1,
      description: "Copo 200 ml",
      unit: "UN",
      quantityText: "1",
      discountText: "",
      price: { state: "priced", unitPrice: "9.9" },
    });
  });

  it("keeps the no-price reason", () => {
    const built = lineFromProduct(
      product(2, { listPrice: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_effective_version" } }),
      "k",
    );
    expect(built.price).toMatchObject({ state: "none", noPriceReason: "no_effective_version" });
  });

  it("carries the product's catalog group (known immediately, unlike a line reopened from a saved draft)", () => {
    const built = lineFromProduct(product(3, { groupCode: 30, groupName: "Balões" }), "k");
    expect(built.group).toEqual({ code: 30, name: "Balões" });
  });

  it("carries a null group as-is when the product has none", () => {
    const built = lineFromProduct(product(4, { groupCode: null, groupName: null }), "k");
    expect(built.group).toEqual({ code: null, name: null });
  });
});

describe("previewDraft (totals come from the domain, in decimal)", () => {
  it("multiplies without floating point error", () => {
    const preview = previewDraft([line({ quantityText: "3", price: { state: "priced", unitPrice: "0.1", tableCode: 5, versionId: 9 } })]);
    expect(preview.totals.estimatedTotal).toBe("0.30");
    expect(preview.valid).toBe(true);
  });

  it("sums lines and marks the total partial when a line has no price", () => {
    const preview = previewDraft([
      line({ key: "a", quantityText: "2", price: { state: "priced", unitPrice: "12.5", tableCode: 5, versionId: 9 } }),
      line({ key: "b", quantityText: "4", price: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_price_row" } }),
    ]);
    expect(preview.totals).toMatchObject({ estimatedTotal: "25.00", lineCount: 2, unpricedLineCount: 1, isPartial: true });
    expect(preview.lines[1]?.item?.estimatedLineTotal).toBeNull();
  });

  it("a Zona Franca TOP (ipiFree) estimates IPI zero, whatever the product reference", () => {
    const preview = previewDraft([line({ quantityText: "1", price: { state: "priced", unitPrice: "16.43", tableCode: 5, versionId: 9 }, ipi: { status: "rate", percentual: "9.75" } })], { ipiFree: true });
    expect(preview.ipi).toMatchObject({ ipiEstimated: "0.00", grandTotalEstimated: "16.43", isPartial: false });
  });

  it("counts an explicit zero price as priced, distinct from no price", () => {
    const preview = previewDraft([line({ price: { state: "zero", unitPrice: "0", tableCode: 5, versionId: 9 } })]);
    expect(preview.totals.unpricedLineCount).toBe(0);
  });

  it("is invalid while a quantity is invalid and leaves that line out of the total", () => {
    const preview = previewDraft([line({ quantityText: "x" }), line({ key: "b", quantityText: "2" })]);
    expect(preview.valid).toBe(false);
    expect(preview.lines[0]?.quantityProblem).toBe("not_a_decimal");
    expect(preview.totals.estimatedTotal).toBe("20.00");
  });
});

describe("discounts in the preview", () => {
  const priced = (key: string, discountText: string, unitPrice = "10", quantityText = "3") =>
    line({ key, discountText, quantityText, price: { state: "priced", unitPrice, tableCode: 5, versionId: 9 } });

  it("takes the percentage off the line and reports the subtotal and the discounts", () => {
    const preview = previewDraft([priced("a", "10"), priced("b", "")]);
    expect(preview.lines[0]?.item?.estimatedLineTotal).toBe("27.00");
    expect(preview.totals.estimatedTotal).toBe("57.00");
    expect(preview.discounts).toEqual({ listTotal: "60.00", discountTotal: "3.00", discountedLineCount: 1 });
  });

  it("rounds each line once, half-up", () => {
    // D-AK: unit discount 0.35 x 15% = 0.0525 -> 0.05; 3 x (0.35 - 0.05) = 0.90
    expect(previewDraft([priced("a", "15", "0.35")]).lines[0]?.item?.estimatedLineTotal).toBe("0.90");
  });

  it("flags an invalid discount on that line only and keeps it out of the sum", () => {
    const preview = previewDraft([priced("a", "abc"), priced("b", "10")]);
    expect(preview.valid).toBe(false);
    expect(preview.lines[0]).toMatchObject({ item: null, discountProblem: "not_a_decimal" });
    expect(preview.totals.estimatedTotal).toBe("27.00");
  });

  it("ignores a discount typed on a line without a price", () => {
    const preview = previewDraft([
      line({ discountText: "10", price: { state: "none", tableCode: 5, versionId: 9, noPriceReason: "no_price_row" } }),
    ]);
    expect(preview.valid).toBe(true);
    expect(preview.discounts.discountedLineCount).toBe(0);
  });
});

describe("lineAmountsOf", () => {
  it("reports the list subtotal, the amount discounted and the line total", () => {
    const preview = previewDraft([line({ quantityText: "3", discountText: "10", price: { state: "priced", unitPrice: "10", tableCode: 5, versionId: 9 } })]);
    expect(lineAmountsOf(preview.lines[0]!)).toEqual({ subtotal: "30.00", discountAmount: "3.00", lineTotal: "27.00" });
  });

  it("has no amounts for a line without a price", () => {
    const preview = previewDraft([line({ price: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_resolved_table" } })]);
    expect(lineAmountsOf(preview.lines[0]!)).toEqual({ subtotal: null, discountAmount: null, lineTotal: null });
  });

  it("has no amounts for a line with an invalid quantity", () => {
    const preview = previewDraft([line({ quantityText: "abc" })]);
    expect(lineAmountsOf(preview.lines[0]!)).toEqual({ subtotal: null, discountAmount: null, lineTotal: null });
  });
});

describe("request items", () => {
  it("send product, quantity and discount only, never a price", () => {
    expect(
      toRequestItems([
        line({ productCode: 7, quantityText: "1,5", discountText: "12,5" }),
        line({ key: "b", productCode: 8, discountText: "0" }),
        line({ key: "c", quantityText: "" }),
      ]),
    ).toEqual([
      { productCode: 7, quantity: "1.5", discountPercent: "12.5" },
      { productCode: 8, quantity: "1" },
    ]);
  });

  it("never sends a discount on a line without a price", () => {
    expect(
      toRequestItems([line({ discountText: "10", price: { state: "none", tableCode: 5, versionId: 9, noPriceReason: "no_price_row" } })]),
    ).toEqual([{ productCode: 1, quantity: "1" }]);
  });
});

describe("isLinePriceOrderable", () => {
  const config = (allowDraftWithoutPrice: boolean, orderable: boolean) => ({
    sales: { orderBehavior: { allowDraftWithoutPrice } },
    products: { productWithoutPrice: { orderable } },
  });

  it("always allows priced lines", () => {
    expect(isLinePriceOrderable("priced", config(false, false))).toBe(true);
  });

  it("a line without price (or zero) is never orderable, whatever the legacy configuration says (owner 2026-11-13)", () => {
    expect(isLinePriceOrderable("none", config(true, true))).toBe(false);
    expect(isLinePriceOrderable("none", config(false, true))).toBe(false);
    expect(isLinePriceOrderable("zero", config(true, true))).toBe(false);
  });
});

describe("describeIssue", () => {
  it("names the item (1-based) and uses a pt-BR message", () => {
    expect(describeIssue({ path: "items[2]", code: "product_not_sellable" })).toBe("Item 3: Produto indisponível para venda.");
  });

  it("explains a product that lost its mobility or its price (server 400 validation_failed on send)", () => {
    expect(describeIssue({ path: "items[0]", code: "product_without_mobility" })).toBe("Item 1: Produto sem mobilidade");
    expect(describeIssue({ path: "items[3]", code: "product_without_price" })).toBe("Item 4: Produto sem preço");
  });

  it("uses the exact server texts for the four send-block reasons (owner 2026-11-13)", () => {
    expect(describeIssue({ path: "items[0]", code: "product_unavailable" })).toBe("Item 1: Produto indisponível");
    expect(describeIssue({ path: "items[1]", code: "product_inactive" })).toBe("Item 2: Produto inativo");
  });

  it("falls back to the server message, then a generic one, for unknown codes", () => {
    expect(describeIssue({ path: "notes", code: "novo_codigo", message: "Texto do servidor" })).toBe("Texto do servidor");
    expect(describeIssue({ path: "notes", code: "novo_codigo" })).toBe("Dado inválido.");
  });
});

describe("incrementLineQuantity", () => {
  it("adds one unit to a valid quantity, in decimal", () => {
    expect(incrementLineQuantity(line({ quantityText: "2" })).quantityText).toBe("3");
  });

  it("steps a fractional line by 0,2 (never a forced +1)", () => {
    expect(incrementLineQuantity(line({ quantityText: "2,5" })).quantityText).toBe("2,7");
    expect(incrementLineQuantity(line({ quantityText: "0,2" })).quantityText).toBe("0,4");
    expect(incrementLineQuantity(line({ quantityText: "1,2" })).quantityText).toBe("1,4");
    expect(incrementLineQuantity(line({ quantityText: "0,0001" })).quantityText).toBe("0,2001");
  });

  it("treats an invalid quantity as zero before adding", () => {
    expect(incrementLineQuantity(line({ quantityText: "abc" })).quantityText).toBe("1");
  });

  it("does not change any other field of the line", () => {
    const original = line({ quantityText: "1", discountText: "10" });
    expect(incrementLineQuantity(original)).toMatchObject({ ...original, quantityText: "2" });
  });
});

describe("applyDiscount (mass and group/subset apply share this iteration)", () => {
  it("sets the discount text on every matching, priced line and counts how many changed", () => {
    const lines = [
      line({ key: "a", discountText: "" }),
      line({ key: "b", discountText: "5" }),
      line({ key: "c", price: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_price_row" } }),
    ];
    const result = applyDiscount(lines, "10", () => true);
    expect(result.applied).toBe(2);
    expect(result.lines.map((l) => l.discountText)).toEqual(["10", "10", ""]);
  });

  it("only touches lines the matcher selects (group/subset apply)", () => {
    const lines = [line({ key: "a" }), line({ key: "b" }), line({ key: "c" })];
    const selected = new Set(["a", "c"]);
    const result = applyDiscount(lines, "20", (l) => selected.has(l.key));
    expect(result.applied).toBe(2);
    expect(result.lines.find((l) => l.key === "a")?.discountText).toBe("20");
    expect(result.lines.find((l) => l.key === "b")?.discountText).toBe("");
    expect(result.lines.find((l) => l.key === "c")?.discountText).toBe("20");
  });

  it("never discounts a line without a price even when it matches", () => {
    const lines = [line({ key: "a", price: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_resolved_table" } })];
    const result = applyDiscount(lines, "10", () => true);
    expect(result.applied).toBe(0);
    expect(result.lines[0]?.discountText).toBe("");
  });

  it("removes discounts on the matched lines when applied with an empty text", () => {
    const lines = [line({ key: "a", discountText: "15" }), line({ key: "b", discountText: "15" })];
    const result = applyDiscount(lines, "", (l) => l.key === "a");
    expect(result.applied).toBe(1);
    expect(result.lines.find((l) => l.key === "a")?.discountText).toBe("");
    expect(result.lines.find((l) => l.key === "b")?.discountText).toBe("15");
  });
});

describe("lineFromOrderItem (loading a saved draft for editing)", () => {
  it("carries the product, quantity, discount and price of a priced line", () => {
    const built = lineFromOrderItem(
      orderItem({ productCode: 9, productDescription: "Vela", unit: "CX", quantity: "2.5", discountPercent: "7.5", unitListPrice: "4", priceTableCode: 2, priceVersionId: 3 }),
      "k",
    );
    expect(built).toEqual({
      key: "k",
      productCode: 9,
      description: "Vela",
      unit: "CX",
      quantityText: "2,5",
      discountText: "7,5",
      price: { state: "priced", unitPrice: "4", tableCode: 2, versionId: 3 },
      ipi: { status: "unavailable" },
    });
  });

  it("shows no discount for a stored '0' percentage", () => {
    const built = lineFromOrderItem(orderItem({ discountPercent: "0" }), "k");
    expect(built.discountText).toBe("");
  });

  it("treats a line without a price as 'none', never fabricating a value", () => {
    const built = lineFromOrderItem(
      orderItem({ priceState: "none", unitListPrice: null, priceTableCode: null, priceVersionId: null }),
      "k",
    );
    expect(built.price).toEqual({ state: "none", tableCode: null, versionId: null, noPriceReason: "no_price_row" });
  });

  it("does not know the catalog group (a saved order item does not carry it; the group sheet looks it up)", () => {
    const built = lineFromOrderItem(orderItem(), "k");
    expect(built.group).toBeUndefined();
  });
});

describe("catalog-group discount (MOB-4a): buckets cart lines by product groupCode/groupName, mirrors apps/web's GroupDiscountDialog", () => {
  const balloon = (key: string, overrides: Partial<EditorLine> = {}) =>
    line({ key, group: { code: 30, name: "Balões" }, ...overrides });
  const candle = (key: string, overrides: Partial<EditorLine> = {}) =>
    line({ key, group: { code: 40, name: "Velas" }, ...overrides });

  describe("groupKeyOf", () => {
    it("keys a known group by its code", () => {
      expect(groupKeyOf({ code: 30, name: "Balões" })).toBe("30");
    });

    it("keys a product with no group under a distinct constant, never null itself", () => {
      expect(groupKeyOf({ code: null, name: null })).toBe("none");
    });

    it("keys an unknown (not yet looked up) group as null", () => {
      expect(groupKeyOf(undefined)).toBeNull();
    });
  });

  describe("groupOfLine", () => {
    it("uses the line's own group when it already knows it", () => {
      const l = balloon("a");
      expect(groupOfLine(l, new Map())).toEqual({ code: 30, name: "Balões" });
    });

    it("falls back to the lookup map for a line that does not know its group yet", () => {
      const l = line({ key: "a" }); // group undefined, as from lineFromOrderItem
      const lookup = new Map([[l.productCode, { code: 40, name: "Velas" }]]);
      expect(groupOfLine(l, lookup)).toEqual({ code: 40, name: "Velas" });
    });

    it("stays undefined when neither the line nor the lookup knows the group", () => {
      const l = line({ key: "a" });
      expect(groupOfLine(l, new Map())).toBeUndefined();
    });
  });

  describe("groupRowsOf", () => {
    it("buckets lines by group, counting how many cart lines are in each, sorted by name (pt-BR)", () => {
      const rows = groupRowsOf([balloon("a"), candle("b"), balloon("c")], new Map());
      expect(rows).toEqual([
        { key: "30", name: "Balões", count: 2 },
        { key: "40", name: "Velas", count: 1 },
      ]);
    });

    it("gives a product with no group its own row, labelled distinctly", () => {
      const rows = groupRowsOf([line({ key: "a", group: { code: null, name: null } })], new Map());
      expect(rows).toEqual([{ key: "none", name: "Sem grupo", count: 1 }]);
    });

    it("falls back to a generic label when a known group code has no name", () => {
      const rows = groupRowsOf([line({ key: "a", group: { code: 50, name: null } })], new Map());
      expect(rows).toEqual([{ key: "50", name: "Grupo 50", count: 1 }]);
    });

    it("excludes lines whose group is still unknown (loading, or lookup failed) instead of guessing", () => {
      const rows = groupRowsOf([line({ key: "a" }), balloon("b")], new Map());
      expect(rows).toEqual([{ key: "30", name: "Balões", count: 1 }]);
    });

    it("resolves an unknown line's group from the lookup map (reopened-draft case)", () => {
      const l = line({ key: "a", productCode: 9 });
      const lookup = new Map([[9, { code: 40, name: "Velas" }]]);
      expect(groupRowsOf([l], lookup)).toEqual([{ key: "40", name: "Velas", count: 1 }]);
    });
  });

  describe("applyGroupDiscounts (one percentage per group, in one action)", () => {
    it("applies a different percentage per group, leaving an unmentioned group untouched", () => {
      const lines = [balloon("a"), balloon("b"), candle("c")];
      const result = applyGroupDiscounts(lines, [{ key: "30", discountText: "10" }], (l) => groupKeyOf(l.group));
      expect(result.applied).toBe(2);
      expect(result.lines.find((l) => l.key === "a")?.discountText).toBe("10");
      expect(result.lines.find((l) => l.key === "b")?.discountText).toBe("10");
      expect(result.lines.find((l) => l.key === "c")?.discountText).toBe("");
    });

    it("applies every listed group's percentage in one call", () => {
      const lines = [balloon("a"), candle("b")];
      const result = applyGroupDiscounts(
        lines,
        [
          { key: "30", discountText: "10" },
          { key: "40", discountText: "20" },
        ],
        (l) => groupKeyOf(l.group),
      );
      expect(result.applied).toBe(2);
      expect(result.lines.find((l) => l.key === "a")?.discountText).toBe("10");
      expect(result.lines.find((l) => l.key === "b")?.discountText).toBe("20");
    });

    it("never discounts a line without a price even when its group is listed (P-09)", () => {
      const lines = [
        balloon("a", { price: { state: "none", tableCode: null, versionId: null, noPriceReason: "no_price_row" } }),
      ];
      const result = applyGroupDiscounts(lines, [{ key: "30", discountText: "10" }], (l) => groupKeyOf(l.group));
      expect(result.applied).toBe(0);
      expect(result.lines[0]?.discountText).toBe("");
    });
  });
});

describe("quantity change preserves the line's discount (discount and quantity are independent fields)", () => {
  it("changing quantityText never touches discountText", () => {
    const original = line({ quantityText: "1", discountText: "12,5" });
    const changed = { ...original, quantityText: "5" };
    expect(changed.discountText).toBe("12,5");
    expect(previewDraft([changed]).lines[0]?.item?.discountPercent).toBe("12.5");
  });
});

describe("summarizeCart", () => {
  it("adds the valid quantities per unit without mixing units and counts invalid lines apart", () => {
    const lines = [
      line({ key: "a", quantityText: "2,5", unit: "UN" }),
      line({ key: "b", productCode: 2, quantityText: "1,5", unit: "UN" }),
      line({ key: "c", productCode: 3, quantityText: "3", unit: "KG" }),
      line({ key: "d", productCode: 4, quantityText: "", unit: "UN" }),
    ];
    const summary = summarizeCart(lines, previewDraft(lines).lines);
    expect(summary.lineCount).toBe(4);
    expect(summary.invalidLineCount).toBe(1);
    expect(summary.quantities).toEqual([
      { unit: "UN", quantity: "4" },
      { unit: "KG", quantity: "3" },
    ]);
  });

  it("is empty for an empty cart", () => {
    expect(summarizeCart([], [])).toEqual({ lineCount: 0, quantities: [], invalidLineCount: 0 });
  });
});

describe("decrementLineQuantity", () => {
  it("removes the line when one unit (or less) is left", () => {
    expect(decrementLineQuantity(line({ quantityText: "1" }))).toEqual({ kind: "remove" });
    expect(decrementLineQuantity(line({ quantityText: "0,2" }))).toEqual({ kind: "remove" });
    expect(decrementLineQuantity(line({ quantityText: "0,0001" }))).toEqual({ kind: "remove" });
  });

  it("steps a fractional quantity down by 0,2, also above one", () => {
    expect(decrementLineQuantity(line({ quantityText: "2,5" }))).toEqual({ kind: "set", quantityText: "2,3" });
    expect(decrementLineQuantity(line({ quantityText: "1,2" }))).toEqual({ kind: "set", quantityText: "1" });
    expect(decrementLineQuantity(line({ quantityText: "0,5" }))).toEqual({ kind: "set", quantityText: "0,3" });
    expect(decrementLineQuantity(line({ quantityText: "1,0001" }))).toEqual({ kind: "set", quantityText: "0,8001" });
  });

  it("subtracts one unit from a whole quantity", () => {
    expect(decrementLineQuantity(line({ quantityText: "3" }))).toEqual({ kind: "set", quantityText: "2" });
    expect(decrementLineQuantity(line({ quantityText: "10" }))).toEqual({ kind: "set", quantityText: "9" });
  });

  it("does not guess for an invalid text (edited in the cart instead)", () => {
    expect(decrementLineQuantity(line({ quantityText: "abc" }))).toBeNull();
  });
});

describe("orderSignature", () => {
  it("is equal for the same editable content and changes with any edit", () => {
    const base = [line({ productCode: 1, quantityText: "2" })];
    const same = [line({ productCode: 1, quantityText: "2 ", key: "other" })];
    expect(orderSignature(10, same)).toBe(orderSignature(10, base));
    expect(orderSignature(10, [line({ productCode: 1, quantityText: "3" })])).not.toBe(orderSignature(10, base));
    expect(orderSignature(10, [line({ productCode: 1, quantityText: "2", discountText: "5" })])).not.toBe(orderSignature(10, base));
    expect(orderSignature(11, base)).not.toBe(orderSignature(10, base));
    expect(orderSignature(10, base, { topCode: 1001 })).not.toBe(orderSignature(10, base, { topCode: 1000 }));
  });
});
