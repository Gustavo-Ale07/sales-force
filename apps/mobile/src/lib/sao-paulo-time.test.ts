import { addCivilDays, civilDateInSaoPaulo, formatCivilBr, parseCivilDate, startOfNextSaoPauloDay, startOfSaoPauloDay, todayInSaoPaulo } from "./sao-paulo-time";

describe("São Paulo civil time (fixed UTC−3, independent of the process zone)", () => {
  it("02:30Z is still 14/12 in São Paulo and 03:00Z is already 15/12", () => {
    expect(civilDateInSaoPaulo(new Date("2026-12-15T02:30:00.000Z"))).toBe("2026-12-14");
    expect(civilDateInSaoPaulo(new Date("2026-12-15T02:59:59.999Z"))).toBe("2026-12-14");
    expect(civilDateInSaoPaulo(new Date("2026-12-15T03:00:00.000Z"))).toBe("2026-12-15");
    expect(todayInSaoPaulo(() => new Date("2026-01-01T02:59:00.000Z"))).toBe("2025-12-31");
  });

  it("a day starts at 00:00 -03:00 and ends exclusive at the next one; first and last millisecond are inside", () => {
    const start = startOfSaoPauloDay("2026-12-15");
    const next = startOfNextSaoPauloDay("2026-12-15");
    expect(start?.toISOString()).toBe("2026-12-15T03:00:00.000Z");
    expect(next?.toISOString()).toBe("2026-12-16T03:00:00.000Z");
    expect(civilDateInSaoPaulo(start as Date)).toBe("2026-12-15");
    expect(civilDateInSaoPaulo(new Date((next as Date).getTime() - 1))).toBe("2026-12-15");
  });

  it("adds civil days across month and year boundaries and rejects unreal dates", () => {
    expect(addCivilDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addCivilDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addCivilDays("2026-12-15", -29)).toBe("2026-11-16");
    expect(parseCivilDate("2026-02-30")).toBeNull();
    expect(startOfSaoPauloDay("abc")).toBeNull();
    expect(formatCivilBr("2026-09-05")).toBe("05/09/2026");
    expect(formatCivilBr(null)).toBe("");
  });
});
