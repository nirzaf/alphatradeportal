import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import InvoiceActions from "@/components/common/InvoiceActions";
import { getInvoicePdf } from "@/api/orders";

vi.mock("@/api/orders", () => ({ getInvoicePdf: vi.fn() }));

const mockedGetInvoicePdf = vi.mocked(getInvoicePdf);

describe("InvoiceActions", () => {
  const createObjectURL = vi.fn(() => "blob:invoice-preview");
  const revokeObjectURL = vi.fn();
  const previewWindow = {
    location: { href: "about:blank" },
    opener: {} as unknown,
    close: vi.fn(),
  };

  beforeEach(() => {
    vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
    vi.spyOn(window, "open").mockReturnValue(previewWindow as unknown as Window);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    mockedGetInvoicePdf.mockResolvedValue({
      blob: new Blob(["%PDF-test"], { type: "application/pdf" }),
      filename: "Invoice-AT-TEST.pdf",
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens an authenticated invoice PDF in a new tab", async () => {
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));

    await waitFor(() => expect(mockedGetInvoicePdf).toHaveBeenCalledWith("AT-TEST"));
    await waitFor(() => expect(previewWindow.location.href).toBe("blob:invoice-preview"));
  });

  it("downloads the authenticated PDF with the server filename", async () => {
    const clickedLinks: HTMLAnchorElement[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedLinks.push(this);
    });
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Download Invoice (PDF) AT-TEST" }));

    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(clickedLinks[0]?.download).toBe("Invoice-AT-TEST.pdf");
    expect(clickedLinks[0]?.href).toBe("blob:invoice-preview");
  });

  it("shows an accessible error when the PDF cannot be loaded", async () => {
    mockedGetInvoicePdf.mockRejectedValueOnce(new Error("unavailable"));
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The invoice could not be loaded",
    );
    expect(previewWindow.close).toHaveBeenCalled();
  });
});
