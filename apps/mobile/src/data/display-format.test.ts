import { formatCep, formatCount, formatDocument, formatPhone, titleCase } from "./display-format";

describe("display-format (same result as the site)", () => {
  it("title-cases a name the ERP stores in capitals and leaves mixed case alone", () => {
    expect(titleCase("DOCES DA VOVÓ LTDA")).toBe("Doces da Vovó LTDA");
    expect(titleCase("Padaria Central")).toBe("Padaria Central");
    expect(titleCase(null)).toBe("");
  });

  it("masks CNPJ and CPF and leaves anything else unchanged", () => {
    expect(formatDocument("12345678000190")).toBe("12.345.678/0001-90");
    expect(formatDocument("12345678901")).toBe("123.456.789-01");
    expect(formatDocument("ABC")).toBe("ABC");
    expect(formatDocument(null)).toBe("—");
  });
});

describe("display-format: counts, phone and CEP", () => {
  it("puts the pt-BR thousands separator in counts", () => {
    expect(formatCount(1637)).toBe("1.637");
    expect(formatCount(999)).toBe("999");
    expect(formatCount(1234567)).toBe("1.234.567");
  });

  it("formats phone and mobile, dropping the country code and a leading zero", () => {
    expect(formatPhone("16992873385")).toBe("(16) 99287-3385");
    expect(formatPhone("1633334444")).toBe("(16) 3333-4444");
    expect(formatPhone("+55 (16) 99287-3385")).toBe("(16) 99287-3385");
    expect(formatPhone("016992873385")).toBe("(16) 99287-3385");
    expect(formatPhone("123")).toBe("123");
    expect(formatPhone(null)).toBe("");
  });

  it("formats the CEP, restoring a lost leading zero", () => {
    expect(formatCep("04576020")).toBe("04576-020");
    expect(formatCep("04576-020")).toBe("04576-020");
    expect(formatCep("4576020")).toBe("04576-020");
    expect(formatCep("12")).toBe("12");
    expect(formatCep(null)).toBe("");
  });
});
