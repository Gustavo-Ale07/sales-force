import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { DatePicker } from "./date-picker";

function Harness({ initial, min, max, onChange }: { initial?: string; min?: string; max?: string; onChange?: (value: string | undefined) => void }) {
  const [value, setValue] = useState<string | undefined>(initial);
  return (
    <DatePicker
      label="Data inicial"
      value={value}
      min={min}
      max={max}
      today="2026-12-14"
      clearable
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe("DatePicker", () => {
  it("shows dd/mm/aaaa (or the placeholder) on the field", () => {
    const { unmount } = render(<Harness initial="2026-03-05" />);
    expect(screen.getByRole("button", { name: "Data inicial" })).toHaveTextContent("05/03/2026");
    unmount();
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Data inicial" })).toHaveTextContent("dd/mm/aaaa");
  });

  it("opens a pt-BR calendar with today marked and the chosen day selected", async () => {
    const user = userEvent.setup();
    render(<Harness initial="2026-12-03" />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    expect(await screen.findByText("dezembro de 2026")).toBeInTheDocument();
    for (const weekday of ["domingo", "segunda-feira", "sábado"]) expect(screen.getByRole("columnheader", { name: weekday })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "14 de dezembro de 2026 (hoje)" })).toHaveAttribute("aria-current", "date");
    expect(screen.getByRole("button", { name: "3 de dezembro de 2026" }).closest("[role=gridcell]")).toHaveAttribute("aria-selected", "true");
  });

  it("chooses a day on click, closes and reports the ISO date", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="2026-12-03" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await user.click(await screen.findByRole("button", { name: "10 de dezembro de 2026" }));
    expect(onChange).toHaveBeenCalledWith("2026-12-10");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Data inicial" })).toHaveTextContent("10/12/2026");
  });

  it("navigates months with the buttons", async () => {
    const user = userEvent.setup();
    render(<Harness initial="2026-12-03" />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await user.click(await screen.findByRole("button", { name: "Próximo mês" }));
    expect(screen.getByText("janeiro de 2027")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Mês anterior" }));
    await user.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(screen.getByText("novembro de 2026")).toBeInTheDocument();
  });

  it("disables days before min and after max and the month buttons that would leave the range", async () => {
    const user = userEvent.setup();
    render(<Harness initial="2026-12-10" min="2026-12-05" max="2026-12-20" />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    expect(await screen.findByRole("button", { name: "4 de dezembro de 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "5 de dezembro de 2026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "20 de dezembro de 2026" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "21 de dezembro de 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mês anterior" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Próximo mês" })).toBeDisabled();
  });

  it("moves with the arrow keys, chooses with Enter and closes with Esc", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="2026-12-10" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await screen.findByRole("grid");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "11 de dezembro de 2026" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "18 de dezembro de 2026" })).toHaveFocus();
    await user.keyboard("{ArrowLeft}{ArrowUp}");
    expect(screen.getByRole("button", { name: "10 de dezembro de 2026" })).toHaveFocus();
    await user.keyboard("{PageDown}");
    expect(screen.getByRole("button", { name: "10 de janeiro de 2027" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("2027-01-10");

    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await screen.findByRole("grid");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Data inicial" })).toHaveFocus();
  });

  it("keyboard movement stops at the limits", async () => {
    const user = userEvent.setup();
    render(<Harness initial="2026-12-06" min="2026-12-05" />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await screen.findByRole("grid");
    await user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(screen.getByRole("button", { name: "5 de dezembro de 2026" })).toHaveFocus();
  });

  it("'Hoje' chooses today and 'Limpar' empties the field", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial="2026-12-03" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await user.click(await screen.findByRole("button", { name: "Hoje" }));
    expect(onChange).toHaveBeenLastCalledWith("2026-12-14");
    await user.click(screen.getByRole("button", { name: "Data inicial" }));
    await user.click(await screen.findByRole("button", { name: "Limpar" }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByRole("button", { name: "Data inicial" })).toHaveTextContent("dd/mm/aaaa");
  });
});
