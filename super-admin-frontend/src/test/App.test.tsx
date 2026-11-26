import { transferableAbortController } from "node:util";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { NotificationDestination } from "@alphatrade/shared/api";
import App from "@/App";
import * as api from "@/api/superAdmin";

function LanguageProvider({
  children,
  fixedLanguage,
}: {
  children: ReactNode;
  fixedLanguage: "en";
}) {
  return (
    <BaseLanguageProvider fixedLanguage={fixedLanguage}>
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

type SuperTransitionAction = "users" | "orders" | "settings" | "feedback" | "back" | "forward";

const superTransitionSequences: ReadonlyArray<{
  name: string;
  actions: readonly SuperTransitionAction[];
}> = [
  {
    name: "operational-section-cycle",
    actions: ["users", "orders", "settings", "feedback"],
  },
  {
    name: "seeded-history-and-section-cycle",
    actions: ["back", "forward", "users", "orders", "settings"],
  },
];

const { logout, login, requestPasswordReset, resetPassword } = vi.hoisted(() => ({
  logout: vi.fn(),
  login: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
}));
const authState = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
const notificationState = vi.hoisted(() => ({ unreadCount: undefined as number | undefined }));

vi.mock("@alphatrade/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared")>();
  return {
    ...actual,
    useNotifications: () => ({
      data:
        notificationState.unreadCount === undefined
          ? undefined
          : { notifications: [], unreadCount: notificationState.unreadCount },
      error: null,
      isFetching: false,
      isLoading: false,
      isPending: false,
    }),
  };
});

vi.mock("@alphatrade/shared/auth", () => ({
  PASSWORD_MAX_LENGTH: 20,
  PASSWORD_MIN_LENGTH: 8,
  useAuth: () => ({
    loading: false,
    authReadState: "ready",
    user: authState.user,
    logout,
    login,
  }),
  authClient: { requestPasswordReset, resetPassword },
  isAuthServiceUnavailable: (cause: unknown) => cause instanceof TypeError,
  getAccessTokenClaims: () => ({
    super_admin_elevated: true,
    super_admin_elevated_until: Math.floor(Date.now() / 1000) + 900,
  }),
}));

vi.mock("@/api/superAdmin", () => ({
  users: vi.fn().mockResolvedValue({
    items: [
      {
        id: 1,
        access_version: 1,
        auth_user_id: "u1",
        name: "Buyer",
        email: "buyer@example.test",
        role: "buyer",
        status: "active",
        mfa_enabled: false,
      },
    ],
    totalCount: 1,
  }),
  audit: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  orders: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  settings: vi.fn().mockResolvedValue({
    values: {
      buyer_maintenance_mode: false,
      enable_inventory: true,
      outbox_flush_enabled: false,
      image_enhancement_model: "gemini-3.1-flash-lite-image",
      image_enhancement_api_key_configured: true,
      image_enhancement_allowed_models: [
        "gemini-3.1-flash-lite-image",
        "mai-image-2-5-flash",
        "mai-image-2-6-flash",
        "mai-image-2-7",
      ],
      image_enhancement_providers: [
        {
          id: "google-gemini",
          label: "Google Gemini",
          configured: true,
          supportsBatch: true,
          requestIntervalSeconds: 0,
          models: [{ id: "gemini-3.1-flash-lite-image", label: "Gemini 3.1 Flash Lite Image" }],
        },
        {
          id: "azure-mai",
          label: "Microsoft MAI",
          configured: true,
          supportsBatch: false,
          requestIntervalSeconds: 60,
          models: [
            { id: "mai-image-2-5-flash", label: "MAI Image 2.5 Flash" },
            { id: "mai-image-2-6-flash", label: "MAI Image 2.6 Flash (Preview)" },
            { id: "mai-image-2-7", label: "MAI Image 2.7 (Preview)" },
          ],
        },
      ],
    },
  }),
  health: vi.fn().mockResolvedValue({
    status: "healthy",
    checks: { database: "ok", auth_service: "ok", gemini: "not_configured" },
    settings: {},
    outboxPending: 0,
    imageEnhancement: { queued: 0, processing: 0, failed: 0, lastError: null },
  }),
  recoverySummary: vi.fn().mockResolvedValue({
    status: "healthy",
    checkedAt: "2026-08-22T00:00:00Z",
    recoveryQuarantine: false,
    checks: [],
    rpo: {},
    rto: {},
  }),
  recoveryPoints: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  recoveryJobs: vi.fn().mockResolvedValue({ items: [], totalCount: 0 }),
  recoveryJob: vi.fn(),
  imageEnhancementUsage: vi.fn().mockResolvedValue({
    dateFrom: "2026-08-01",
    dateTo: "2026-08-17",
    requested: 4,
    providerAttempts: 5,
    completed: 3,
    failed: 1,
    queued: 0,
    processing: 0,
    statusBreakdown: { completed: 3, failed: 1 },
    daily: [{ date: "2026-08-17", requested: 4, providerAttempts: 5, completed: 3, failed: 1 }],
  }),
  imageEnhancementAudit: vi
    .fn()
    .mockResolvedValue({ items: [], page: 1, limit: 25, totalCount: 0, nextPage: null }),
  communicationUsage: vi.fn().mockResolvedValue({
    dateFrom: "2026-08-01",
    dateTo: "2026-08-31",
    emailSent: 1247,
    smsSent: 683,
    totalSent: 1930,
  }),
  mailTransactions: vi.fn().mockResolvedValue({
    items: [],
    page: 1,
    limit: 25,
    totalCount: 0,
    nextPage: null,
    eventCounts: {},
  }),
  cockpitSummary: vi.fn().mockResolvedValue({
    generatedAt: "2026-08-19T00:00:00Z",
    period: { dateFrom: "2026-08-01", dateTo: "2026-08-19", mode: "current_month" },
    attention: {
      total: 1,
      critical: 0,
      warning: 1,
      info: 0,
      items: [
        {
          code: "pending_buyers",
          severity: "warning",
          count: 2,
          section: "users",
          label: "Pending buyers",
        },
      ],
    },
    buyers: {
      total: 8,
      active: 6,
      pending: 2,
      suspended: 0,
      disabled: 0,
      newDuringPeriod: 2,
      withOrdersDuringPeriod: 4,
      withoutRecentOrder: 2,
      recent: [],
    },
    orders: {
      total: 12,
      duringPeriod: 5,
      createdToday: 1,
      requiringAction: 1,
      grossOrderValue: "120000",
      periodGrossOrderValue: "45000",
      averageOrderValue: "9000",
      statusBreakdown: {
        submitted: 1,
        approved: 2,
        rejected: 1,
        processing: 2,
        dispatched: 2,
        delivered: 5,
        cancelled: 1,
      },
      recent: [],
    },
    catalog: {
      activeProducts: 10,
      inactiveProducts: 1,
      inStock: 8,
      outOfStock: 2,
      lowStock: 1,
      inventoryEnabled: true,
    },
    operations: {
      communications: {
        emailSent: 10,
        smsSent: 4,
        totalSent: 14,
        email: { pending: 1, processing: 0, failed: 0, completed: 0, oldestPendingAt: null },
        sms: { pending: 0, processing: 0, failed: 0, completed: 0, oldestPendingAt: null },
        dataAvailableFrom: "2026-08-01",
      },
      imageEnhancement: {
        pending: 0,
        processing: 0,
        failed: 0,
        completed: 0,
        oldestPendingAt: null,
      },
      mediaProcessing: {
        pending: 0,
        processing: 0,
        failed: 0,
        completed: 0,
        oldestPendingAt: null,
      },
      productUpload: { pending: 0, processing: 0, failed: 0, completed: 0, oldestPendingAt: null },
      queueHealth: "configured",
    },
    health: {
      status: "healthy",
      checks: {
        database: "ok",
        auth_service: "ok",
        object_storage: "ok",
        logs: "ok",
        email_provider: "configured",
        sms_provider: "delegated",
        gemini: "disabled",
      },
    },
    security: {
      failedLogins: 0,
      otpFailures: 0,
      passwordResetActivity: 0,
      suspendedDisabledAccounts: 0,
      activeSessions: 2,
      privilegedActions: 1,
    },
    recentActivity: [],
  }),
  databaseEntities: vi.fn().mockResolvedValue({
    entities: [
      {
        key: "system_settings",
        fields: ["key", "value_json"],
        searchFields: ["key"],
        filterFields: [],
        sortFields: ["key"],
        defaultSort: "key",
        actions: ["manage_settings"],
      },
    ],
  }),
  databaseRecords: vi.fn().mockResolvedValue({
    entity: "system_settings",
    items: [
      {
        id: "image_enhancement_api_key",
        values: { key: "image_enhancement_api_key", value_json: "[redacted]" },
        redactedFields: ["value_json"],
        truncatedFields: [],
      },
    ],
    page: 1,
    limit: 25,
    totalCount: 1,
    nextPage: null,
  }),
  logSources: vi.fn().mockResolvedValue({ sources: ["app", "auth-service"] }),
  logs: vi.fn().mockResolvedValue({
    service: "all",
    limit: 200,
    results: [
      {
        ts: "1720000000000000000",
        service: "app",
        level: "info",
        message: "request complete",
        labels: { correlation_id: "trace-123" },
      },
    ],
    cursor: "1720000000000000000",
  }),
  logTrace: vi.fn().mockResolvedValue({
    correlation_id: "trace-123",
    count: 1,
    duration_ms: 5,
    events: [
      { ts: "1720000000000000000", service: "app", level: "info", message: "request complete" },
    ],
  }),
  statusChange: vi.fn(),
  roleChange: vi.fn(),
  bulkStatusChange: vi.fn(),
  mfaReset: vi.fn(),
  passwordReset: vi.fn(),
  sessionsRevoke: vi.fn(),
  overrideOrder: vi.fn(),
  saveSettings: vi.fn(),
  reprocessImageEnhancements: vi.fn(),
  outboxRetry: vi.fn(),
  startRecoveryOperation: vi.fn(),
  stageRecoveryPoint: vi.fn(),
  validateRecoveryJob: vi.fn(),
  exportAudit: vi.fn(),
  exportLogs: vi.fn(),
}));

vi.mock("@alphatrade/shared/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@alphatrade/shared/api")>();
  return {
    ...actual,
  };
});

vi.mock("@alphatrade/shared/components/common/NotificationMenu", () => ({
  default: ({
    onNavigate,
    onClose,
  }: {
    onNavigate: (destination: NotificationDestination) => void;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Mock notifications">
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "order", orderNumber: "AT-SUPER-7" });
          onClose();
        }}
      >
        Notify order
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "buyer", buyerId: 7 });
          onClose();
        }}
      >
        Notify buyer
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "feedback", feedbackId: 72 });
          onClose();
        }}
      >
        Notify feedback
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "productImage", productId: 19 });
          onClose();
        }}
      >
        Notify product image
      </button>
      <button
        type="button"
        onClick={() => {
          onNavigate({ kind: "mediaAsset", assetId: 23 });
          onClose();
        }}
      >
        Notify media asset
      </button>
    </div>
  ),
}));

vi.mock("@/components/FeedbackPanel", () => ({
  default: ({ selectedFeedbackId }: { selectedFeedbackId: number | null }) => (
    <div data-testid="feedback-panel">Selected feedback: {selectedFeedbackId ?? "none"}</div>
  ),
}));

describe("super-admin portal", () => {
  beforeEach(() => {
    const controller = transferableAbortController();
    vi.stubGlobal("AbortController", controller.constructor);
    vi.stubGlobal("AbortSignal", controller.signal.constructor);
    vi.clearAllMocks();
    authState.user = {
      id: 6,
      email: "superadmin@e2e.test",
      name: "Super Admin",
      role: "super_admin",
      status: "active",
    };
    notificationState.unreadCount = undefined;
    window.localStorage.clear();
    window.history.replaceState(null, "", "/?section=overview");
  });
  afterEach(() => cleanup());

  async function confirmImageReprocess() {
    fireEvent.click(await screen.findByRole("link", { name: "AI image enhancement" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reprocess selected products" }));
    fireEvent.change(screen.getByLabelText("Product IDs"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for this privileged action"), {
      target: { value: "Review image provider status" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Type REPROCESS 1 PRODUCTS/), {
      target: { value: "REPROCESS 1 PRODUCTS" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
  }

  it("keeps Super Admin credential feedback generic and reset validation actionable", async () => {
    authState.user = null;
    login.mockRejectedValueOnce(new Error("INVALID_CREDENTIALS"));
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText("Business email"), {
      target: { value: "superadmin@example.test" },
    });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "email, mobile number, or password is incorrect",
    );
    expect(screen.queryByText("INVALID_CREDENTIALS")).toBeNull();

    fireEvent.change(screen.getByLabelText("Business email"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Enter your business email address first",
    );
    expect(document.activeElement).toBe(screen.getByLabelText("Business email"));
    expect(requestPasswordReset).not.toHaveBeenCalled();

    requestPasswordReset.mockResolvedValueOnce({
      data: null,
      error: { message: "No account exists for this email" },
    });
    fireEvent.change(screen.getByLabelText("Business email"), {
      target: { value: "unknown@example.test" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Forgot password?" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't submit the password reset request",
    );
    expect(screen.queryByText("No account exists for this email")).toBeNull();
  });

  it("loads each operational workspace", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(screen.queryByRole("combobox", { name: "Language" })).toBeNull();
    await screen.findByRole("heading", { name: "Overview", level: 1 });
    expect(await screen.findByRole("heading", { name: "Needs attention", level: 2 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Business summary" })).toBeTruthy();

    for (const section of [
      "All users",
      "Orders",
      "Database operations",
      "Live logs",
      "Audit logs",
      "Communication Usage",
      "System settings",
      "System health",
      "Backup & Recovery",
    ]) {
      fireEvent.click(screen.getByRole("link", { name: section }));
      await waitFor(
        () => expect(screen.getByRole("heading", { name: section, level: 1 })).toBeTruthy(),
        { timeout: 5000 },
      );
    }
    expect(api.users).toHaveBeenCalled();
    expect(api.audit).toHaveBeenCalled();
    expect(api.settings).toHaveBeenCalled();
    expect(api.health).toHaveBeenCalled();
    expect(api.databaseEntities).toHaveBeenCalled();
    expect(api.logSources).toHaveBeenCalled();
    expect(api.communicationUsage).toHaveBeenCalled();
    expect(api.cockpitSummary).toHaveBeenCalled();
  });

  it.each([
    {
      section: "users",
      label: "the user directory",
      fail: (cause: RequestError) => vi.mocked(api.users).mockRejectedValueOnce(cause),
    },
    {
      section: "orders",
      label: "orders",
      fail: (cause: RequestError) => vi.mocked(api.orders).mockRejectedValueOnce(cause),
    },
    {
      section: "audit",
      label: "audit events",
      fail: (cause: RequestError) => vi.mocked(api.audit).mockRejectedValueOnce(cause),
    },
    {
      section: "settings",
      label: "system settings",
      fail: (cause: RequestError) => vi.mocked(api.settings).mockRejectedValueOnce(cause),
    },
    {
      section: "health",
      label: "system health",
      fail: (cause: RequestError) => vi.mocked(api.health).mockRejectedValueOnce(cause),
    },
  ])("reports a safe $section read failure", async ({ section, label, fail }) => {
    window.history.replaceState(null, "", `/?section=${section}`);
    fail(new RequestError("Private upstream details", 503, null, null, "read-ref"));
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(`Could not load ${label}.`);
    expect(alert.textContent).toContain("read-ref");
    expect(screen.queryByText("Private upstream details")).toBeNull();
    if (section === "settings")
      expect(screen.queryByLabelText("Order webhook receiver URL")).toBeNull();
  });

  it("distinguishes a successful empty directory from a failed initial read", async () => {
    window.history.replaceState(null, "", "/?section=users");
    vi.mocked(api.users).mockResolvedValueOnce({
      items: [],
      totalCount: 0,
      page: 1,
      limit: 10,
      nextPage: null,
    });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("No users match the current search.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not treat omitted runtime settings as false values", async () => {
    window.history.replaceState(null, "", "/?section=settings");
    vi.mocked(api.settings).mockResolvedValueOnce({ values: {} });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(
      await screen.findByText("System settings are incomplete. Refresh data before editing."),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Buyer maintenance mode" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("labels retained directory data as stale after a failed refresh", async () => {
    window.history.replaceState(null, "", "/?section=users");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("buyer@example.test", { selector: "small" })).toBeTruthy();
    vi.mocked(api.users).mockRejectedValueOnce(
      new RequestError("Private upstream details", 503, null, null, "stale-ref"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Showing the last loaded information.");
    expect(alert.textContent).toContain("stale-ref");
    expect(screen.getByText("buyer@example.test", { selector: "small" })).toBeTruthy();
    expect(screen.queryByText("Private upstream details")).toBeNull();
  });

  it("hides cached directory data when access is denied", async () => {
    window.history.replaceState(null, "", "/?section=users");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("buyer@example.test", { selector: "small" })).toBeTruthy();
    vi.mocked(api.users).mockRejectedValueOnce(
      new RequestError("Private authorization details", 403, null, null, "denied-ref"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Access to this section is unavailable.");
    expect(alert.textContent).not.toContain("last loaded");
    expect(screen.queryByText("buyer@example.test", { selector: "small" })).toBeNull();
    expect(screen.queryByText("No users match")).toBeNull();
    expect(screen.queryByText("Private authorization details")).toBeNull();
  });

  it("maps known settings validation and keeps the unsaved value for correction", async () => {
    window.history.replaceState(null, "", "/?section=settings");
    vi.mocked(api.saveSettings).mockRejectedValueOnce(
      new RequestError("Private server details", 422, null, {
        errors: [
          {
            field: "values.order_webhook_receiver_url",
            code: "invalid_setting",
            message: "Private server validation details",
          },
        ],
      }),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const receiver = await screen.findByLabelText("Order webhook receiver URL");
    fireEvent.change(receiver, { target: { value: "http://receiver.example.test" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Reason for this privileged action"), {
      target: { value: "Correct the receiver address" },
    });
    fireEvent.change(dialog.getByLabelText(/Type APPLY SETTINGS/), {
      target: { value: "APPLY SETTINGS" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    await dialog.findByText(
      "Order webhook receiver URL: use HTTPS without credentials, query parameters, or a fragment.",
    );
    expect(receiver).toHaveProperty("value", "http://receiver.example.test");
    expect(dialog.queryByText(/Private (server|validation)/)).toBeNull();
  });

  it("opens and closes queue diagnostics through URL state while retaining other parameters", async () => {
    window.history.replaceState(null, "", "/?section=overview&retain=1");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Business summary" });

    fireEvent.click(screen.getByRole("link", { name: /Email unknown/ }));
    const detailHeading = await screen.findByRole("heading", {
      name: "Email diagnostics",
    });
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("cockpitQueue")).toBe("email");
      expect(params.get("retain")).toBe("1");
    });
    expect(document.activeElement).toBe(detailHeading);

    fireEvent.click(screen.getByRole("button", { name: "Close queue diagnostics" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.has("cockpitQueue")).toBe(false);
      expect(params.get("retain")).toBe("1");
    });
    expect(document.activeElement).toBe(screen.getByRole("link", { name: /Email unknown/ }));
    expect(screen.queryByRole("heading", { name: "Email diagnostics" })).toBeNull();
  });

  it("uses native cockpit links to navigate with their supported buyer filters", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Business summary" });
    fireEvent.click(screen.getByRole("link", { name: /View buyer accounts/ }));

    await screen.findByRole("heading", { name: "All users", level: 1 });
    const params = new URLSearchParams(window.location.search);
    expect(params.get("section")).toBe("users");
    expect(params.get("userRole")).toBe("buyer");
    expect(params.has("userSearch")).toBe(false);
    expect(params.has("userPage")).toBe(false);
  });

  it("supports an accessible persistent collapsed sidebar", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Overview", level: 1 });

    fireEvent.click(screen.getByRole("button", { name: "Collapse navigation" }));

    expect(screen.getByRole("link", { name: "All users" }).getAttribute("aria-label")).toBe(
      "All users",
    );
    expect(
      screen.getByRole("button", { name: "Expand navigation" }).getAttribute("aria-expanded"),
    ).toBe("false");
    expect(document.querySelector("#super-admin-navigation")?.className).toContain("md:w-full");
    expect(window.localStorage.getItem("atc.superadmin.sidebarCollapsed")).toBe("1");
  });

  it("exposes the live unread notification count and trigger relationship", async () => {
    notificationState.unreadCount = 12;
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    await screen.findByRole("heading", { name: "Overview", level: 1 });
    const trigger = screen.getByRole("button", { name: "Notifications (12)" });
    expect(trigger.getAttribute("aria-controls")).toBe("notification-menu-6");
    expect(screen.getByText("9+").getAttribute("aria-hidden")).toBe("true");

    fireEvent.click(trigger);
    expect(await screen.findByRole("dialog", { name: "Mock notifications" })).toBeTruthy();
  });

  it("opens the user picker from the explicit Open as Buyer action", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Overview", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Support access" }));
    fireEvent.click(screen.getByRole("button", { name: "Open as Buyer" }));
    expect(await screen.findByRole("dialog", { name: "Open as Buyer" })).toBeTruthy();
  });

  it("[NAV-SUPER-001 NAV-SUPER-005] derives route filters from the URL and follows later history changes", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=users&userPage=2&userSearch=Acme&userStatus=pending_approval",
    );
    window.history.pushState(null, "", "/?section=orders&orderPage=3&orderSearch=AT-123");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    await screen.findByRole("heading", { name: "Orders", level: 1 });
    await waitFor(() =>
      expect(api.orders).toHaveBeenCalledWith(
        { page: 3, search: "AT-123", decision: "" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );

    window.history.back();
    await screen.findByRole("heading", { name: "All users", level: 1 });
    await waitFor(() =>
      expect(api.users).toHaveBeenCalledWith(
        { page: 2, search: "Acme", role: "", status: "pending_approval" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );

    window.history.forward();
    await screen.findByRole("heading", { name: "Orders", level: 1 });
    expect(window.location.search).toContain("orderPage=3");
  });

  it("[NAV-SUPER-002] routes typed notifications to the supported Super Admin workspaces", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify order" }));
    await waitFor(() => {
      expect(open).toHaveBeenCalledTimes(1);
    });
    expect(new URL(open.mock.calls[0][0] as string).searchParams.get("orderNumber")).toBe(
      "AT-SUPER-7",
    );
    expect(open.mock.calls[0][1]).toBe("_blank");

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify buyer" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(new URL(open.mock.calls[1][0] as string).searchParams.get("buyerId")).toBe("7");

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify feedback" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("feedback");
      expect(params.get("feedbackId")).toBe("72");
    });
    expect(await screen.findByText("Selected feedback: 72")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify product image" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(3));
    expect(new URL(open.mock.calls[2][0] as string).searchParams.get("productId")).toBe("19");

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify media asset" }));
    await waitFor(() => expect(open).toHaveBeenCalledTimes(4));
    expect(new URL(open.mock.calls[3][0] as string).searchParams.get("mediaAssetId")).toBe("23");
  });

  it("[NAV-SUPER-003 NAV-SUPER-004] keeps a complete notification destination behind the dirty settings guard", async () => {
    window.history.replaceState(null, "", "/?section=settings");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "System settings", level: 1 });
    fireEvent.click(await screen.findByRole("checkbox", { name: "Buyer maintenance mode" }));

    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: "Notify feedback" }));

    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("settings");
      expect(params.get("feedbackId")).toBeNull();
    });
    expect(screen.getByRole("button", { name: "Discard changes" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await waitFor(() => {
      const params = new URLSearchParams(window.location.search);
      expect(params.get("section")).toBe("feedback");
      expect(params.get("feedbackId")).toBe("72");
    });
    expect(await screen.findByText("Selected feedback: 72")).toBeTruthy();
  });

  it("applies custom UTC reporting dates and keeps the applied interval visible", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Overview", level: 1 });
    fireEvent.change(screen.getByRole("combobox", { name: "Reporting period" }), {
      target: { value: "custom" },
    });
    fireEvent.change(screen.getByLabelText("Start date · UTC"), {
      target: { value: "2026-08-01" },
    });
    fireEvent.change(screen.getByLabelText("End date · UTC"), {
      target: { value: "2026-08-17" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply period" }));
    await waitFor(() =>
      expect(api.cockpitSummary).toHaveBeenLastCalledWith(
        { date_from: "2026-08-01", date_to: "2026-08-17" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
    expect(screen.getByText(/Showing 01 Aug 2026 – 19 Aug 2026 UTC/)).toBeTruthy();
  });

  it("keeps the successful overview visible and its refresh control focused during a same-period refresh", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    await screen.findByRole("heading", { name: "Business summary" });
    let resolveRefresh!: (value: Awaited<ReturnType<typeof api.cockpitSummary>>) => void;
    vi.mocked(api.cockpitSummary).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    const refresh = screen.getByRole("button", { name: "Refresh overview" });
    refresh.focus();
    fireEvent.click(refresh);

    expect(screen.getByRole("heading", { name: "Business summary" })).toBeTruthy();
    await waitFor(() => expect(refresh.getAttribute("aria-disabled")).toBe("true"));
    expect(document.activeElement).toBe(refresh);
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBe(refresh);

    resolveRefresh(await vi.mocked(api.cockpitSummary).mock.results[0]!.value);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Refresh overview" }).getAttribute("aria-disabled"),
      ).toBe("false"),
    );
  });

  it("filters communication usage by date range and month and renders metric cards", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(screen.getByRole("link", { name: "Communication Usage" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Communication Usage", level: 2 })).toBeTruthy(),
    );
    expect(await screen.findByText("Emails accepted by provider")).toBeTruthy();
    expect(screen.getByText("SMS accepted by provider")).toBeTruthy();
    expect(screen.getByText("Total accepted by providers")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    fireEvent.change(screen.getByLabelText("Select Month"), { target: { value: "2026-08" } });
    fireEvent.click(screen.getByRole("button", { name: "Run Report" }));
    await waitFor(() =>
      expect(api.communicationUsage).toHaveBeenLastCalledWith(
        { month: "2026-08" },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it("shows redacted database records and routes management through an existing workflow", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "Database operations" }));
    expect(await screen.findByText("image_enhancement_api_key")).toBeTruthy();
    expect(screen.getAllByText("Redacted").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: /Manage records/ }));
    await screen.findByRole("heading", { name: "System settings", level: 1 });
  });

  it("filters AI enhancement usage by date range and renders the report", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "AI image enhancement" }));
    expect(
      await screen.findByRole("heading", { name: "Enhancement usage", level: 2 }),
    ).toBeTruthy();
    expect((await screen.findAllByText("Provider attempts")).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-08-01" } });
    fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-08-17" } });
    fireEvent.click(screen.getByRole("button", { name: "Run report" }));
    await waitFor(() =>
      expect(api.imageEnhancementUsage).toHaveBeenLastCalledWith(
        {
          date_from: "2026-08-01",
          date_to: "2026-08-17",
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it("validates product IDs in an in-app dialog before opening privileged confirmation", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "AI image enhancement" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reprocess selected products" }));
    const input = screen.getByLabelText("Product IDs");
    expect(input.getAttribute("name")).toBe("reprocess-product-ids");
    expect(input.getAttribute("autocomplete")).toBe("off");

    fireEvent.change(input, { target: { value: "0, invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("alert").textContent).toMatch(/1–100 positive product IDs/);

    fireEvent.change(input, { target: { value: "4, 5, 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Type REPROCESS 2 PRODUCTS to confirm")).toBeTruthy();
    expect(api.reprocessImageEnhancements).not.toHaveBeenCalled();
  });

  it("blocks duplicate reprocessing after an unknown request outcome", async () => {
    vi.mocked(api.reprocessImageEnhancements).mockRejectedValueOnce(
      new RequestError("private provider response", 503, "TEMPORARY_FAILURE", null, "req-unknown"),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "AI image enhancement" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reprocess selected products" }));
    fireEvent.change(screen.getByLabelText("Product IDs"), { target: { value: "4, 5" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for this privileged action"), {
      target: { value: "Retry after reviewing image status" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Type REPROCESS 2 PRODUCTS/), {
      target: { value: "REPROCESS 2 PRODUCTS" },
    });
    const confirm = within(dialog).getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);

    const alert = await within(dialog).findByRole("alert");
    expect(alert.textContent).toContain("Review the image audit before starting another request.");
    expect(alert.textContent).not.toContain("private provider response");
    await waitFor(() => expect((confirm as HTMLButtonElement).disabled).toBe(true));
    expect(api.reprocessImageEnhancements).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    expect(api.reprocessImageEnhancements).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      error: new RequestError("private response", 409, "IMAGE_DISPATCH_UNCERTAIN", null, "req-1"),
      message:
        /No jobs were queued because an earlier provider request may already have been accepted/,
    },
    {
      error: new RequestError("private response", 422, "INVALID_REQUEST", null, "req-2"),
      message: /The reprocess request was rejected before queuing/,
    },
  ])("shows safe reprocessing validation guidance: $error.code", async ({ error, message }) => {
    vi.mocked(api.reprocessImageEnhancements).mockRejectedValueOnce(error);
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    await confirmImageReprocess();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(message);
    expect(alert.textContent).not.toContain("private response");
  });

  it.each([
    {
      result: { ok: true, queued: 1, products: 1 },
      message:
        "1 image enhancement job queued. Processing is not complete; review the audit status.",
    },
    {
      result: { ok: true, queued: 0, products: 1 },
      message:
        "No image enhancement jobs were queued. Review their current status before reprocessing.",
    },
    {
      result: { ok: true } as Awaited<ReturnType<typeof api.reprocessImageEnhancements>>,
      message: "Reprocess request accepted. Check the image audit for current status.",
    },
  ])("reports the reprocessing outcome: $message", async ({ result, message }) => {
    vi.mocked(api.reprocessImageEnhancements).mockResolvedValueOnce(result);
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    await confirmImageReprocess();

    expect(await screen.findByText(message)).toBeTruthy();
  });

  it("refreshes system health after a successful privileged action", async () => {
    vi.mocked(api.outboxRetry).mockResolvedValueOnce({ ok: true, retried: 0 });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "System health" }));
    await screen.findByRole("heading", { name: "System health", level: 1 });
    const healthCalls = vi.mocked(api.health).mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "Retry failed mail" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for this privileged action"), {
      target: { value: "Retry mail after confirming provider status" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Type RETRY OUTBOX/), {
      target: { value: "RETRY OUTBOX" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(api.outboxRetry).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(vi.mocked(api.health).mock.calls.length).toBeGreaterThan(healthCalls),
    );
  });

  it("marks partial health checks incomplete and refreshes health without retrying mail", async () => {
    vi.mocked(api.health).mockResolvedValueOnce({
      status: "ok",
      checks: { database: "unknown" },
      settings: {},
      outboxPending: 0,
      outboxFailed: 0,
      imageEnhancement: { queued: 0, processing: 0, failed: 0, lastError: null },
    } as Awaited<ReturnType<typeof api.health>>);
    window.history.replaceState(null, "", "/?section=health");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/Health checks are incomplete\. Not reported:/)).toBeTruthy();
    const unknownCheck = screen.getByText("unknown").closest("article");
    expect(unknownCheck?.querySelector("span")?.className).toContain("bg-warning");
    const callsBeforeRefresh = vi.mocked(api.health).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh health" }));
    await waitFor(() =>
      expect(vi.mocked(api.health).mock.calls.length).toBe(callsBeforeRefresh + 1),
    );
    expect(api.outboxRetry).not.toHaveBeenCalled();
  });

  it("keeps unknown cockpit health neutral in both overview and detail", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("Services & queues: healthy")).toBeTruthy();
    const result = vi
      .mocked(api.cockpitSummary)
      .mock.results.find((entry) => entry.type === "return");
    const currentSummary = await result?.value;
    if (!currentSummary) throw new Error("Expected the cockpit summary read to complete.");
    vi.mocked(api.cockpitSummary).mockResolvedValueOnce({
      ...currentSummary,
      health: { ...currentSummary.health, status: "unknown" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh overview" }));
    const overviewStatus = await screen.findByText("Services & queues: unknown");
    expect(overviewStatus.className).toContain("bg-surface-subtle");
    expect(overviewStatus.className).not.toContain("bg-success-soft");

    fireEvent.click(screen.getByText("Service checks and log sample"));
    const healthRegion = screen.getByRole("region", { name: "Services & queues status" });
    const detailStatus = within(healthRegion).getByText("unknown");
    expect(detailStatus.className).toContain("bg-surface-subtle");
    expect(detailStatus.className).not.toContain("bg-success-soft");
  });

  it("downgrades a healthy cockpit summary when dependency checks are missing", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("Services & queues: healthy")).toBeTruthy();
    const result = vi
      .mocked(api.cockpitSummary)
      .mock.results.find((entry) => entry.type === "return");
    const currentSummary = await result?.value;
    if (!currentSummary) throw new Error("Expected the cockpit summary read to complete.");
    vi.mocked(api.cockpitSummary).mockResolvedValueOnce({
      ...currentSummary,
      health: { status: "healthy", checks: { database: "ok" } },
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh overview" }));
    const overviewStatus = await screen.findByText("Services & queues: unknown");
    expect(overviewStatus.className).not.toContain("bg-success-soft");

    fireEvent.click(screen.getByText("Service checks and log sample"));
    expect(screen.getByText(/Dependency checks are incomplete\. Not reported:/)).toBeTruthy();
  });

  it("describes cockpit communication totals as provider accepted, not delivered", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const summaryText = await screen.findByText(
      /provider-accepted communications in the selected period/i,
    );
    fireEvent.click(summaryText);

    expect(screen.getByText("Communications accepted by providers")).toBeTruthy();
    expect(screen.getByText("Email provider accepted")).toBeTruthy();
    expect(screen.getByText("SMS provider accepted")).toBeTruthy();
    expect(screen.getByText("Total provider accepted")).toBeTruthy();
    expect(screen.getByText(/acceptance does not confirm delivery to the recipient/i)).toBeTruthy();
  });

  it("keeps the last cockpit summary and hides raw errors after a failed refresh", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    expect(await screen.findByText("Services & queues: healthy")).toBeTruthy();
    vi.mocked(api.cockpitSummary).mockRejectedValueOnce(
      new RequestError("Private upstream details", 503, null, null, "cockpit-read-ref"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh overview" }));

    const alert = await screen.findByText(/Refresh failed\. Showing the last successful summary/);
    expect(alert.textContent).toContain("cockpit-read-ref");
    expect(screen.getByText("Services & queues: healthy")).toBeTruthy();
    expect(screen.queryByText("Private upstream details")).toBeNull();
  });

  it("names search and audit filters and disables browser autocomplete", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "All users" }));
    const userSearch = screen.getByRole("textbox", { name: "Search users" });
    expect(userSearch.getAttribute("name")).toBe("user-search");
    expect(userSearch.getAttribute("autocomplete")).toBe("off");

    fireEvent.click(screen.getByRole("link", { name: "Audit logs" }));
    const auditEventType = screen.getByRole("textbox", { name: "Event type" });
    expect(auditEventType.getAttribute("name")).toBe("audit-event-type");
    expect(auditEventType.getAttribute("autocomplete")).toBe("off");
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));
    expect(api.exportAudit).toHaveBeenCalledWith(expect.anything(), "json");
  });

  it("shows date and time for audit log entries", async () => {
    vi.mocked(api.audit).mockResolvedValueOnce({
      items: [
        {
          source: "auth",
          event_type: "super_admin_otp_verified",
          outcome: "success",
          actor_id: 6,
          target_id: null,
          reason: null,
          created_at: "2026-08-26T09:07:05Z",
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 1,
      nextPage: null,
    });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "Audit logs" }));
    await screen.findByText("super_admin_otp_verified");

    const timestamp = document.querySelector('time[datetime="2026-08-26T09:07:05Z"]');
    expect(timestamp).not.toBeNull();
    expect(timestamp?.textContent).toMatch(/\d{1,2}:\d{2}:\d{2}/);
  });

  it("lists every order status while keeping overrides limited to eligible decisions", async () => {
    vi.mocked(api.orders).mockResolvedValueOnce({
      items: [
        {
          id: 1,
          order_number: "AT-ALL-ORDERS-SUBMITTED",
          business: "Buyer One",
          contact: "Contact One",
          status: "submitted",
          total: "100.00",
          currency: "LKR",
          item_count: 1,
          created_at: "2026-08-22T00:00:00Z",
          impact: null,
        },
        {
          id: 2,
          order_number: "AT-ALL-ORDERS-APPROVED",
          business: "Buyer Two",
          contact: "Contact Two",
          status: "approved",
          total: "200.00",
          currency: "LKR",
          item_count: 2,
          created_at: "2026-08-21T00:00:00Z",
          impact: {
            next_status: "rejected",
            inventory: "release_reservation",
            buyer_notification: true,
            email_outbox: true,
            sms_outbox: true,
            invoice: "revoke",
          },
        },
        {
          id: 3,
          order_number: "AT-ALL-ORDERS-CANCELLED",
          business: "Buyer Three",
          contact: "Contact Three",
          status: "cancelled",
          total: "300.00",
          currency: "LKR",
          item_count: 3,
          created_at: "2026-08-20T00:00:00Z",
          impact: null,
        },
      ],
      page: 1,
      limit: 10,
      totalCount: 3,
      nextPage: null,
    });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "Orders" }));

    expect(await screen.findByText("AT-ALL-ORDERS-SUBMITTED")).toBeTruthy();
    expect(screen.getAllByText("Submitted").length).toBeGreaterThan(1);
    expect(screen.getByText("Approved", { selector: "td" })).toBeTruthy();
    expect(screen.getByText("Cancelled", { selector: "td" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Override order decision" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Override order decision" }));
    expect(screen.getByRole("heading", { name: "Override order decision" })).toBeTruthy();
  });

  it("monitors, pauses, exports, and traces live logs", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "Live logs" }));
    expect(await screen.findByText("request complete")).toBeTruthy();
    expect(document.querySelector("time")?.textContent).toMatch(/\d{1,2}:\d{2}:\d{2}/);
    const liveButton = screen.getByRole("button", { name: "Pause live logs" });
    expect(liveButton.getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.getByText(
        "JSON export includes INFO-level logs only. The level filter does not affect exports.",
      ),
    ).toBeTruthy();
    fireEvent.click(liveButton);
    expect(
      screen.getByRole("button", { name: "Resume live logs" }).getAttribute("aria-pressed"),
    ).toBe("false");
    vi.mocked(api.exportLogs).mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));
    expect(api.exportLogs).toHaveBeenCalled();
    expect(
      await screen.findByText(
        "No INFO-level logs matched the export filters. No file was downloaded.",
      ),
    ).toBeTruthy();
    vi.mocked(api.exportLogs).mockRejectedValueOnce(new Error("Export failed"));
    fireEvent.click(screen.getByRole("button", { name: "Export JSON" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Unable to export system logs.",
    );
    fireEvent.click(screen.getByRole("button", { name: "trace-123" }));
    await waitFor(() =>
      expect(api.logTrace).toHaveBeenCalledWith(
        "trace-123",
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      ),
    );
  });

  it("submits only editable settings with reason and typed confirmation", async () => {
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.click(await screen.findByRole("link", { name: "System settings" }));
    await screen.findByRole("heading", { name: "System settings", level: 1 });
    expect(screen.getByText(/Delivery is disabled/)).toBeTruthy();
    expect(screen.getByRole("option", { name: /MAI Image 2.6 Flash \(Preview\)/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /MAI Image 2.7 \(Preview\)/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Order webhook receiver URL"), {
      target: { value: "https://receiver.example/orders" },
    });
    fireEvent.change(screen.getByLabelText("Default image enhancement model"), {
      target: { value: "mai-image-2-7" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Approved runtime configuration update" },
    });
    fireEvent.change(screen.getByLabelText(/Type APPLY SETTINGS/), {
      target: { value: "APPLY SETTINGS" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.saveSettings).toHaveBeenCalled());
    const [values, confirmation] = vi.mocked(api.saveSettings).mock.calls[0];
    expect(values).not.toHaveProperty("image_enhancement_api_key_configured");
    expect(values).not.toHaveProperty("image_enhancement_allowed_models");
    expect(values).not.toHaveProperty("image_enhancement_providers");
    expect(values.image_enhancement_model).toBe("mai-image-2-7");
    expect(values.order_webhook_receiver_url).toBe("https://receiver.example/orders");
    expect(values).not.toHaveProperty("order_webhook_enabled");
    expect(confirmation).toEqual({
      reason: "Approved runtime configuration update",
      confirmation: "APPLY SETTINGS",
    });
  });

  it("keeps dirty settings on refresh cancellation and reloads only after discard", async () => {
    window.history.replaceState(null, "", "/?section=settings");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const model = (await screen.findByLabelText(
      "Default image enhancement model",
    )) as HTMLSelectElement;
    await waitFor(() => expect(model.value).toBe("gemini-3.1-flash-lite-image"));
    fireEvent.change(model, { target: { value: "mai-image-2-5-flash" } });
    const initialCalls = vi.mocked(api.settings).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    const warning = screen.getByRole("dialog", { name: "You have unsaved settings changes." });
    expect(vi.mocked(api.settings).mock.calls.length).toBe(initialCalls);
    fireEvent.click(within(warning).getByRole("button", { name: "Cancel" }));
    expect(model.value).toBe("mai-image-2-5-flash");
    expect(vi.mocked(api.settings).mock.calls.length).toBe(initialCalls);
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard and refresh" }));
    await waitFor(() => expect(vi.mocked(api.settings).mock.calls.length).toBe(initialCalls + 1));
    await waitFor(() => expect(model.value).toBe("gemini-3.1-flash-lite-image"));
    expect(screen.queryByRole("dialog")).toBeNull();
    const cleanCalls = vi.mocked(api.settings).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    await waitFor(() => expect(vi.mocked(api.settings).mock.calls.length).toBe(cleanCalls + 1));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("clears dirty settings only after a successful save so refresh and navigation need no discard", async () => {
    window.history.replaceState(null, "", "/?section=settings");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const model = (await screen.findByLabelText(
      "Default image enhancement model",
    )) as HTMLSelectElement;
    await waitFor(() => expect(model.value).toBe("gemini-3.1-flash-lite-image"));
    fireEvent.change(model, { target: { value: "mai-image-2-5-flash" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Approved runtime configuration update" },
    });
    fireEvent.change(screen.getByLabelText(/Type APPLY SETTINGS/), {
      target: { value: "APPLY SETTINGS" },
    });
    const initialCalls = vi.mocked(api.settings).mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(vi.mocked(api.settings).mock.calls.length).toBe(initialCalls + 1));
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(vi.mocked(api.settings).mock.calls.length).toBe(initialCalls + 2));
    fireEvent.click(screen.getByRole("link", { name: "All users" }));
    await screen.findByRole("heading", { name: "All users", level: 1 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("pushes native sidebar destinations, preserves filters, and guards dirty settings", async () => {
    window.history.replaceState(null, "", "/?section=settings&logSearch=timeout&keep=1");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const model = await screen.findByLabelText("Default image enhancement model");
    await waitFor(() =>
      expect((model as HTMLSelectElement).value).toBe("gemini-3.1-flash-lite-image"),
    );
    fireEvent.change(model, { target: { value: "mai-image-2-5-flash" } });
    fireEvent.click(screen.getByRole("link", { name: "All users" }));
    expect(new URLSearchParams(window.location.search).get("section")).toBe("settings");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect((model as HTMLSelectElement).value).toBe("mai-image-2-5-flash");
    fireEvent.click(screen.getByRole("link", { name: "All users" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    await screen.findByRole("heading", { name: "All users", level: 1 });
    expect(new URLSearchParams(window.location.search).get("logSearch")).toBe("timeout");
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
    window.history.back();
    await screen.findByRole("heading", { name: "System settings", level: 1 });
    window.history.forward();
    await screen.findByRole("heading", { name: "All users", level: 1 });
  });

  it("explains an unconfirmed privileged action, retains input, and names the successful retry", async () => {
    vi.mocked(api.saveSettings).mockRejectedValueOnce(new Error("Save failed; retry the request."));
    window.history.replaceState(null, "", "/?section=settings");
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const model = (await screen.findByLabelText(
      "Default image enhancement model",
    )) as HTMLSelectElement;
    await waitFor(() => expect(model.value).toBe("gemini-3.1-flash-lite-image"));
    fireEvent.change(model, { target: { value: "mai-image-2-5-flash" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    const dialog = screen.getByRole("dialog");
    const reason = within(dialog).getByLabelText(
      "Reason for this privileged action",
    ) as HTMLTextAreaElement;
    const confirmation = within(dialog).getByLabelText(/Type APPLY SETTINGS/) as HTMLInputElement;
    fireEvent.change(reason, { target: { value: "Approved runtime configuration update" } });
    fireEvent.change(confirmation, { target: { value: "APPLY SETTINGS" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "We could not confirm whether Save settings completed. Refresh the current state before trying again.",
    );
    expect(reason.value).toBe("Approved runtime configuration update");
    expect(confirmation.value).toBe("APPLY SETTINGS");
    expect(model.value).toBe("mai-image-2-5-flash");
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.saveSettings).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Save settings completed successfully.")).toBeTruthy();
    expect(window.dispatchEvent(new Event("beforeunload", { cancelable: true }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(within(screen.getByRole("dialog")).queryByRole("alert")).toBeNull();
  });

  it.each(superTransitionSequences)(
    "[NAV-SUPER-001 NAV-SUPER-002 NAV-SUPER-003 NAV-SUPER-005] preserves Super Admin route invariants for $name",
    async ({ actions }) => {
      window.history.replaceState(null, "", "/?section=users&userPage=2");
      if (actions.includes("back")) {
        window.history.pushState(null, "", "/?section=orders&orderPage=3");
      }
      render(
        <LanguageProvider fixedLanguage="en">
          <App />
        </LanguageProvider>,
      );

      const sectionLabels: Record<string, string> = {
        overview: "Overview",
        users: "All users",
        orders: "Orders",
        settings: "System settings",
        feedback: "Feedback",
      };
      const assertInvariant = async () => {
        await waitFor(() => {
          const params = new URLSearchParams(window.location.search);
          const section = params.get("section") ?? "overview";
          const currentButton = screen
            .getAllByRole("link", { name: sectionLabels[section] })
            .find((button) => button.getAttribute("aria-current") === "page");
          expect(currentButton).toBeTruthy();
          expect(params.has("feedbackId")).toBe(screen.queryByTestId("feedback-panel") !== null);
          if (section === "settings") {
            expect(screen.getByRole("heading", { name: "System settings", level: 1 })).toBeTruthy();
          }
        });
      };

      await assertInvariant();
      for (const action of actions) {
        switch (action) {
          case "users":
            fireEvent.click(screen.getByRole("link", { name: "All users" }));
            break;
          case "orders":
            fireEvent.click(screen.getByRole("link", { name: "Orders" }));
            break;
          case "settings":
            fireEvent.click(screen.getByRole("link", { name: "System settings" }));
            break;
          case "feedback":
            fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
            fireEvent.click(await screen.findByRole("button", { name: "Notify feedback" }));
            break;
          case "back":
            {
              const previousSearch = window.location.search;
              window.history.back();
              await waitFor(() => expect(window.location.search).not.toBe(previousSearch));
            }
            break;
          case "forward":
            {
              const previousSearch = window.location.search;
              window.history.forward();
              await waitFor(() => expect(window.location.search).not.toBe(previousSearch));
            }
            break;
        }
        await assertInvariant();
      }
    },
  );

  it("supports Super Admin email password recovery", async () => {
    window.history.replaceState(null, "", "/reset-password?token=test-token");
    resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "NewStrongPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "NewStrongPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    await waitFor(() =>
      expect(resetPassword).toHaveBeenCalledWith({
        newPassword: "NewStrongPassword12!",
        token: "test-token",
      }),
    );
    window.history.replaceState(null, "", "/");
  });

  it("shows safe Super Admin reset feedback when auth is unavailable", async () => {
    window.history.replaceState(null, "", "/reset-password?token=test-token");
    resetPassword.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    fireEvent.change(screen.getByLabelText("New password"), {
      target: { value: "NewStrongPassword12!" },
    });
    fireEvent.change(screen.getByLabelText("Confirm password"), {
      target: { value: "NewStrongPassword12!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update password" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "We couldn't reach the sign-in service",
    );
    window.history.replaceState(null, "", "/");
  });
  it("sends server versions and preserves a conflict draft until explicit reload and review", async () => {
    window.history.replaceState(null, "", "/?section=users");
    const row = {
      id: 1,
      auth_user_id: "version-target",
      access_version: 4,
      name: "Versioned Buyer",
      business_name: null,
      email: "versioned@example.test",
      role: "buyer",
      status: "active",
      email_verified: true,
      mfa_enabled: false,
      session_count: 0,
    };
    vi.mocked(api.users).mockResolvedValue({
      items: [row],
      totalCount: 1,
      page: 1,
      limit: 10,
      nextPage: null,
    });
    vi.mocked(api.statusChange).mockRejectedValueOnce(
      new RequestError("stale", 409, "ACCESS_VERSION_CONFLICT"),
    );
    render(
      <LanguageProvider fixedLanguage="en">
        <App />
      </LanguageProvider>,
    );
    const record = (
      await screen.findByText("versioned@example.test", { selector: "small" })
    ).closest("tr")!;
    fireEvent.click(within(record).getByRole("button", { name: "Suspended" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Reason for this privileged action"), {
      target: { value: "Reviewed account restriction reason" },
    });
    fireEvent.change(within(dialog).getByLabelText("Type versioned@example.test to confirm"), {
      target: { value: "versioned@example.test" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(api.statusChange).toHaveBeenCalledWith(
        1,
        "suspended",
        { reason: "Reviewed account restriction reason", confirmation: "versioned@example.test" },
        4,
      ),
    );
    expect(
      (within(dialog).getByLabelText("Reason for this privileged action") as HTMLTextAreaElement)
        .value,
    ).toContain("Reviewed account");
    vi.mocked(api.users).mockResolvedValue({
      items: [{ ...row, access_version: 5 }],
      totalCount: 1,
      page: 1,
      limit: 10,
      nextPage: null,
    });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Reload current version" }));
    await waitFor(() =>
      expect(
        (within(dialog).getByRole("button", { name: "Confirm" }) as HTMLButtonElement).disabled,
      ).toBe(true),
    );
    vi.mocked(api.statusChange).mockResolvedValue({ ok: true, cleanup_status: "cleanup_pending" });
    fireEvent.click(within(dialog).getByLabelText("Review changes"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(api.statusChange).toHaveBeenLastCalledWith(1, "suspended", expect.any(Object), 5),
    );
    expect(
      await screen.findByText(
        "Access was restricted; session cleanup is pending. Refresh to check progress.",
      ),
    ).toBeTruthy();
  });
});
