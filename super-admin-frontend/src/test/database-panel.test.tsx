import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import DatabasePanel from "@/components/DatabasePanel";

const queryState = vi.hoisted(() => ({ entities: null as unknown, records: null as unknown }));

vi.mock("@/hooks/useSuperAdminData", () => ({
  useSuperAdminDatabaseEntities: vi.fn(() => queryState.entities),
  useSuperAdminDatabaseRecords: vi.fn(() => queryState.records),
}));

const entity = {
  key: "users",
  fields: ["id", "email", "status"],
  searchFields: ["email"],
  filterFields: ["status"],
  sortFields: ["id", "email"],
  defaultSort: "id",
  actions: [],
};
const records = {
  items: [
    {
      id: "row-1",
      values: { email: "buyer@example.test", status: "active" },
      redactedFields: [],
      truncatedFields: [],
    },
  ],
  totalCount: 1,
};
let entitiesRefetch: ReturnType<typeof vi.fn>;
let recordsRefetch: ReturnType<typeof vi.fn>;

function renderPanel(search = "?section=database&databaseEntity=users") {
  window.history.replaceState(null, "", `/${search}`);
  return render(
    <BrowserRouter>
      <LanguageProvider fixedLanguage="en">
        <DatabasePanel baseDomain="example.test" onNavigate={vi.fn()} />
      </LanguageProvider>
    </BrowserRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  entitiesRefetch = vi.fn().mockResolvedValue({ data: { entities: [entity] }, error: null });
  recordsRefetch = vi.fn().mockResolvedValue({ data: records, error: null });
  queryState.entities = {
    data: { entities: [entity] },
    error: null,
    isFetching: false,
    isSuccess: true,
    refetch: entitiesRefetch,
  };
  queryState.records = {
    data: { ...records, items: [] },
    error: null,
    isFetching: false,
    isSuccess: true,
    refetch: recordsRefetch,
  };
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("DatabasePanel read feedback", () => {
  it("shows an unavailable entity for an unknown deep link and retries only the entity read", async () => {
    renderPanel("?section=database&databaseEntity=removed_table");

    expect((await screen.findByRole("alert")).textContent).toContain(
      "This database entity is unavailable. Choose an available entity from the list.",
    );
    expect(screen.queryByText("No records match these filters.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry read" }));
    await waitFor(() => expect(entitiesRefetch).toHaveBeenCalledTimes(1));
    expect(recordsRefetch).not.toHaveBeenCalled();
  });

  it.each([
    ["DATABASE_FILTER_INCOMPLETE", "Choose a filter field and enter a filter value together."],
    ["DATABASE_FILTER_NOT_ALLOWED", "That field cannot be filtered. Choose a listed filter field."],
    ["DATABASE_SORT_NOT_ALLOWED", "That sort option is unavailable. Choose a listed sort field."],
    [
      "DATABASE_SEARCH_NOT_SUPPORTED",
      "Search is not available for this entity. Clear the search text.",
    ],
    [
      "DATABASE_ENTITY_NOT_FOUND",
      "This database entity is unavailable. Choose an available entity from the list.",
    ],
    [
      "DATABASE_INSPECTION_UNAVAILABLE",
      "Database records are temporarily unavailable. Retry this read.",
    ],
  ])("maps %s to safe actionable feedback", async (code, message) => {
    queryState.records = {
      data: undefined,
      error: new RequestError("Raw SQL exception must not be displayed", 422, code),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(screen.queryByText("No records match these filters.")).toBeNull();
    expect(screen.queryByText("Raw SQL exception must not be displayed")).toBeNull();
  });

  it("maps a backend filter schema error to the filter controls and shows its safe reference", async () => {
    queryState.records = {
      data: undefined,
      error: new RequestError(
        "Raw database detail",
        422,
        "DATABASE_FILTER_NOT_ALLOWED",
        null,
        "db-ref-12345678",
      ),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel("?section=database&databaseEntity=users&databaseField=status&databaseValue=active");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("That field cannot be filtered.");
    expect(alert.textContent).toContain("Reference: db-ref-12345678");
    expect(alert.textContent).not.toContain("Raw database detail");
  });

  it("hides stale cached rows when the selected entity is no longer available", async () => {
    queryState.records = {
      data: records,
      error: new RequestError("Unknown entity detail", 404, "DATABASE_ENTITY_NOT_FOUND"),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "This database entity is unavailable.",
    );
    expect(screen.queryByText("#row-1")).toBeNull();
    expect(screen.queryByText("No records match these filters.")).toBeNull();
  });

  it("maps field validation errors to the specific control", async () => {
    queryState.records = {
      data: undefined,
      error: new RequestError("Invalid query", 422, null, {
        errors: [{ field: "sort", message: "internal validation detail" }],
      }),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "That sort option is unavailable. Choose a listed sort field.",
    );
    expect(screen.queryByText("internal validation detail")).toBeNull();
  });

  it.each([
    [401, null, "Your session has expired. Sign in again to view database records."],
    [403, "INSUFFICIENT_PERMISSION", "You do not have access to this section."],
    [403, "SUPER_ADMIN_STEP_UP_REQUIRED", "Super Admin verification required"],
    [403, "SUPER_ADMIN_ELEVATION_EXPIRED", "Super Admin verification required"],
  ])("removes cached records after access loss (%s %s)", async (status, code, message) => {
    queryState.records = {
      data: records,
      error: new RequestError("Sensitive server detail", status, code),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    expect(screen.queryByText("#row-1")).toBeNull();
    expect(screen.queryByText("buyer@example.test")).toBeNull();
    expect(screen.queryByText("No records match these filters.")).toBeNull();
    expect(screen.queryByText("Sensitive server detail")).toBeNull();
  });

  it("hides cached entities and records when entity access is denied", async () => {
    queryState.entities = {
      data: { entities: [entity] },
      error: new RequestError("Forbidden detail", 403, "INSUFFICIENT_PERMISSION"),
      isFetching: false,
      isSuccess: false,
      refetch: entitiesRefetch,
    };
    queryState.records = {
      data: records,
      error: null,
      isFetching: false,
      isSuccess: true,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "You do not have access to this section.",
    );
    expect(screen.queryByRole("button", { name: "Users" })).toBeNull();
    expect(screen.queryByText("#row-1")).toBeNull();
  });

  it("does not report no matches after an initial read failure and retries read-only", async () => {
    queryState.records = {
      data: undefined,
      error: new RequestError(
        "SQL connection detail",
        503,
        "DATABASE_INSPECTION_UNAVAILABLE",
        null,
        "db-ref-87654321",
      ),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Database records are temporarily unavailable.");
    expect(alert.textContent).toContain("Reference: db-ref-87654321");
    expect(screen.queryByText("No records match these filters.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry read" }));
    await waitFor(() => expect(recordsRefetch).toHaveBeenCalledTimes(1));
  });

  it("keeps authorized cached rows visible after a refresh failure while showing a safe error", async () => {
    queryState.records = {
      data: records,
      error: new RequestError("SQL connection detail", 503, "DATABASE_INSPECTION_UNAVAILABLE"),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Database records are temporarily unavailable.",
    );
    expect(screen.getByText("#row-1")).toBeTruthy();
    expect(screen.getByText("buyer@example.test")).toBeTruthy();
    expect(screen.queryByText("SQL connection detail")).toBeNull();
  });

  it("states that the entity list is empty instead of presenting an empty successful record result", async () => {
    queryState.entities = {
      data: { entities: [] },
      error: null,
      isFetching: false,
      isSuccess: true,
      refetch: entitiesRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("status")).textContent).toContain(
      "No database entities are available.",
    );
    expect(screen.queryByText("No records match these filters.")).toBeNull();
  });

  it("uses safe generic feedback for unrecognized server failures", async () => {
    queryState.records = {
      data: undefined,
      error: new RequestError("Secret SQL text", 500, "UNKNOWN_DATABASE_ERROR"),
      isFetching: false,
      isSuccess: false,
      refetch: recordsRefetch,
    };

    renderPanel();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Unable to load database records.",
    );
    expect(screen.queryByText("Secret SQL text")).toBeNull();
  });
});
