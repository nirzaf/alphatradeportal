import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { localizeStatus } from "@alphatrade/shared/i18n";
import Toast from "@alphatrade/shared/components/common/Toast";

describe("localizeStatus", () => {
  it("maps order lifecycle statuses in all three languages", () => {
    expect(localizeStatus("submitted", "en")).toBe("Submitted");
    expect(localizeStatus("approved", "en")).toBe("Approved");
    expect(localizeStatus("rejected", "ta")).toBe("நிராகரிக்கப்பட்டது");
    expect(localizeStatus("dispatched", "si")).toBe("යවා ඇත");
    expect(localizeStatus("delivered", "en")).toBe("Delivered");
    expect(localizeStatus("cancelled", "en")).toBe("Cancelled");
  });

  it("is case-insensitive", () => {
    expect(localizeStatus("DELIVERED", "en")).toBe("Delivered");
  });

  it("falls back to the raw status for unknown values", () => {
    expect(localizeStatus("unknown-status", "en")).toBe("unknown-status");
  });
});

describe("Toast", () => {
  it("renders the message for screen readers", () => {
    render(<Toast message="Order approved" />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByText("Order approved")).toBeTruthy();
  });
});
