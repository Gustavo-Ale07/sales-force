import { describe, expect, it } from "vitest";
import { isEmailAddress, mailtoUrlOf, whatsappNumberOf, whatsappUrlOf } from "./send-to-customer";

describe("whatsappNumberOf", () => {
  it("adds the country code to a number with DDD and keeps one that already has it", () => {
    expect(whatsappNumberOf("(11) 91234-5678")).toBe("5511912345678");
    expect(whatsappNumberOf("+55 11 91234-5678")).toBe("5511912345678");
    expect(whatsappNumberOf("1134567890")).toBe("551134567890");
  });
  it("refuses what cannot be a phone", () => {
    expect(whatsappNumberOf("")).toBeNull();
    expect(whatsappNumberOf("91234-5678")).toBeNull();
  });
});

describe("links", () => {
  it("validates the e-mail and encodes the message", () => {
    expect(isEmailAddress("a@b.com")).toBe(true);
    expect(isEmailAddress("a@b")).toBe(false);
    expect(whatsappUrlOf("5511912345678", "Olá x&y")).toBe("https://wa.me/5511912345678?text=Ol%C3%A1%20x%26y");
    expect(mailtoUrlOf(" a@b.com ", "Assunto", "corpo https://x/y?z=1")).toBe("mailto:a%40b.com?subject=Assunto&body=corpo%20https%3A%2F%2Fx%2Fy%3Fz%3D1");
  });
});
