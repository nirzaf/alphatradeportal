import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter, useSearchParams } from "react-router-dom";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import MailTransactionsPanel from "@/components/MailTransactionsPanel";
import ImageEnhancementAuditPanel from "@/components/ImageEnhancementAuditPanel";
import ImageEnhancementUsagePanel from "@/components/ImageEnhancementUsagePanel";
import CommunicationUsagePanel from "@/components/CommunicationUsagePanel";
import DatabasePanel from "@/components/DatabasePanel";
import LogsPanel from "@/components/LogsPanel";
import FeedbackPanel from "@/components/FeedbackPanel";
import CockpitOverview from "@/components/cockpit/CockpitOverview";
import * as hooks from "@/hooks/useSuperAdminData";

const { refetch, emptyQuery } = vi.hoisted(() => {
  const refetch = vi.fn().mockResolvedValue({ data: { results: [], cursor: null } });
  return {
    refetch,
    emptyQuery: { data: undefined, error: null, isFetching: false, isPending: false, refetch },
  };
});
vi.mock("@/hooks/useSuperAdminData", () => ({
  useSuperAdminMailTransactions: vi.fn(() => emptyQuery),
  useSuperAdminImageAudit: vi.fn(() => emptyQuery),
  useSuperAdminImageUsage: vi.fn(() => emptyQuery),
  useSuperAdminCommunicationUsage: vi.fn(() => emptyQuery),
  useSuperAdminCockpit: vi.fn(() => emptyQuery),
  useSuperAdminFeedback: vi.fn(() => emptyQuery),
  useSuperAdminFeedbackDetail: vi.fn(() => emptyQuery),
  useSuperAdminDatabaseRecords: vi.fn(() => emptyQuery),
  useSuperAdminDatabaseEntities: vi.fn(() => ({
    ...emptyQuery,
    data: {
      entities: [
        {
          key: "users",
          defaultSort: "id",
          searchFields: ["name"],
          filterFields: ["status"],
          sortFields: ["id", "name"],
          actions: [],
        },
        {
          key: "orders",
          defaultSort: "id",
          searchFields: ["number"],
          filterFields: ["status"],
          sortFields: ["id"],
          actions: [],
        },
      ],
    },
  })),
  useSuperAdminLogSources: vi.fn(() => ({
    ...emptyQuery,
    data: { sources: ["backend", "auth-service"] },
  })),
  useSuperAdminLogs: vi.fn(() => emptyQuery),
  useSuperAdminLogTrace: vi.fn(() => emptyQuery),
}));

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const cases = [
  {
    name: "mail",
    query: "section=communications&mailPage=3&mailSearch=invoice&mailEvent=email.bounced",
    element: <MailTransactionsPanel />,
    probe: hooks.useSuperAdminMailTransactions,
    expected: { page: 3, search: "invoice", event_type: "email.bounced" },
    input: "mail-transaction-search",
    param: "mailSearch",
    page: "mailPage",
    next: "delivery",
    submit: "Search",
  },
  {
    name: "image audit",
    query:
      "section=enhancement&imageAuditPage=4&imageAuditSearch=cup&imageAuditModel=mai-image-2-5-flash",
    element: <ImageEnhancementAuditPanel />,
    probe: hooks.useSuperAdminImageAudit,
    expected: { page: 4, search: "cup", model: "mai-image-2-5-flash" },
    input: "enhancement-audit-search",
    param: "imageAuditSearch",
    page: "imageAuditPage",
    next: "plate",
  },
  {
    name: "image usage",
    query: "section=enhancement&imageUsageFrom=2026-08-01&imageUsageTo=2026-08-31",
    element: <ImageEnhancementUsagePanel />,
    probe: hooks.useSuperAdminImageUsage,
    expected: { date_from: "2026-08-01", date_to: "2026-08-31" },
    input: "enhancement-from-date",
    param: "imageUsageFrom",
    next: "2026-08-05",
    submit: "Run report",
  },
  {
    name: "communications",
    query: "section=communications&communicationMode=month&communicationMonth=2026-07",
    element: <CommunicationUsagePanel />,
    probe: hooks.useSuperAdminCommunicationUsage,
    expected: { month: "2026-07" },
    input: "communication-month",
    param: "communicationMonth",
    next: "2026-08",
    submit: "Run Report",
  },
  {
    name: "cockpit",
    query: "cockpitPreset=month&cockpitMonth=2026-07",
    element: <CockpitOverview onNavigate={vi.fn()} onStepUpRequired={vi.fn()} />,
    probe: hooks.useSuperAdminCockpit,
    expected: { month: "2026-07" },
    input: "cockpit-month",
    param: "cockpitMonth",
    next: "2026-08",
    submit: "Apply period",
  },
  {
    name: "feedback",
    query:
      "section=feedback&feedbackPage=2&feedbackSearch=invoice&feedbackStatus=in_review&feedbackSource=admin&feedbackCategory=bug&feedbackFrom=2026-08-01&feedbackTo=2026-08-31",
    element: (
      <FeedbackPanel
        selectedFeedbackId={null}
        onSelectFeedback={vi.fn()}
        onStepUpRequired={vi.fn()}
      />
    ),
    probe: hooks.useSuperAdminFeedback,
    expected: {
      page: 2,
      search: "invoice",
      status: "in_review",
      source_portal: "admin",
      category: "bug",
      date_from: "2026-08-01T00:00:00Z",
      date_to: "2026-08-31T23:59:59.999Z",
    },
    input: "feedback-search",
    param: "feedbackSearch",
    page: "feedbackPage",
    next: "delivery",
  },
] as const;

function UnrelatedReplace() {
  const [, setParams] = useSearchParams();
  return (
    <button
      type="button"
      onClick={() =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.set("keep", "replaced");
            return next;
          },
          { replace: true },
        )
      }
    >
      Replace unrelated query
    </button>
  );
}

describe("operational URL state", () => {
  it.each(cases)(
    "restores $name controls and queries, applies edits, and preserves other namespaces",
    async (testCase) => {
      window.history.replaceState(null, "", `/?${testCase.query}&keep=1&userSearch=retained`);
      render(
        <BrowserRouter>
          <LanguageProvider fixedLanguage="en">
            <QueryProvider>{testCase.element}</QueryProvider>
          </LanguageProvider>
        </BrowserRouter>,
      );
      await waitFor(() =>
        expect(testCase.probe).toHaveBeenLastCalledWith(expect.objectContaining(testCase.expected)),
      );
      const input = document.querySelector<HTMLInputElement>(`[name="${testCase.input}"]`)!;
      expect(input.value).toBe(new URLSearchParams(testCase.query).get(testCase.param));
      fireEvent.change(input, { target: { value: testCase.next } });
      if ("submit" in testCase) {
        expect(new URLSearchParams(window.location.search).get(testCase.param)).not.toBe(
          testCase.next,
        );
        fireEvent.click(screen.getByRole("button", { name: testCase.submit }));
      }
      await waitFor(() =>
        expect(new URLSearchParams(window.location.search).get(testCase.param)).toBe(testCase.next),
      );
      if ("page" in testCase)
        expect(new URLSearchParams(window.location.search).has(testCase.page)).toBe(false);
      expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
      expect(new URLSearchParams(window.location.search).get("userSearch")).toBe("retained");
      // Explicit Apply creates a history entry; continuous searches replace it.
      if ("submit" in testCase) {
        window.history.back();
        await waitFor(() =>
          expect(input.value).toBe(new URLSearchParams(testCase.query).get(testCase.param)),
        );
        window.history.forward();
        await waitFor(() => expect(input.value).toBe(testCase.next));
      }
    },
  );

  it("retains database deep-link filters after entities arrive and resets them only on entity selection", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=database&databaseEntity=users&databasePage=3&databaseSearch=buyer&databaseField=status&databaseValue=active&databaseSort=name&databaseDirection=asc&keep=1",
    );
    render(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <DatabasePanel baseDomain="example.test" onNavigate={vi.fn()} />
        </LanguageProvider>
      </BrowserRouter>,
    );
    await waitFor(() =>
      expect(hooks.useSuperAdminDatabaseRecords).toHaveBeenLastCalledWith(
        "users",
        {
          page: 3,
          search: "buyer",
          filter_field: "status",
          filter_value: "active",
          sort: "name",
          direction: "asc",
        },
        true,
      ),
    );
    fireEvent.change(screen.getByLabelText(/^Search records/), { target: { value: "operator" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply filters" }));
    expect(new URLSearchParams(window.location.search).get("databaseSearch")).toBe("operator");
    expect(new URLSearchParams(window.location.search).has("databasePage")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Orders" }));
    await waitFor(() =>
      expect(hooks.useSuperAdminDatabaseRecords).toHaveBeenLastCalledWith(
        "orders",
        expect.objectContaining({ page: 1, search: "", filter_field: "", sort: "id" }),
        true,
      ),
    );
    window.history.back();
    await waitFor(() => expect(screen.getByDisplayValue("operator")).toBeTruthy());
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
  });

  it("restores paused logs and trace links and reloads on history changes", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=logs&logService=backend&logLevel=error&logSearch=timeout&logLive=false&logTrace=trace-123&keep=1",
    );
    render(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <LogsPanel />
        </LanguageProvider>
      </BrowserRouter>,
    );
    await waitFor(() =>
      expect(hooks.useSuperAdminLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ service: "backend", level: "error", q: "timeout" }),
        false,
      ),
    );
    expect(hooks.useSuperAdminLogTrace).toHaveBeenLastCalledWith("trace-123");
    expect(screen.getByRole("button", { name: "Resume live logs" })).toBeTruthy();
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    fireEvent.change(document.querySelector('[name="log-search"]')!, {
      target: { value: "connection" },
    });
    fireEvent.submit(document.querySelector('[name="log-search"]')!.closest("form")!);
    await waitFor(() =>
      expect(hooks.useSuperAdminLogs).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: "connection" }),
        false,
      ),
    );
    window.history.back();
    await waitFor(() => expect(screen.getByDisplayValue("timeout")).toBeTruthy());
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
  });

  it("preserves log filter drafts on pause but restores applied values on Back and Forward", async () => {
    window.history.replaceState(null, "", "/?section=logs&logSearch=timeout&keep=1");
    render(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <LogsPanel />
        </LanguageProvider>
      </BrowserRouter>,
    );
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    const search = document.querySelector<HTMLInputElement>('[name="log-search"]')!;
    fireEvent.change(search, { target: { value: "connection" } });
    fireEvent.click(screen.getByRole("button", { name: "Pause live logs" }));
    expect(search.value).toBe("connection");
    expect(new URLSearchParams(window.location.search).get("logSearch")).toBe("timeout");
    expect(hooks.useSuperAdminLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: "timeout" }),
      false,
    );

    // POP must reset even when both entries have identical applied filter values.
    window.history.back();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Pause live logs" })).toBeTruthy(),
    );
    expect(search.value).toBe("timeout");
    fireEvent.change(search, { target: { value: "another unsaved search" } });
    window.history.forward();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Resume live logs" })).toBeTruthy(),
    );
    expect(search.value).toBe("timeout");
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
  });

  it("keeps communication and mail drafts across unrelated PUSH and REPLACE updates", async () => {
    window.history.replaceState(
      null,
      "",
      "/?section=communications&communicationMode=month&communicationMonth=2026-07&mailSearch=invoice&keep=1",
    );
    render(
      <BrowserRouter>
        <LanguageProvider fixedLanguage="en">
          <CommunicationUsagePanel />
          <MailTransactionsPanel />
          <UnrelatedReplace />
        </LanguageProvider>
      </BrowserRouter>,
    );
    const month = document.querySelector<HTMLInputElement>('[name="communication-month"]')!;
    const search = document.querySelector<HTMLInputElement>('[name="mail-transaction-search"]')!;
    fireEvent.change(month, { target: { value: "2026-08" } });
    fireEvent.change(search, { target: { value: "delivery" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace unrelated query" }));
    expect(month.value).toBe("2026-08");
    expect(search.value).toBe("delivery");
    expect(hooks.useSuperAdminCommunicationUsage).toHaveBeenLastCalledWith({ month: "2026-07" });
    expect(hooks.useSuperAdminMailTransactions).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: "invoice" }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(month.value).toBe("2026-08");
    expect(new URLSearchParams(window.location.search).get("communicationMonth")).toBe("2026-07");
    fireEvent.change(search, { target: { value: "pending mail draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Run Report" }));
    expect(search.value).toBe("pending mail draft");
    expect(hooks.useSuperAdminCommunicationUsage).toHaveBeenLastCalledWith({ month: "2026-08" });
    expect(new URLSearchParams(window.location.search).get("mailSearch")).toBe("delivery");

    window.history.back();
    await waitFor(() => expect(month.value).toBe("2026-07"));
    expect(search.value).toBe("delivery");
    window.history.forward();
    await waitFor(() => expect(month.value).toBe("2026-08"));
    expect(search.value).toBe("delivery");
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("replaced");
  });

  it("normalizes invalid pages without changing unrelated URL state", () => {
    window.history.replaceState(null, "", "/?imageAuditPage=9007199254740992&keep=1");
    render(
      <BrowserRouter>
        <ImageEnhancementAuditPanel />
      </BrowserRouter>,
    );
    expect(hooks.useSuperAdminImageAudit).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1 }),
    );
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
  });
});
