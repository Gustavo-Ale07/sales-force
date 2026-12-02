import { initialsOf } from "./account-labels";

describe("initialsOf", () => {
  it("uses the first letter of the first and last word", () => {
    expect(initialsOf("Ana Maria Ribeiro")).toBe("AR");
    expect(initialsOf("Ana")).toBe("A");
  });

  it("ignores punctuation and symbols: only letters become initials", () => {
    expect(initialsOf("Suporte (gerente)")).toBe("SG");
    expect(initialsOf("(gerente)")).toBe("G");
    expect(initialsOf("() -")).toBe("?");
    expect(initialsOf("")).toBe("?");
  });

  it("keeps accented letters", () => {
    expect(initialsOf("álvaro émerson")).toBe("ÁÉ");
  });
});
