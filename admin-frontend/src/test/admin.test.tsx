import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { localizeStatus } from "@alphatrade/shared/i18n";
import Toast from "@alphatrade/shared/components/common/Toast";
import Dialog from "@alphatrade/shared/components/common/Dialog";
import ResponsiveTable from "@alphatrade/shared/components/common/ResponsiveTable";

describe("localizeStatus", () => {
  it("maps order lifecycle statuses in all three languages", () => {
    expect(localizeStatus("submitted", "en")).toBe("Submitted");
    expect(localizeStatus("approved", "en")).toBe("Approved");
    expect(localizeStatus("rejected", "ta")).toBe("நிராகரிக்கப்பட்டது");
    expect(localizeStatus("dispatched", "si")).toBe("බෙදාහැරීමට පිටත් කර ඇත");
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

describe("shared portal interaction primitives", () => {
  it("exposes a semantic responsive table with mobile cell labels", () => {
    render(
      <ResponsiveTable
        caption="Buyers"
        rows={[{ id: 1, name: "QTS" }]}
        getRowKey={(row) => row.id}
        empty={<span />}
        columns={[{ key: "name", label: "Business", render: (row) => row.name }]}
      />,
    );

    expect(screen.getByRole("table", { name: "Buyers" })).toBeTruthy();
    expect(screen.getByText("QTS").getAttribute("data-label")).toBe("Business");
  });

  it("closes an accessible dialog with Escape", () => {
    const onClose = vi.fn();
    render(
      <Dialog title="Confirm status" closeLabel="Close" onClose={onClose}>
        Reason required
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Confirm status" });
    expect(dialog).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
