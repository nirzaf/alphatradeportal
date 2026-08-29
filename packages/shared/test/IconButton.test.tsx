import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RefreshCw } from "lucide-react";
import IconButton from "../src/components/common/IconButton";

describe("IconButton", () => {
  afterEach(cleanup);

  it("exposes an accessible name and a hover/focus tooltip", () => {
    render(<IconButton label="Refresh data" icon={<RefreshCw />} />);
    const button = screen.getByRole("button", { name: "Refresh data" });
    const tooltip = screen.getByRole("tooltip", { name: "Refresh data" });

    expect(button.getAttribute("aria-describedby")).toBe(tooltip.id);
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.mouseEnter(button);
    expect(screen.getByRole("tooltip", { name: "Refresh data" })).toBe(tooltip);
  });

  it("prevents activation while pending and keeps the pending label available", () => {
    render(
      <IconButton
        label="Refresh data"
        icon={<RefreshCw />}
        pending
        pendingLabel="Refreshing…"
        onClick={() => undefined}
      />,
    );
    const button = screen.getByRole("button", { name: "Refresh data" });

    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText("Refreshing…")).toBeTruthy();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
