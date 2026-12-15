import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FillPane, fillHeight, PaneScroll, SplitPane } from "./split-pane";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("fillHeight", () => {
  it("goes from the top of the pane to the bottom of the window, with a gap", () => {
    expect(fillHeight(300, 900)).toBe(576);
    expect(fillHeight(300.4, 900, 10)).toBe(590);
  });
  it("never gets shorter than the minimum", () => {
    expect(fillHeight(800, 900)).toBe(420);
  });
});

describe("SplitPane", () => {
  it("measures from the rect plus page scroll and the window height", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 100 } as DOMRect);
    vi.stubGlobal("innerHeight", 1000);
    vi.stubGlobal("scrollY", 50);
    const { container } = render(<SplitPane list={<p>lista</p>} detail={<p>detalhe</p>} />);
    const pane = container.querySelector<HTMLElement>("[data-split-pane]");
    // 1000 - (100 + 50) - 24
    expect(pane?.style.getPropertyValue("--split-h")).toBe("826px");
    expect(pane).toHaveClass("flex-col", "lg:flex-row", "lg:h-[var(--split-h,70vh)]");
    vi.unstubAllGlobals();
  });

  it("re-measures on window resize", () => {
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: 200 } as DOMRect);
    vi.stubGlobal("innerHeight", 900);
    const { container } = render(<FillPane>x</FillPane>);
    const pane = container.querySelector<HTMLElement>("[data-fill-pane]");
    expect(pane?.style.getPropertyValue("--split-h")).toBe("676px");
    vi.stubGlobal("innerHeight", 700);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(rect).toHaveBeenCalled();
    expect(pane?.style.getPropertyValue("--split-h")).toBe("476px");
    vi.unstubAllGlobals();
  });

  it("keeps the same list node when only the detail changes", () => {
    const view = render(<SplitPane list={<ul aria-label="lista" />} detail={<PaneScroll label="d1">um</PaneScroll>} />);
    const list = screen.getByLabelText("lista");
    view.rerender(<SplitPane list={<ul aria-label="lista" />} detail={<PaneScroll label="d1">dois</PaneScroll>} />);
    expect(screen.getByLabelText("lista")).toBe(list);
  });
});

describe("PaneScroll", () => {
  it("is a focusable, named region that scrolls from lg only", () => {
    render(<PaneScroll label="Detalhe">x</PaneScroll>);
    const region = screen.getByRole("region", { name: "Detalhe" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveClass("lg:overflow-y-auto", "lg:min-h-0");
    expect(region).not.toHaveClass("overflow-y-auto");
  });
});
