import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Tooltip from "../src/components/common/Tooltip";

function createRect(values: Partial<DOMRect>): DOMRect {
  return {
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    width: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
    ...values,
  } as DOMRect;
}

describe("Tooltip", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("keeps a tooltip inside the viewport when the trigger is near the right edge", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function getBoundingClientRect(this: HTMLElement) {
        if (this.getAttribute("role") === "tooltip") return createRect({ width: 200, height: 32 });
        if (this.tagName === "SPAN" && !this.getAttribute("role"))
          return createRect({ left: 240, right: 284, top: 80, bottom: 124, width: 44, height: 44 });
        return createRect({});
      },
    );
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 300 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });

    render(
      <Tooltip label="Enhance selected images">
        <button type="button">Enhance</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Enhance" });
    fireEvent.mouseEnter(trigger);

    const tooltip = screen.getByRole("tooltip", { name: "Enhance selected images" });
    expect(tooltip.getAttribute("data-placement")).toBe("top");
    expect(tooltip.getAttribute("data-visible")).toBe("true");
    expect(tooltip.style.left).toBe("88px");
  });

  it("moves below a trigger when there is not enough room above", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function getBoundingClientRect(this: HTMLElement) {
        if (this.getAttribute("role") === "tooltip") return createRect({ width: 160, height: 36 });
        if (this.tagName === "SPAN" && !this.getAttribute("role"))
          return createRect({ left: 100, right: 144, top: 4, bottom: 48, width: 44, height: 44 });
        return createRect({});
      },
    );
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 400 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 600 });

    render(
      <Tooltip label="More details">
        <button type="button">Details</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole("button", { name: "Details" }));

    const tooltip = screen.getByRole("tooltip", { name: "More details" });
    expect(tooltip.getAttribute("data-placement")).toBe("bottom");
    expect(tooltip.style.top).toBe("56px");
  });

  it("suppresses tooltip on touch tap", () => {
    render(
      <Tooltip label="Open menu">
        <button type="button">Menu</button>
      </Tooltip>,
    );
    const trigger = screen.getByRole("button", { name: "Menu" });
    fireEvent.touchStart(trigger);
    fireEvent.focus(trigger);

    const tooltip = screen.getByRole("tooltip", { name: "Open menu" });
    expect(tooltip.getAttribute("data-visible")).toBe("false");
  });
});
