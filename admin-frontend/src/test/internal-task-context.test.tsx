import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { Task } from "@/api/tasks";

const mocks = vi.hoisted(() => ({
  grants: new Set<string>(),
  orders: vi.fn(),
  products: vi.fn(),
  locations: vi.fn(),
  put: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({ state: "ready", can: (key: string) => mocks.grants.has(key) }),
}));
vi.mock("@/api/adminOrders", () => ({ listAdminOrders: mocks.orders }));
vi.mock("@/api/catalog", () => ({ listAdminProducts: mocks.products }));
vi.mock("@/api/inventory", () => ({ getLocations: mocks.locations }));
vi.mock("@/api/tasks", () => ({ putTaskContext: mocks.put }));
import TaskContextFields from "@/components/dashboard/tasks/TaskContextFields";

const task: Task = {
  id: "2",
  title: "Synthetic task",
  description: "",
  assignee_id: "7",
  assignee_name: "Staff",
  assignee_status: "active",
  created_by: "3",
  priority: "normal",
  due_at: null,
  reminder_enabled: false,
  status: "pending",
  version: 1,
  created_at: "2026-10-30T00:00:00Z",
  updated_at: "2026-10-30T00:00:00Z",
  completed_at: null,
  completed_by: null,
  allowed_transitions: [],
  context: {
    order: { restricted: true },
    product: { restricted: false, id: "9", name: "Visible product" },
    location: null,
  },
};
let client: QueryClient;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.grants = new Set(["tasks.read", "tasks.manage", "catalog.read", "inventory.read"]);
  mocks.orders.mockResolvedValue({ items: [], nextPage: null });
  mocks.products.mockResolvedValue({
    items: [
      { id: 9, name: "Visible product" },
      { id: 10, name: "New product" },
    ],
    nextPage: null,
  });
  mocks.locations.mockResolvedValue({ rows: [], parent: null, total_count: 0 });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  cleanup();
  client.clear();
});

function renderContext(value: Task = task) {
  const props = {
    scope: "test",
    manage: true,
    onDirtyChange: vi.fn(),
    onForbidden: vi.fn(),
    onRefresh: vi.fn().mockResolvedValue(true),
  };
  const tree = (current: Task) => (
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={["/?section=tasks&taskId=2"]}>
          <TaskContextFields {...props} task={current} />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { ...render(tree(value)), tree, props };
}

it("renders restricted context without clickable or hidden identifiers", () => {
  const view = renderContext();
  expect(screen.getByText("Restricted context")).toBeTruthy();
  expect(screen.queryByRole("link", { name: /order/i })).toBeNull();
  expect(view.container.innerHTML).not.toContain("secret-order");
  expect(screen.getByRole("link", { name: "Visible product" }).getAttribute("href")).toContain(
    "productId=9",
  );
  expect(screen.getByRole("link", { name: "Visible product" }).getAttribute("href")).toContain(
    "taskId=2",
  );
});

it("queries only readers permitted to the current manager", async () => {
  renderContext();
  fireEvent.click(screen.getByRole("button", { name: "Edit related records" }));
  await waitFor(() => expect(mocks.products).toHaveBeenCalledTimes(1));
  expect(mocks.locations).toHaveBeenCalledTimes(1);
  expect(mocks.orders).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Order") as HTMLSelectElement).disabled).toBe(true);
});

it("moves focus into the context editor and restores its trigger on discard", async () => {
  renderContext();
  const trigger = screen.getByRole("button", { name: "Edit related records" });
  fireEvent.click(trigger);
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Edit related records"));
  expect(document.activeElement?.tagName).toBe("H4");
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Edit related records" }),
    ),
  );
});

it("preserves selected context on conflict without silently repeating the request", async () => {
  mocks.put.mockRejectedValueOnce(new RequestError("conflict", 409, "VERSION_CONFLICT"));
  const view = renderContext();
  fireEvent.click(screen.getByRole("button", { name: "Edit related records" }));
  await screen.findByRole("option", { name: "New product" });
  fireEvent.change(await screen.findByLabelText("Product"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Reason for changing links"), {
    target: { value: "Review the new product" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save related records" }));
  expect((await screen.findByRole("alert")).textContent).toContain("The task changed");
  expect((screen.getByLabelText("Product") as HTMLSelectElement).value).toBe("10");
  fireEvent.click(screen.getByRole("button", { name: "Reload task while keeping selections" }));
  expect(
    await screen.findByRole("button", { name: "Use the refreshed task version" }),
  ).toBeTruthy();
  expect(view.props.onRefresh).toHaveBeenCalledTimes(1);
  expect(mocks.put).toHaveBeenCalledTimes(1);
});

it("retains an uncertain update and retries its exact operation only on request", async () => {
  mocks.put.mockRejectedValueOnce(new RequestError("network"));
  mocks.put.mockImplementationOnce(async (id, body) => ({
    id,
    operation_id: body.operation_id,
    version: 2,
    status: "updated",
    replayed: true,
  }));
  renderContext();
  fireEvent.click(screen.getByRole("button", { name: "Edit related records" }));
  await screen.findByRole("option", { name: "New product" });
  fireEvent.change(await screen.findByLabelText("Product"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Reason for changing links"), {
    target: { value: "Review the new product" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save related records" }));
  await screen.findByText(/result is not confirmed/i);
  const original = mocks.put.mock.calls[0][1];
  fireEvent.click(screen.getByRole("button", { name: "Retry related-record update" }));
  await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
  expect(mocks.put.mock.calls[1][1]).toEqual(original);
});

function RouteProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output>{location.search}</output>
      <button onClick={() => navigate(-1)}>Back</button>
    </>
  );
}
it("retains selected task in native context navigation and browser history", () => {
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider>
        <MemoryRouter initialEntries={["/?section=tasks&taskId=2"]}>
          <Routes>
            <Route
              path="/"
              element={
                <>
                  <TaskContextFields
                    task={task}
                    scope="test"
                    manage={false}
                    onDirtyChange={() => {}}
                    onForbidden={() => {}}
                    onRefresh={async () => true}
                  />
                  <RouteProbe />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Visible product" }));
  expect(screen.getByText(/section=catalog/).textContent).toContain("taskId=2");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByText(/section=tasks/).textContent).toContain("taskId=2");
});
