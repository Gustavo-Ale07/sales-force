import { StyleSheet } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ChartDismissArea } from "./chart-tooltip";
import { EvolutionChart, axisStep, evolutionInsight, groupedInteger, monthIndexAt, type Evolution } from "./evolution-chart";
import { moneyText } from "./goals-screen";
import { dataColors } from "../theme";

const empty = { current: null, previous: null, goal: null };
const evolution: Evolution = {
  year: 2026,
  previousYear: 2025,
  months: [
    { month: 1, current: "120000.00", previous: "90000.00", goal: "100000.00" },
    { month: 2, current: "80000.00", previous: "70000.00", goal: "100000.00" },
    { month: 3, current: "100000.00", previous: null, goal: "100000.00" },
    { month: 4, current: "50000.00", previous: null, goal: null },
    ...Array.from({ length: 8 }, (_, index) => ({ month: index + 5, ...empty })),
  ],
};
const textOf = (id: string) => screen.getByTestId(`chart-tooltip-${id}`);
const color = (id: string) => (StyleSheet.flatten(textOf(id).props.style) as { color: string }).color;

describe("EvolutionChart", () => {
  it("shows month, value, goal and a GREEN difference above the goal", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    await fireEvent.press(screen.getByTestId("evolution-column-1"));
    expect(screen.getByText("Janeiro de 2026")).toBeTruthy();
    expect(textOf("2026").props.children).toBe(moneyText("120000.00"));
    expect(textOf("Objetivo").props.children).toBe(moneyText("100000.00"));
    expect(textOf("Diferença").props.children).toBe("+20,0%");
    expect(color("Diferença")).toBe(dataColors.good);
  });

  it("shows a RED difference below the goal and a neutral one when equal", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    await fireEvent.press(screen.getByTestId("evolution-column-2"));
    expect(textOf("Diferença").props.children).toBe("-20,0%");
    expect(color("Diferença")).toBe(dataColors.bad);
    await fireEvent.press(screen.getByTestId("evolution-column-3"));
    expect(textOf("Diferença").props.children).toBe("0,0%");
    expect(color("Diferença")).not.toBe(dataColors.good);
    expect(color("Diferença")).not.toBe(dataColors.bad);
  });

  it("without a goal omits the goal and the difference", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    await fireEvent.press(screen.getByTestId("evolution-column-4"));
    expect(textOf("2026")).toBeTruthy();
    expect(screen.queryByTestId("chart-tooltip-Objetivo")).toBeNull();
    expect(screen.queryByTestId("chart-tooltip-Diferença")).toBeNull();
  });

  it("the touch area is the whole column of the month, from top to bottom", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    const column = StyleSheet.flatten(screen.getByTestId("evolution-column-2").props.style) as { height: number; width: number };
    expect(column.height).toBeGreaterThanOrEqual(200);
    expect(column.width).toBeGreaterThan(20);
    // a month with no figures at all says nothing
    await fireEvent.press(screen.getByTestId("evolution-column-8"));
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
  });

  it("dragging sideways changes the month and does not count as a tap on the first one", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    const step = (320 - 44 - 18) / 11;
    await fireEvent(screen.getByTestId("evolution-column-1"), "touchStart", { nativeEvent: { locationX: 5, locationY: 100 } });
    await fireEvent(screen.getByTestId("evolution-touch"), "touchMove", { nativeEvent: { locationX: 5 + step, locationY: 100 } });
    expect(screen.getByText("Fevereiro de 2026")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("evolution-column-1"));
    expect(screen.getByText("Fevereiro de 2026")).toBeTruthy();
    expect(monthIndexAt(44 + step * 2.4, 320)).toBe(2);
    expect(monthIndexAt(-100, 320)).toBe(0);
    expect(monthIndexAt(1000, 320)).toBe(11);
  });

  it("the legend turns each series on and off and can always turn it back on", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    const goal = screen.getByLabelText("Série Objetivo");
    expect(goal.props.accessibilityState).toMatchObject({ selected: true });
    expect(StyleSheet.flatten(goal.props.style)).toMatchObject({ minHeight: 44 });
    await fireEvent.press(screen.getByTestId("evolution-column-1"));
    await fireEvent.press(goal);
    expect(screen.getByLabelText("Série Objetivo").props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByTestId("chart-tooltip-Objetivo")).toBeNull();
    expect(screen.queryByTestId("chart-tooltip-Diferença")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Série 2026"));
    await fireEvent.press(screen.getByLabelText("Série 2025"));
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Série 2026"));
    await fireEvent.press(screen.getByLabelText("Série Objetivo"));
    await fireEvent.press(screen.getByTestId("evolution-column-1"));
    expect(textOf("Diferença")).toBeTruthy();
  });

  it("touching outside closes the box; touching the chart does not", async () => {
    await render(
      <ChartDismissArea>
        <EvolutionChart evolution={evolution} name="Adriana" />
      </ChartDismissArea>,
    );
    await fireEvent.press(screen.getByTestId("evolution-column-1"));
    await fireEvent(screen.getByTestId("evolution-touch"), "touchStart");
    await fireEvent(screen.getByTestId("chart-dismiss-area"), "touchStart");
    expect(screen.getByTestId("chart-tooltip")).toBeTruthy();
    await fireEvent(screen.getByTestId("chart-dismiss-area"), "touchStart");
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
  });

  it("touching the box opens what makes the month up (and a month without sales has none)", async () => {
    const onOpenMonth = jest.fn();
    await render(<EvolutionChart evolution={evolution} name="Adriana" onOpenMonth={onOpenMonth} />);
    await fireEvent.press(screen.getByTestId("evolution-column-2"));
    await fireEvent.press(screen.getByTestId("chart-tooltip"));
    expect(onOpenMonth).toHaveBeenCalledWith(2);
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    expect(evolutionInsight({ ...evolution, months: evolution.months.map((entry) => (entry.month === 1 ? { ...entry, current: null } : entry)) }, 0, { current: true, previous: true, goal: true }, true, onOpenMonth)?.onDetail).toBeUndefined();
  });

  it("labels columns and legend for the screen reader, in pt-BR", async () => {
    await render(<EvolutionChart evolution={evolution} name="Adriana" />);
    expect(screen.getByLabelText(/^Janeiro de 2026: 2026 R\$/)).toBeTruthy();
    expect(screen.getByLabelText("Maio de 2026: sem dados")).toBeTruthy();
    expect(screen.getByLabelText("Série 2025")).toBeTruthy();
  });

  it("axis helpers", () => {
    expect(axisStep(0)).toBe(1000);
    expect(axisStep(120000)).toBe(50000);
    expect(groupedInteger(1234)).toBe("1.234");
  });
});
