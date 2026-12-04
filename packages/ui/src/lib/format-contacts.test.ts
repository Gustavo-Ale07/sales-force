import { describe, expect, it } from "vitest";
import { formatCep, formatInteger, formatPhone } from "./format";

describe("formatPhone", () => {
  it("formats mobile and landline with the area code", () => {
    expect(formatPhone("16992873385")).toBe("(16) 99287-3385");
    expect(formatPhone("(16) 3333-4444")).toBe("(16) 3333-4444");
    expect(formatPhone("1633334444")).toBe("(16) 3333-4444");
  });
  it("drops the country code and handles numbers without area code", () => {
    expect(formatPhone("+55 16 99287-3385")).toBe("(16) 99287-3385");
    expect(formatPhone("33334444")).toBe("3333-4444");
    expect(formatPhone("992873385")).toBe("99287-3385");
  });
  it("leaves unknown shapes as typed and uses the fallback for empty values", () => {
    expect(formatPhone("ramal 12")).toBe("ramal 12");
    expect(formatPhone(null)).toBe("—");
    expect(formatPhone("  ")).toBe("—");
  });
});

describe("formatCep", () => {
  it("formats eight digits", () => {
    expect(formatCep("04576020")).toBe("04576-020");
    expect(formatCep("04576-020")).toBe("04576-020");
  });
  it("leaves other shapes alone", () => {
    expect(formatCep("0457")).toBe("0457");
    expect(formatCep(null)).toBe("—");
  });
});

describe("formatInteger", () => {
  it("uses the pt-BR thousands separator", () => {
    expect(formatInteger(1637)).toBe("1.637");
    expect(formatInteger(999)).toBe("999");
    expect(formatInteger(1234567)).toBe("1.234.567");
    expect(formatInteger(null)).toBe("—");
  });
});
