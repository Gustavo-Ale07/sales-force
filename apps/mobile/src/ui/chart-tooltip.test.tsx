import { StyleSheet, Text, View } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { ChartDismissArea, TOOLTIP_GAP, TOOLTIP_MARGIN, TipTarget, placeTooltip, useCloseOnOutsideTouch, type ChartInsight } from "./chart-tooltip";
import { rankedInsight, sellerSalesInsight } from "./management-insight";
import { dataColors } from "../theme";

const BOX = { width: 220, height: 80 };
const SCREEN = { width: 360, height: 640 };

describe("placeTooltip (pure)", () => {
  it("goes above the touched point, centered on it, never over it", () => {
    const placed = placeTooltip({ x: 180, y: 300 }, BOX, SCREEN);
    expect(placed.placement).toBe("above");
    expect(placed.top + BOX.height).toBeLessThanOrEqual(300 - TOOLTIP_GAP);
    expect(placed.left).toBe(180 - BOX.width / 2);
  });

  it("stays inside the screen at the left and right edges", () => {
    const left = placeTooltip({ x: 5, y: 300 }, BOX, SCREEN);
    expect(left.left).toBe(TOOLTIP_MARGIN);
    const right = placeTooltip({ x: 355, y: 300 }, BOX, SCREEN);
    expect(right.left + BOX.width).toBe(SCREEN.width - TOOLTIP_MARGIN);
  });

  it("goes below when there is no room above, still clear of the point", () => {
    const placed = placeTooltip({ x: 180, y: 40 }, BOX, SCREEN);
    expect(placed.placement).toBe("below");
    expect(placed.top).toBeGreaterThanOrEqual(40 + TOOLTIP_GAP);
    expect(placed.top + BOX.height).toBeLessThanOrEqual(SCREEN.height - TOOLTIP_MARGIN);
  });

  it("goes to the side when it fits neither above nor below, without covering the point", () => {
    const tight = { width: 360, height: 100 };
    const placed = placeTooltip({ x: 40, y: 50 }, BOX, tight);
    expect(placed.placement).toBe("right");
    expect(placed.left).toBeGreaterThanOrEqual(40 + TOOLTIP_GAP);
    expect(placed.left + BOX.width).toBeLessThanOrEqual(tight.width - TOOLTIP_MARGIN);
    expect(placed.top).toBeGreaterThanOrEqual(TOOLTIP_MARGIN);
    expect(placed.top + BOX.height).toBeLessThanOrEqual(tight.height - TOOLTIP_MARGIN);
    const onRight = placeTooltip({ x: 330, y: 50 }, BOX, tight);
    expect(onRight.placement).toBe("left");
    expect(onRight.left + BOX.width).toBeLessThanOrEqual(330 - TOOLTIP_GAP);
  });
});

const rows = [
  { name: "Ana", figures: { goal: "100.00", monthSales: "120.00" } },
  { name: "Beto", figures: { goal: "100.00", monthSales: "60.00" } },
  { name: "Caio", figures: { goal: "0.00", monthSales: "90.00" } },
] as unknown as Parameters<typeof sellerSalesInsight>[0];

describe("bar insight (value, % of the goal, position)", () => {
  it("builds value, goal, % of the goal and the position from the domain", () => {
    const insight = sellerSalesInsight(rows, 1)!;
    expect(insight.rows.map((row) => row.label)).toEqual(["Vendas", "Objetivo", "% do objetivo", "Posição"]);
    expect(insight.rows.find((row) => row.label === "% do objetivo")?.value).toBe("60,0%");
    expect(insight.rows.find((row) => row.label === "Posição")?.value).toBe("#3 de 3");
  });

  it("omits the goal rows when there is no usable goal", () => {
    const insight = sellerSalesInsight(rows, 2)!;
    expect(insight.rows.map((row) => row.label)).toEqual(["Vendas", "Posição"]);
    expect(insight.rows.find((row) => row.label === "Posição")?.value).toBe("#2 de 3");
  });
});

function Bar({ insight, label = "Barra de Beto" }: { insight: ChartInsight; label?: string }) {
  return (
    <TipTarget insight={insight} label={label}>
      {(open) => <Text>{open ? "destacada" : "normal"}</Text>}
    </TipTarget>
  );
}

const touch = { nativeEvent: { pageX: 180, pageY: 300 } };

describe("TipTarget (bars)", () => {
  it("shows the box on touch with value, % and position, highlights the bar and closes when touching outside", async () => {
    const insight = sellerSalesInsight(rows, 1)!;
    await render(<Bar insight={insight} />);
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Barra de Beto"), touch);
    expect(screen.getByTestId("chart-tooltip")).toBeTruthy();
    expect(screen.getByTestId("chart-tooltip-Vendas").props.children).toContain("60,00");
    expect(screen.getByTestId("chart-tooltip-% do objetivo").props.children).toBe("60,0%");
    expect(screen.getByTestId("chart-tooltip-Posição").props.children).toBe("#3 de 3");
    expect(screen.getByText("destacada")).toBeTruthy();
    expect(screen.getByLabelText("Barra de Beto").props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(screen.getByTestId("chart-tooltip-backdrop"));
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    expect(screen.getByText("normal")).toBeTruthy();
  });

  it("touching the box opens what makes the number up, and closes it", async () => {
    const onDetail = jest.fn();
    await render(<Bar insight={sellerSalesInsight(rows, 0, onDetail)!} label="Barra de Ana" />);
    await fireEvent.press(screen.getByLabelText("Barra de Ana"), touch);
    await fireEvent.press(screen.getByTestId("chart-tooltip"));
    expect(onDetail).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
  });

  it("a bar without detail has a box that is not touchable", async () => {
    await render(<Bar insight={rankedInsight("Beto", ["10.00", "20.00"], 0, { label: "Valor", value: "R$ 10,00" })} />);
    await fireEvent.press(screen.getByLabelText("Barra de Beto"), touch);
    expect(screen.getByTestId("chart-tooltip").props.accessibilityRole).toBe("text");
    expect(screen.getByTestId("chart-tooltip-Posição").props.children).toBe("#2 de 2");
  });

  it("styles the box white with a light shadow and a subtle border", async () => {
    await render(<Bar insight={rankedInsight("Beto", ["10.00"], 0, { label: "Valor", value: "R$ 10,00" })} />);
    await fireEvent.press(screen.getByLabelText("Barra de Beto"), touch);
    const style = StyleSheet.flatten(screen.getByTestId("chart-tooltip").props.style) as Record<string, unknown>;
    expect(style).toMatchObject({ backgroundColor: "#ffffff", borderWidth: 1, elevation: 4, shadowOpacity: expect.any(Number) });
  });
});

function Probe() {
  const { markInside } = useCloseOnOutsideTouch(true, () => closed());
  return <View testID="probe" onTouchStart={markInside} />;
}
const closed = jest.fn();

describe("ChartDismissArea", () => {
  it("closes on a touch outside the chart, not on one inside it", async () => {
    closed.mockClear();
    await render(
      <ChartDismissArea>
        <Probe />
      </ChartDismissArea>,
    );
    await fireEvent(screen.getByTestId("probe"), "touchStart");
    await fireEvent(screen.getByTestId("chart-dismiss-area"), "touchStart");
    expect(closed).not.toHaveBeenCalled();
    await fireEvent(screen.getByTestId("chart-dismiss-area"), "touchStart");
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

it("uses the situation colors for the difference tones", () => {
  expect(dataColors.good).not.toBe(dataColors.bad);
});
