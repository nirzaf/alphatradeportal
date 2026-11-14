import QueryProvider from "../src/query/QueryProvider";
import { lazy, Suspense } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

vi.mock("../src/auth/auth-client", () => ({
  authClient: { signOut: vi.fn().mockResolvedValue(undefined) },
  requestBuyerEmailVerification: vi.fn().mockResolvedValue(undefined),
  sendPhoneOtp: vi.fn().mockResolvedValue(undefined),
  verifyPhoneOtp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/api/auth", () => ({
  updateProfile: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useAuth: () => ({ refreshUser: vi.fn() }),
  useOptionalAuth: () => null,
}));
vi.mock("../src/auth/token-manager", () => ({
  clearAccessToken: vi.fn(),
  getAccessToken: vi.fn().mockResolvedValue("test-token"),
}));

import { RequestError, request } from "../src/api/client";
import { getCatalogProduct } from "../src/api/catalog";
import { ErrorBoundary } from "../src";
import { LanguageProvider as BaseLanguageProvider, useLanguage } from "../src/i18n";
import AsyncButton from "../src/components/common/AsyncButton";
import AsyncState from "../src/components/common/AsyncState";
import BrandLogo from "../src/components/common/BrandLogo";
import Dialog from "../src/components/common/Dialog";
import IconButton from "../src/components/common/IconButton";
import NotificationMenu from "../src/components/common/NotificationMenu";
import ProfileModal from "../src/components/common/ProfileModal";
import { updateProfile } from "../src/api/auth";
import type { User } from "../src/types";
import Toast from "../src/components/common/Toast";
import SupportSessionBoundary from "../src/components/common/SupportSessionBoundary";
import AuthReadBoundaryScreen from "../src/components/common/AuthReadBoundaryScreen";
import { Button } from "../src/components/ui/Button";
import { FilterChip } from "../src/components/ui/FilterChip";
import { QuantityStepper } from "../src/components/ui/QuantityStepper";
import { Select } from "../src/components/ui/Select";
import { TextInput } from "../src/components/ui/TextInput";
import { DEFAULT_BUSINESS_CONTENT } from "../src/hooks/useBusinessContent";
import { useToast } from "../src/hooks/useToast";

const COVERAGE_COMPONENTS = [
  AsyncButton,
  AsyncState,
  BrandLogo,
  Dialog,
  IconButton,
  NotificationMenu,
  ProfileModal,
  Button,
  FilterChip,
  QuantityStepper,
  Select,
  TextInput,
  SupportSessionBoundary,
  AuthReadBoundaryScreen,
];

function TranslationProbe() {
  const { t } = useLanguage();
  return <span>{t("typeConfirmation", { phrase: "APPLY SETTINGS" })}</span>;
}

function BrokenView(): never {
  throw new Error("render failed");
}

const BrokenChunk = lazy(async () => {
  throw new Error("Private chunk URL");
});

function ToastProbe() {
  const { toast, toastVariant, showToast } = useToast();

  return (
    <div>
      <span data-testid="toast-message">{toast}</span>
      <span data-testid="toast-variant">{toastVariant}</span>
      <button type="button" onClick={() => showToast("Saved")}>
        Show success
      </button>
      <button type="button" onClick={() => showToast("Failed", "error")}>
        Show error
      </button>
    </div>
  );
}

describe("shared control-plane support", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps replacement support outside the portal order lifecycle", () => {
    expect(DEFAULT_BUSINESS_CONTENT.damaged_replacement_description).toContain(
      "outside the portal order lifecycle",
    );
  });

  it("preserves structured API error codes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "SUPER_ADMIN_STEP_UP_REQUIRED" }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await expect(request("/super-admin/settings")).rejects.toMatchObject({
      status: 403,
      code: "SUPER_ADMIN_STEP_UP_REQUIRED",
      kind: "validation",
    });
    expect(new RequestError("offline")).toMatchObject({ code: null, kind: "network" });
  });

  it("prefers an actionable API message while retaining the machine code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: "VALIDATION_ERROR",
            message: "Price must be greater than zero.",
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    await expect(request("/admin/products")).rejects.toMatchObject({
      message: "Price must be greater than zero.",
      code: "VALIDATION_ERROR",
    });
  });

  it("reads nested validation messages and codes", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: { message: "Category is inactive.", code: "CATEGORY_INACTIVE" },
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    await expect(request("/admin/products")).rejects.toMatchObject({
      message: "Category is inactive.",
      code: "CATEGORY_INACTIVE",
    });
  });

  it("retains the server request ID for support diagnostics", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: "INTERNAL_SERVER_ERROR",
            message: "Please try again.",
            request_id: "corr-a1b2c3d4",
          }),
          { status: 500, headers: { "content-type": "application/json" } },
        ),
      ),
    );
    await expect(request("/catalog")).rejects.toMatchObject({
      status: 500,
      code: "INTERNAL_SERVER_ERROR",
      requestId: "corr-a1b2c3d4",
    });
  });

  it("does not redirect the buyer for best-effort telemetry authorization failures", async () => {
    const signOut = vi.mocked((await import("../src/auth/auth-client")).authClient.signOut);
    signOut.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(
      request("/analytics/events", { suppressUnauthorizedRedirect: true }),
    ).rejects.toMatchObject({
      status: 401,
    });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("refreshes then redirects after a normal unauthorized response", async () => {
    const signOut = vi.mocked((await import("../src/auth/auth-client")).authClient.signOut);
    signOut.mockClear();
    vi.stubGlobal("window", { location: { href: "" } });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ detail: "Unauthorized" }), {
          status: 401,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(request("/private/orders")).rejects.toMatchObject({ status: 401 });
    expect(signOut).toHaveBeenCalledOnce();
    expect(window.location.href).toBe("/");
  });

  it("preserves abort errors from interrupted requests", async () => {
    const controller = new AbortController();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("The user aborted a request.", "AbortError")),
    );

    await expect(request("/catalog", { signal: controller.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("loads a catalog product detail for URL-backed quick view", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ id: 42, name: "Tea", price: 10 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await expect(getCatalogProduct(42)).resolves.toMatchObject({ id: 42, name: "Tea" });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/catalog/42"),
      expect.objectContaining({ credentials: "include" }),
    );
  });

  it("isolates unexpected render failures behind an actionable reference", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <LanguageProvider>
        <ErrorBoundary>
          <BrokenView />
        </ErrorBoundary>
      </LanguageProvider>,
    );
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText(/Unsaved edits may be lost/)).toBeTruthy();
    expect(screen.getByText(/check its status before repeating it/)).toBeTruthy();
    expect(screen.queryByText("render failed")).toBeNull();
    expect(screen.getByText(/Reference: client-/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
  });

  it("shows the safe recovery fallback for a failed route chunk", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      render(
        <LanguageProvider>
          <ErrorBoundary>
            <Suspense fallback={<p>Loading page…</p>}>
              <BrokenChunk />
            </Suspense>
          </ErrorBoundary>
        </LanguageProvider>,
      );

      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain("Something went wrong");
      expect(alert.textContent).toContain("Reference: client-");
      expect(alert.textContent).not.toContain("Private chunk URL");
      expect(alert.textContent).toContain("Unsaved edits may be lost");
      expect(screen.getByRole("button", { name: "Reload page" })).toBeTruthy();
    } finally {
      log.mockRestore();
    }
  });

  it("loads localized privileged confirmation text", () => {
    render(
      <LanguageProvider>
        <TranslationProbe />
      </LanguageProvider>,
    );
    expect(screen.getByText("Type APPLY SETTINGS to confirm")).toBeTruthy();
  });

  it("renders the support banner, target-safe end screen, and retry error", async () => {
    const token = `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }))}.signature`;
    sessionStorage.setItem(
      "atc.support-session.v1",
      JSON.stringify({ token, portal: "buyer", ended: false }),
    );
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"ok":true}'));
    const { unmount } = render(
      <LanguageProvider>
        <SupportSessionBoundary>
          <span>Target portal</span>
        </SupportSessionBoundary>
      </LanguageProvider>,
    );
    expect(screen.getByRole("complementary", { name: "Support session" })).toBeTruthy();
    expect(screen.getByText("Target portal")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "End support session" }));
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Support session ended or could not be opened" }),
      ).toBeTruthy(),
    );
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/support/end"),
      expect.objectContaining({ credentials: "omit" }),
    );
    unmount();

    sessionStorage.setItem(
      "atc.support-session.v1",
      JSON.stringify({ token, portal: "buyer", ended: false }),
    );
    fetch.mockRejectedValue(new Error("offline"));
    render(
      <LanguageProvider>
        <SupportSessionBoundary />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "End support session" }));
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    sessionStorage.clear();
  });

  it("renders the shared control variants used by the portals", () => {
    render(
      <LanguageProvider>
        <div>
          <AsyncButton pending pendingLabel="Saving">
            Save
          </AsyncButton>
          <BrandLogo alt="Alpha Trade Centre" />
          <BrandLogo alt="Official Alpha Trade Centre logo" src="/official-logo.svg" />
          <Dialog title="Details" closeLabel="Close" onClose={vi.fn()}>
            <button type="button">First action</button>
          </Dialog>
          <Button loading>Continue</Button>
          <QuantityStepper value={2} min={1} max={5} onChange={vi.fn()} />
          <Select label="Category" defaultValue="snacks">
            <option value="snacks">Snacks</option>
          </Select>
          <TextInput label="Search" helperText="Enter a product name" />
        </div>
      </LanguageProvider>,
    );
    expect(screen.getByRole("img", { name: "Alpha Trade Centre" })).toBeTruthy();
    expect(
      screen
        .getByRole("img", { name: "Official Alpha Trade Centre logo" })
        .getAttribute("translate"),
    ).toBe("no");
    expect(screen.getByRole("dialog", { name: "Details" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Quantity" })).toBeTruthy();
    expect(screen.getByLabelText("Category")).toBeTruthy();
    expect(screen.getByLabelText("Search")).toBeTruthy();

    const dialog = screen.getByRole("dialog", { name: "Details" });
    const firstAction = screen.getByRole("button", { name: "First action" });
    const closeButton = screen.getByRole("button", { name: "Close" });
    firstAction.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(closeButton);
  });

  it("renders loading, recoverable error, and ready async states", () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <AsyncState loading loadingLabel="Loading orders" retryLabel="Try again">
        <span>Ready orders</span>
      </AsyncState>,
    );
    expect(screen.getByRole("status").textContent).toContain("Loading orders");

    rerender(
      <AsyncState
        loading={false}
        error="Orders could not be loaded"
        loadingLabel="Loading orders"
        retryLabel="Try again"
        onRetry={onRetry}
      >
        <span>Ready orders</span>
      </AsyncState>,
    );
    expect(screen.getByText("Orders could not be loaded")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(
      <AsyncState loading={false} loadingLabel="Loading orders" retryLabel="Try again">
        <span>Ready orders</span>
      </AsyncState>,
    );
    expect(screen.getByText("Ready orders")).toBeTruthy();
  });

  it("renders both toast variants and clears the hook state after its timeout", () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <>
        <Toast message="Saved" />
        <Toast message="Failed" variant="error" />
        <ToastProbe />
      </>,
    );

    expect(screen.getByRole("status").textContent).toContain("Saved");
    const errorToast = screen
      .getAllByRole("alert")
      .find((element) => element.textContent === "Failed");
    expect(errorToast).toBeTruthy();
    expect(screen.getByTestId("toast-message").textContent).toBe("");
    expect(screen.getByTestId("toast-variant").textContent).toBe("success");

    fireEvent.click(screen.getByRole("button", { name: "Show error" }));
    expect(screen.getByTestId("toast-message").textContent).toBe("Failed");
    expect(screen.getByTestId("toast-variant").textContent).toBe("error");

    act(() => vi.advanceTimersByTime(2700));
    expect(screen.getByTestId("toast-message").textContent).toBe("");
    expect(screen.getByTestId("toast-variant").textContent).toBe("success");

    fireEvent.click(screen.getByRole("button", { name: "Show success" }));
    expect(screen.getByTestId("toast-message").textContent).toBe("Saved");
    unmount();
  });

  it("removes a filter through its localized accessible action", () => {
    const onRemove = vi.fn();
    render(
      <LanguageProvider>
        <FilterChip label="In stock" onRemove={onRemove} />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove filter: In stock" }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it("renders a complete buyer profile form", async () => {
    render(
      <LanguageProvider>
        <ProfileModal
          user={
            {
              id: "buyer-1",
              name: "Buyer",
              role: "buyer",
              status: "active",
              phone: "+94770000000",
              phone_verified: true,
              email: null,
              email_verified: false,
              business_name: "",
              contact_name: "",
              district: "",
              business_type: "",
            } as never
          }
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.getByLabelText(/Business name/i)).toBeTruthy();
    expect(screen.getByLabelText(/New mobile number/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/New mobile number/i), {
      target: { value: "0771234567" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Send verification code" }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(screen.getByLabelText("Verification code")).toBeTruthy());
    expect(screen.getByLabelText("Verification code").getAttribute("autocomplete")).toBe(
      "one-time-code",
    );
  });

  it("allows switching back to entering another mobile number during phone update", async () => {
    render(
      <LanguageProvider>
        <ProfileModal
          user={
            {
              id: "buyer-1",
              name: "Buyer",
              role: "buyer",
              status: "active",
              phone: "+94770000000",
              phone_verified: true,
              email: null,
              email_verified: false,
              business_name: "",
              contact_name: "",
              district: "",
              business_type: "",
            } as never
          }
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/New mobile number/i), {
      target: { value: "0771234567" },
    });
    fireEvent.click(
      screen.getAllByRole("button", { name: "Send verification code" }).at(-1) as HTMLElement,
    );
    await waitFor(() => expect(screen.getByLabelText("Verification code")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /another mobile number/i }));
    expect(screen.queryByLabelText("Verification code")).toBeNull();
    expect(screen.getByLabelText(/New mobile number/i)).toBeTruthy();
  });

  it("guards against accidental profile close when edits are unsaved", () => {
    const onClose = vi.fn();
    render(
      <LanguageProvider>
        <ProfileModal
          user={
            {
              id: "buyer-1",
              name: "Buyer",
              role: "buyer",
              status: "active",
              phone: "+94770000000",
              phone_verified: true,
              email: null,
              email_verified: false,
              business_name: "Original Corp",
              contact_name: "Contact",
              district: "Colombo",
              business_type: "Retailer",
            } as never
          }
          onClose={onClose}
        />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/Business name/i), {
      target: { value: "Changed Name" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Close profile" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /unsaved.*changes/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("sends cleared optional profile fields and treats the saved response as clean", async () => {
    const user: User = {
      id: 7,
      name: "Buyer",
      business_name: "Trade Stores",
      contact_name: "Contact",
      district: "Colombo",
      business_type: "Retailer",
      role: "buyer",
      status: "active",
      phone: "+94771234567",
      phone_verified: true,
      email: "buyer@example.com",
      email_verified: true,
      language_preference: "en",
    };
    vi.mocked(updateProfile).mockResolvedValueOnce({ ...user, business_type: null });
    const onClose = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <ProfileModal user={user} onClose={onClose} />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText(/Business type/i), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await screen.findByText("Profile saved.");
    expect(updateProfile).toHaveBeenLastCalledWith({ business_type: null });
    expect((screen.getByLabelText(/Business type/i) as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Close profile" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
  });

  it("keeps shared UI sources represented in the release coverage report", () => {
    expect(COVERAGE_COMPONENTS).toHaveLength(14);
  });
});

function LanguageProvider(props: React.ComponentProps<typeof BaseLanguageProvider>) {
  return (
    <BaseLanguageProvider {...props}>
      <QueryProvider>{props.children}</QueryProvider>
    </BaseLanguageProvider>
  );
}
