import { fireEvent, render, screen } from "@testing-library/react-native";
import { Calendar, formatBr, monthCells, todayIso, toIso } from "./date-picker";

describe("date helpers", () => {
  it("formats civil days as dd/mm/aaaa and reads today on the device", () => {
    expect(formatBr("2026-09-05")).toBe("05/09/2026");
    expect(formatBr(null)).toBe("");
    // "Hoje" is the São Paulo day, whatever the device zone: 02:30Z is still 14/12, 03:00Z is 15/12.
    expect(todayIso(new Date("2026-12-15T02:30:00.000Z"))).toBe("2026-12-14");
    expect(todayIso(new Date("2026-12-15T03:00:00.000Z"))).toBe("2026-12-15");
    expect(toIso(2026, 0, 3)).toBe("2026-01-03");
  });

  it("pads the first week (weeks start on Sunday) and counts the days of the month", () => {
    const cells = monthCells(2026, 11); // dezembro de 2026 starts on a Tuesday, 31 days
    expect(cells.slice(0, 3)).toEqual([null, null, 1]);
    expect(cells.filter((cell) => cell !== null)).toHaveLength(31);
    expect(monthCells(2028, 1).filter((cell) => cell !== null)).toHaveLength(29); // leap year
  });
});

describe("Calendar", () => {
  it("shows the month in Portuguese, highlights today and the selected day, and navigates by month", async () => {
    const onPick = jest.fn();
    await render(<Calendar value="2026-12-20" today="2026-12-14" onPick={onPick} />);
    expect(screen.getByText("dezembro de 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "14 de dezembro de 2026, hoje" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "20 de dezembro de 2026", selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Próximo mês" }));
    expect(screen.getByText("janeiro de 2027")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
    await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
    expect(screen.getByText("novembro de 2026")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "5 de novembro de 2026" }));
    expect(onPick).toHaveBeenCalledWith("2026-11-05");
  });

  it("disables the days before the minimum and does not pick them", async () => {
    const onPick = jest.fn();
    await render(<Calendar value={null} min="2026-12-10" today="2026-12-14" onPick={onPick} />);
    const before = screen.getByRole("button", { name: "9 de dezembro de 2026", disabled: true });
    await fireEvent.press(before);
    expect(onPick).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "10 de dezembro de 2026" }));
    expect(onPick).toHaveBeenCalledWith("2026-12-10");
  });

  it("without a 'today' prop, highlights the São Paulo day of the clock (02:30Z = still 14/12)", async () => {
    jest.useFakeTimers({ now: new Date("2026-12-15T02:30:00.000Z"), doNotFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "performance", "hrtime"] });
    try {
      await render(<Calendar value={null} onPick={() => undefined} />);
      expect(screen.getByText("dezembro de 2026")).toBeTruthy();
      expect(screen.getByRole("button", { name: "14 de dezembro de 2026, hoje" })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("year rollover keeps the month names right", async () => {
    await render(<Calendar value="2026-01-15" today="2026-01-15" onPick={() => undefined} />);
    await fireEvent.press(screen.getByRole("button", { name: "Mês anterior" }));
    expect(screen.getByText("dezembro de 2025")).toBeTruthy();
  });
});
