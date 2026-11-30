import { describe, expect, it } from "vitest";
import { stripControlChars } from "./public-share";

describe("stripControlChars", () => {
  it("removes control characters and keeps line breaks, tabs and accents", () => {
    expect(stripControlChars("a\u0000b\u0007c\u001Bd\u007Fe\u0085f")).toBe("abcdef");
    expect(stripControlChars("linha 1\nlinha\t2\r\nção")).toBe("linha 1\nlinha\t2\r\nção");
  });
});
