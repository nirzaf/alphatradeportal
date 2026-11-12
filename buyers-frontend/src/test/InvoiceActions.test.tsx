import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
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
    vi.clearAllMocks();
    previewWindow.location.href = "about:blank";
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
    fireEvent.click(screen.getByRole("button", { name: "Try again · View invoice AT-TEST" }));
    await waitFor(() => expect(previewWindow.location.href).toBe("blob:invoice-preview"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [401, null, "Sign in again"],
    [403, "INSUFFICIENT_PERMISSION", "You don’t have access"],
    [404, null, "This invoice is no longer available"],
    [503, null, "The invoice could not be loaded"],
    [200, "INVALID_INVOICE_PDF", "didn’t return a usable invoice PDF"],
  ])(
    "presents safe invoice feedback for HTTP %s and preserves the reference",
    async (status, code, message) => {
      mockedGetInvoicePdf.mockRejectedValueOnce(
        new RequestError(
          "https://private.example/invoice?token=private",
          status,
          code,
          null,
          "invoice-ref-123",
        ),
      );
      render(
        <LanguageProvider>
          <InvoiceActions orderNumber="AT-TEST" />
        </LanguageProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(message);
      expect(alert.textContent).toContain("Reference: invoice-ref-123");
      expect(alert.textContent).not.toContain("private.example");
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(previewWindow.close).toHaveBeenCalledOnce();
    },
  );

  it("keeps download available while preview retrieval is pending", async () => {
    let finishView!: (value: Awaited<ReturnType<typeof getInvoicePdf>>) => void;
    mockedGetInvoicePdf.mockImplementationOnce(
      () => new Promise((resolve) => (finishView = resolve)),
    );
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );
    const view = screen.getByRole("button", { name: "View invoice AT-TEST" });
    const download = screen.getByRole("button", { name: "Download Invoice (PDF) AT-TEST" });
    fireEvent.click(view);
    expect(view).toHaveProperty("disabled", true);
    expect(download).toHaveProperty("disabled", false);
    fireEvent.click(download);
    await waitFor(() => expect(download).toHaveProperty("disabled", false));
    expect(view).toHaveProperty("disabled", true);
    finishView({ blob: new Blob(["%PDF-1.7"], { type: "application/pdf" }), filename: null });
    await waitFor(() => expect(view).toHaveProperty("disabled", false));
    expect(mockedGetInvoicePdf).toHaveBeenCalledTimes(2);
  });

  it("distinguishes a browser preview error after a successful retrieval", async () => {
    vi.spyOn(window, "open")
      .mockReturnValueOnce(null)
      .mockImplementationOnce(() => {
        throw new Error("browser refused the preview");
      });
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));
    expect((await screen.findByRole("alert")).textContent).toContain("browser couldn’t open");
    expect(screen.getByRole("button", { name: "Download Invoice (PDF) AT-TEST" })).toHaveProperty(
      "disabled",
      false,
    );
  });

  it.each(["blocked", "closed"] as const)(
    "opens and isolates a usable fallback after a %s first window",
    async (first) => {
      const fallback = { ...previewWindow, location: { href: "about:blank" }, opener: {} };
      const initial = first === "blocked" ? null : ({ closed: true } as Window);
      vi.mocked(window.open)
        .mockReturnValueOnce(initial)
        .mockReturnValueOnce(fallback as unknown as Window);
      const schedule = vi.spyOn(window, "setTimeout");
      render(
        <LanguageProvider>
          <InvoiceActions orderNumber="AT-TEST" />
        </LanguageProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));
      await waitFor(() => expect(fallback.location.href).toBe("blob:invoice-preview"));
      expect(fallback.opener).toBeNull();
      expect(screen.queryByRole("alert")).toBeNull();
      const revoke = schedule.mock.calls.find(([, delay]) => delay === 60_000)?.[0];
      expect(revoke).toBeTypeOf("function");
      if (typeof revoke === "function") revoke();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:invoice-preview");
    },
  );

  it("reports two blocked attempts without allocating a URL and keeps download available", async () => {
    vi.mocked(window.open).mockReturnValue(null);
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "browser blocked the invoice preview",
    );
    expect(window.open).toHaveBeenCalledTimes(2);
    expect(createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download Invoice (PDF) AT-TEST" }));
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledOnce());
    expect(createObjectURL).toHaveBeenCalledOnce();
  });

  it("revokes the object URL immediately if preview navigation fails", async () => {
    const brokenLocation = {
      set href(_value: string) {
        throw new Error("window unavailable");
      },
    };
    vi.mocked(window.open).mockReturnValueOnce({
      ...previewWindow,
      location: brokenLocation,
    } as unknown as Window);
    render(
      <LanguageProvider>
        <InvoiceActions orderNumber="AT-TEST" />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "View invoice AT-TEST" }));
    expect((await screen.findByRole("alert")).textContent).toContain("browser couldn’t open");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:invoice-preview");
    expect(previewWindow.close).toHaveBeenCalledOnce();
  });
});
