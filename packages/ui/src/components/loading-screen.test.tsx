import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOADING_SCREEN_GREEN, LOADING_SCREEN_NAVY, LOADING_SCREEN_STEP_LABELS, LoadingScreen, type LoadingScreenStep } from "./loading-screen";

const steps = (finished: number): LoadingScreenStep[] =>
  LOADING_SCREEN_STEP_LABELS.map((label, index) => ({ label, state: index < finished ? "done" : index === finished ? "current" : "pending" }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("LoadingScreen", () => {
  it("shows navy background, texts, real percent and progressbar", () => {
    const { container } = render(<LoadingScreen percent={33} steps={steps(2)} />);
    expect(screen.getByText("Preparando o Force")).toBeInTheDocument();
    expect(screen.getByText("Isso leva só alguns instantes")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");
    expect(screen.getByText("33%")).toBeInTheDocument();
    expect(container.querySelector("[data-loading-screen]")).toHaveStyle({ backgroundColor: LOADING_SCREEN_NAVY.toLowerCase() });
    const symbols = container.querySelectorAll("img[data-loading-symbol]");
    expect(symbols).toHaveLength(2);
    for (const symbol of symbols) {
      expect(symbol).toHaveAttribute("src", "/brand/plac-mark-mono.png");
      expect((symbol as HTMLElement).style.opacity).toBe("0.07");
      expect((symbol as HTMLElement).style.maskImage ?? "").toBe("");
    }
  });

  it("lists the stages in order with done / current / pending states", () => {
    render(<LoadingScreen percent={33} steps={steps(2)} />);
    const items = screen.getAllByRole("listitem");
    expect(items.map((item) => item.textContent)).toEqual([...LOADING_SCREEN_STEP_LABELS]);
    expect(items.map((item) => item.getAttribute("data-step-state"))).toEqual(["done", "done", "current", "pending", "pending", "pending"]);
    expect(items[2]!.querySelector("svg.animate-spin")).not.toBeNull();
    expect(items[0]!.querySelector("svg.lucide-check")).not.toBeNull();
    expect(items[5]).toHaveClass("opacity-50");
  });

  it("turns green when done, announces it, holds, fades and calls onDone", () => {
    vi.useFakeTimers();
    const onDone = vi.fn();
    const { container } = render(<LoadingScreen percent={100} steps={steps(6)} done onDone={onDone} holdMs={1000} fadeMs={400} />);
    const root = container.querySelector("[data-loading-screen]") as HTMLElement;
    expect(root).toHaveStyle({ backgroundColor: LOADING_SCREEN_GREEN.toLowerCase() });
    expect(screen.getByText("Seus dados estão atualizados")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Tudo pronto!");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
    expect(screen.getByTestId("done-check")).toHaveClass("animate-pulse");
    act(() => void vi.advanceTimersByTime(999));
    expect(root.dataset.state).toBe("done");
    act(() => void vi.advanceTimersByTime(1));
    expect(root.dataset.state).toBe("leaving");
    expect(root.style.opacity).toBe("0");
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(400));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("opens an error popup with the solution and retries", () => {
    const onRetry = vi.fn();
    render(<LoadingScreen percent={20} steps={steps(1)} error={{ title: "Sem conexão", description: "Verifique a internet e tente de novo." }} onRetry={onRetry} />);
    expect(screen.getByRole("dialog", { name: "Sem conexão" })).toBeInTheDocument();
    expect(screen.getByText("Verifique a internet e tente de novo.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("respects prefers-reduced-motion: no spin, no pulse, no transition", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    const { container, rerender } = render(<LoadingScreen percent={10} steps={steps(0)} />);
    expect(container.querySelector("svg.animate-spin")).toBeNull();
    expect((container.querySelector("[data-loading-screen]") as HTMLElement).style.transition).toBe("none");
    rerender(<LoadingScreen percent={100} steps={steps(6)} done />);
    expect(screen.getByTestId("done-check")).not.toHaveClass("animate-pulse");
  });
});
