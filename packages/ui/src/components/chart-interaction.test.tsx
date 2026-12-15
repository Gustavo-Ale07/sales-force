import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BarTip, ChartLegendToggle, nextRovingIndex, useRoving, useSeriesToggle, useTipActive } from "./chart-interaction";
import { ChartTipCard, formatSignedPercent, placeTip } from "./chart-tooltip";

const content = {
  title: "Março",
  rows: [
    { label: "Vendas", value: "R$ 12.345,67" },
    { label: "Objetivo", value: "R$ 10.000,00" },
    { label: "Diferença", value: "+23,5%", tone: "positive" as const, trend: "up" as const },
  ],
};

describe("placeTip", () => {
  const viewport = { width: 1000, height: 600 };
  it("goes to the right of the anchor when it fits", () => {
    expect(placeTip({ x: 100, y: 300 }, { width: 160, height: 80 }, viewport)).toEqual({ left: 114, top: 260, side: "right" });
  });
  it("turns to the left near the right edge and stays inside the window", () => {
    const placed = placeTip({ x: 950, y: 300 }, { width: 160, height: 80 }, viewport);
    expect(placed.side).toBe("left");
    expect(placed.left + 160).toBeLessThanOrEqual(950);
  });
  it("is kept inside the window vertically", () => {
    expect(placeTip({ x: 100, y: 2 }, { width: 160, height: 80 }, viewport).top).toBe(8);
    expect(placeTip({ x: 100, y: 599 }, { width: 160, height: 80 }, viewport).top).toBe(512);
  });
});

describe("formatSignedPercent", () => {
  it("signs the figure in pt-BR", () => {
    expect(formatSignedPercent("12.3")).toBe("+12,3%");
    expect(formatSignedPercent("-3.3")).toBe("−3,3%");
    expect(formatSignedPercent("0.0")).toBe("0,0%");
  });
});

describe("nextRovingIndex", () => {
  it("moves with the arrows, clamps at the ends and ignores other keys", () => {
    expect(nextRovingIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextRovingIndex("ArrowRight", 2, 3)).toBe(2);
    expect(nextRovingIndex("ArrowLeft", 0, 3)).toBe(0);
    expect(nextRovingIndex("ArrowLeft", 2, 3)).toBe(1);
    expect(nextRovingIndex("Home", 2, 3)).toBe(0);
    expect(nextRovingIndex("End", 0, 3)).toBe(2);
    expect(nextRovingIndex("a", 0, 3)).toBeNull();
    expect(nextRovingIndex("ArrowRight", 0, 0)).toBeNull();
  });
});

describe("ChartTipCard", () => {
  it("shows the title and the label/value rows with the colour and the arrow of the difference", () => {
    render(<ChartTipCard {...content} />);
    expect(screen.getByText("Março")).toBeInTheDocument();
    expect(screen.getByText("R$ 12.345,67")).toHaveClass("tabular-nums");
    expect(screen.getByText("+23,5%")).toHaveClass("text-ok");
  });
});

function Bars() {
  return (
    <>
      <BarTip content={content} focusable label="Março">
        <Probe />
      </BarTip>
      <button type="button">fora</button>
    </>
  );
}
function Probe() {
  return <span data-testid="probe">{useTipActive() ? "ligada" : "desligada"}</span>;
}

describe("BarTip", () => {
  it("shows the box on hover with the figures, highlights the bar, and hides it on leave", async () => {
    render(<Bars />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await userEvent.hover(screen.getByLabelText("Março"));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Março");
    expect(tip).toHaveTextContent("R$ 12.345,67");
    expect(tip).toHaveClass("pointer-events-none");
    expect(screen.getByTestId("probe")).toHaveTextContent("ligada");
    await userEvent.unhover(screen.getByLabelText("Março"));
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(screen.getByTestId("probe")).toHaveTextContent("desligada");
  });

  it("shows the box on keyboard focus, hides it with Escape and when the focus leaves", async () => {
    render(<Bars />);
    await userEvent.tab();
    expect(screen.getByLabelText("Março")).toHaveFocus();
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    expect(screen.getByRole("tooltip")).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("renders only its children without content", () => {
    render(
      <BarTip content={null}>
        <span>pura</span>
      </BarTip>,
    );
    expect(screen.getByText("pura")).toBeInTheDocument();
  });
});

function Legend() {
  const series = useSeriesToggle<"a" | "b">();
  return (
    <>
      {(["a", "b"] as const).map((key) => (
        <ChartLegendToggle key={key} pressed={series.isOn(key)} onPressedChange={() => series.toggle(key)} swatch={<i />}>
          {`Série ${key}`}
        </ChartLegendToggle>
      ))}
      <output>{(["a", "b"] as const).filter(series.isOn).join(",")}</output>
    </>
  );
}

describe("ChartLegendToggle", () => {
  it("switches a series off and on with aria-pressed, striking the text through, even when all are off", async () => {
    render(<Legend />);
    const a = screen.getByRole("button", { name: "Série a" });
    expect(a).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(a);
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(a).toHaveClass("line-through");
    await userEvent.click(screen.getByRole("button", { name: "Série b" }));
    expect(screen.getByRole("status")).toHaveTextContent("");
    await userEvent.click(a);
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent("a");
  });
});

function Months() {
  const item = useRoving(3);
  return (
    <>
      {["jan", "fev", "mar"].map((name, index) => (
        <button key={name} type="button" {...item(index)}>
          {name}
        </button>
      ))}
    </>
  );
}

describe("useRoving", () => {
  it("is one tab stop and the arrow keys move between the items", async () => {
    render(<Months />);
    await userEvent.tab();
    expect(screen.getByText("jan")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}{ArrowRight}");
    expect(screen.getByText("mar")).toHaveFocus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByText("mar")).toHaveFocus();
    await userEvent.keyboard("{Home}");
    expect(screen.getByText("jan")).toHaveFocus();
    expect(screen.getByText("fev")).toHaveAttribute("tabindex", "-1");
  });
});
