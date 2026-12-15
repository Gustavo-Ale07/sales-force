import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { barTip, differenceRow, positionText } from "./chart-tips";
import { EvolutionChart } from "./evolution-chart";
import { MovementChart } from "./movement-chart";
import { RankBar, SplitBar } from "./pieces";
import { BarTip } from "@salesforce/ui";

afterEach(cleanup);

const months = (over: Record<number, Partial<{ current: string | null; previous: string | null; goal: string | null }>> = {}) =>
  Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    current: "12000.00" as string | null,
    previous: "9000.00" as string | null,
    goal: "10000.00" as string | null,
    ...over[index + 1],
  }));

const evolution = (over = {}) => ({ year: 2026, previousYear: 2025, months: months(over) });

const column = (month: number) => document.querySelector(`[data-month="${month}"]`) as HTMLElement;

describe("EvolutionChart", () => {
  it("shows month, sales, goal and a green difference when above the goal", async () => {
    render(<EvolutionChart evolution={evolution()} name="Bruno" />);
    await userEvent.hover(column(3));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Março");
    expect(tip).toHaveTextContent("Vendas R$ 12.000,00");
    expect(tip).toHaveTextContent("Objetivo R$ 10.000,00");
    expect(tip).toHaveTextContent("Diferença +20,0%");
    expect(within(tip).getByText("+20,0%")).toHaveClass("text-ok");
    expect(tip).toHaveClass("pointer-events-none");
  });

  it("shows a red difference below the goal and a neutral one when equal", async () => {
    render(<EvolutionChart evolution={evolution({ 4: { current: "8000.00" }, 6: { current: "10000.00" } })} name="Bruno" />);
    await userEvent.hover(column(4));
    expect(within(screen.getByRole("tooltip")).getByText("−20,0%")).toHaveClass("text-danger");
    await userEvent.hover(column(6));
    const equal = within(screen.getByRole("tooltip")).getByText("0,0%");
    expect(equal).not.toHaveClass("text-ok");
    expect(equal).not.toHaveClass("text-danger");
  });

  it("omits goal and difference for a month without a goal", async () => {
    render(<EvolutionChart evolution={evolution({ 5: { goal: null } })} name="Bruno" />);
    await userEvent.hover(column(5));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Vendas R$ 12.000,00");
    expect(tip).not.toHaveTextContent("Objetivo");
    expect(tip).not.toHaveTextContent("Diferença");
  });

  it("draws the guide line and the larger ringed point for the hovered month, and removes them on leave", async () => {
    render(<EvolutionChart evolution={evolution()} name="Bruno" />);
    expect(screen.queryByTestId("guide")).not.toBeInTheDocument();
    await userEvent.hover(column(7));
    expect(screen.getByTestId("guide")).toBeInTheDocument();
    const point = screen.getByTestId("active-point");
    const radii = [...point.querySelectorAll("circle")].map((circle) => Number(circle.getAttribute("r")));
    expect(Math.max(...radii)).toBeGreaterThan(5);
    expect(radii).toHaveLength(2);
    await userEvent.unhover(column(7));
    expect(screen.queryByTestId("guide")).not.toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("makes every month a full-height column over the whole drawing", () => {
    render(<EvolutionChart evolution={evolution()} name="Bruno" />);
    const columns = [...document.querySelectorAll("[data-month]")] as HTMLElement[];
    expect(columns).toHaveLength(12);
    expect(columns[0]).toHaveClass("inset-y-0");
    // Adjacent columns touch: there is no x between two months that is not a column.
    const edges = columns.map((item) => [parseFloat(item.style.left), parseFloat(item.style.left) + parseFloat(item.style.width)]);
    for (let index = 1; index < edges.length; index += 1) expect(edges[index]![0]).toBeCloseTo(edges[index - 1]![1]!, 1);
  });

  it("switches series off and on from the legend and keeps the axis scale", async () => {
    const { container } = render(<EvolutionChart evolution={evolution()} name="Bruno" />);
    const axis = () => [...container.querySelectorAll("text")].map((text) => text.textContent).join("|");
    const before = axis();
    const year = screen.getByRole("button", { name: "2026" });
    expect(year).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector('[data-series="current"]')).toBeInTheDocument();
    await userEvent.click(year);
    expect(year).toHaveAttribute("aria-pressed", "false");
    expect(year).toHaveClass("line-through");
    expect(container.querySelector('[data-series="current"]')).not.toBeInTheDocument();
    // The scale does not move while a series is off (it comes from every series).
    expect(axis().split("|").slice(0, 5)).toEqual(before.split("|").slice(0, 5));
    // A hidden series leaves the tooltip too.
    await userEvent.hover(column(2));
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("Vendas");
    await userEvent.unhover(column(2));
    await userEvent.click(screen.getByRole("button", { name: "Objetivo" }));
    await userEvent.click(screen.getByRole("button", { name: "2025" }));
    expect(container.querySelector('[data-series="goal"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-series="previous"]')).not.toBeInTheDocument();
    // All off: the chart is empty but the legend is still there to switch them back on.
    await userEvent.click(year);
    expect(container.querySelector('[data-series="current"]')).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Objetivo" })).toHaveAttribute("aria-pressed", "false");
  });

  it("has no previous-year entry when there is no previous year", () => {
    render(<EvolutionChart evolution={evolution({})} name="Bruno" />);
    cleanup();
    const noPrevious = { year: 2026, previousYear: 2025, months: months().map((entry) => ({ ...entry, previous: null })) };
    render(<EvolutionChart evolution={noPrevious} name="Bruno" />);
    expect(screen.queryByRole("button", { name: "2025" })).not.toBeInTheDocument();
  });

  it("opens the composition on click only for the month that has one", async () => {
    const open = vi.fn();
    render(<EvolutionChart evolution={evolution()} name="Bruno" openMonth={11} onOpenMonth={open} />);
    expect(screen.getAllByRole("button", { name: /^Detalhar Novembro/ })).toHaveLength(1);
    expect(column(10).tagName).toBe("DIV");
    await userEvent.click(column(10));
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(column(11));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("is one tab stop: arrows move between months, the box shows on focus, Escape closes it, Enter opens", async () => {
    const open = vi.fn();
    render(<EvolutionChart evolution={evolution()} name="Bruno" openMonth={2} onOpenMonth={open} />);
    // Three legend buttons, the scroll region, then the chart's single tab stop.
    for (let stop = 0; stop < 5; stop += 1) await userEvent.tab();
    expect(column(1)).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Janeiro");
    await userEvent.keyboard("{ArrowRight}");
    expect(column(2)).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Fevereiro");
    expect(column(3)).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(open).toHaveBeenCalledTimes(1);
    await userEvent.keyboard("{End}");
    expect(column(12)).toHaveFocus();
  });

  it("keeps the chart label and the table for screen readers", () => {
    render(<EvolutionChart evolution={evolution()} name="Bruno" />);
    expect(screen.getByRole("img", { name: /Vendas por mês de Bruno em 2026/ })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
  });
});

describe("chart tips (domain arithmetic)", () => {
  it("compares with the goal and ranks ties together", () => {
    expect(differenceRow("12000.00", "10000.00")).toMatchObject({ value: "+20,0%", tone: "positive", trend: "up" });
    expect(differenceRow("12000.00", null)).toBeNull();
    expect(differenceRow("12000.00", "0")).toBeNull();
    expect(positionText(["30", "20", "20", "10"], 1)).toBe("#2 de 4");
    expect(positionText(["30", "20", "20", "10"], 2)).toBe("#2 de 4");
    expect(positionText(["30", "20", "20", "10"], 3)).toBe("#4 de 4");
  });
});

function Ranking() {
  const values = ["300.00", "200.00", "200.00", "100.00"];
  return (
    <ul>
      {values.map((value, index) => (
        <BarTip as="li" key={index} focusable label={`Item ${index}`} content={barTip({ title: `Item ${index}`, shown: `R$ ${value}`, values, index, goal: index === 0 ? "400.00" : null })}>
          <RankBar width={50} />
        </BarTip>
      ))}
    </ul>
  );
}

describe("ranking bars", () => {
  it("highlight the bar and show value, share of the goal and position", async () => {
    render(<Ranking />);
    await userEvent.hover(screen.getByLabelText("Item 0"));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Vendas R$ 300.00");
    expect(tip).toHaveTextContent("Do objetivo 75,0%");
    expect(tip).toHaveTextContent("Posição #1 de 4");
    expect(document.querySelector('[data-active="true"] [data-active="true"]')).toBeInTheDocument();
  });

  it("omits the share of the goal without a goal and shares the position on a tie", async () => {
    render(<Ranking />);
    await userEvent.hover(screen.getByLabelText("Item 2"));
    const tip = screen.getByRole("tooltip");
    expect(tip).not.toHaveTextContent("Do objetivo");
    expect(tip).toHaveTextContent("Posição #2 de 4");
  });

  it("shows on keyboard focus and closes with Escape", async () => {
    render(<Ranking />);
    await userEvent.tab();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Item 0");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});

describe("SplitBar", () => {
  const parts = { goal: "100000.00", invoiced: "60000.00", openOrders: "30000.00", missing: "10000.00" };

  it("gives each part its value and its share of the goal, highlights it, and opens the clickable ones", async () => {
    const invoiced = vi.fn();
    const orders = vi.fn();
    render(<SplitBar invoiced="60" open="30" label="Do objetivo" parts={{ ...parts, onOpenInvoiced: invoiced, onOpenOrders: orders }} />);
    const bar = within(screen.getByRole("group", { name: "Do objetivo" }));
    await userEvent.hover(bar.getByRole("button", { name: /Detalhar Faturado/ }));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Faturado");
    expect(tip).toHaveTextContent("Valor R$ 60.000,00");
    expect(tip).toHaveTextContent("Do objetivo 60,0%");
    expect(document.querySelector('[data-active="true"]')).toBeInTheDocument();
    await userEvent.click(bar.getByRole("button", { name: /Detalhar Faturado/ }));
    await userEvent.click(bar.getByRole("button", { name: /Detalhar Pedidos na empresa/ }));
    expect(invoiced).toHaveBeenCalledTimes(1);
    expect(orders).toHaveBeenCalledTimes(1);
  });

  it("leaves Falta focusable but not clickable, with value and share", async () => {
    render(<SplitBar invoiced="60" open="30" label="Do objetivo" parts={parts} />);
    expect(screen.queryByRole("button", { name: /Falta/ })).not.toBeInTheDocument();
    await userEvent.tab();
    await userEvent.tab();
    await userEvent.tab();
    expect(screen.getByLabelText(/^Falta: /)).toHaveFocus();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Valor R$ 10.000,00");
    expect(screen.getByRole("tooltip")).toHaveTextContent("Do objetivo 10,0%");
  });

  it("shows no share without a goal", async () => {
    render(<SplitBar invoiced="60" open="30" label="x" parts={{ ...parts, goal: null }} />);
    await userEvent.hover(screen.getByLabelText(/^Falta: /));
    expect(screen.getByRole("tooltip")).not.toHaveTextContent("Do objetivo");
  });
});

describe("MovementChart", () => {
  const movement = Array.from({ length: 12 }, (_, index) => ({
    month: index === 0 ? "2025-12" : `2026-${String(index).padStart(2, "0")}`,
    newCustomers: 10 + index,
    reactivated: 5,
    stopped: 8,
  }));

  it("shows new, reactivated, stopped and the result of a column on hover and focus", async () => {
    render(<MovementChart movement={movement} />);
    await userEvent.hover(screen.getByLabelText(/^Janeiro: /));
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("Novos 11");
    expect(tip).toHaveTextContent("Reativados 5");
    expect(tip).toHaveTextContent("Pararam 8");
    expect(within(tip).getByText("+8")).toHaveClass("text-ok");
  });

  it("opens the cards only on the last (current) month", async () => {
    const open = vi.fn();
    render(<MovementChart movement={movement} onOpen={open} />);
    const buttons = screen.getAllByRole("button", { name: /^Detalhar / });
    expect(buttons).toHaveLength(3);
    await userEvent.click(screen.getByRole("button", { name: "Detalhar Novos no gráfico, novembro: 21" }));
    await userEvent.click(screen.getByRole("button", { name: "Detalhar Reativados no gráfico, novembro: 5" }));
    await userEvent.click(screen.getByRole("button", { name: "Detalhar Pararam no gráfico, novembro: 8" }));
    expect(open.mock.calls).toEqual([["newCustomers"], ["reactivated"], ["stopped"]]);
  });
});
