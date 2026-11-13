import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { Task } from "@/api/tasks";

const mocks = vi.hoisted(() => ({
  read: true,
  manage: true,
  support: false,
  list: vi.fn(),
  detail: vi.fn(),
  people: vi.fn(),
  history: vi.fn(),
  comments: vi.fn(),
  postComment: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
  transition: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: "synthetic-principal",
    data: { access_version: 1 },
    can: (key: string) =>
      key === "tasks.read" ? mocks.read : key === "tasks.manage" ? mocks.manage : false,
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
}));
vi.mock("@/api/tasks", () => ({
  listTasks: mocks.list,
  getTask: mocks.detail,
  listTaskAssignees: mocks.people,
  getTaskHistory: mocks.history,
  getTaskComments: mocks.comments,
  postTaskComment: mocks.postComment,
  createTask: mocks.create,
  patchTask: mocks.patch,
  transitionTask: mocks.transition,
}));
import TasksSection from "@/components/dashboard/tasks/TasksSection";
import { readAdminQuery } from "@/components/dashboard/adminDashboardQuery";

const task: Task = {
  id: "2",
  title: "Synthetic delivery",
  description: "Check the delivery",
  assignee_id: "7",
  assignee_name: "Test Staff",
  assignee_status: "active",
  created_by: "3",
  priority: "normal",
  due_at: "2026-11-02T04:30:00Z",
  reminder_enabled: false,
  status: "pending",
  version: 1,
  created_at: "2026-10-30T00:00:00Z",
  updated_at: "2026-10-30T00:00:00Z",
  completed_at: null,
  completed_by: null,
  allowed_transitions: ["in_progress", "blocked", "completed"],
};

let clients: QueryClient[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.read = true;
  mocks.manage = true;
  mocks.support = false;
  mocks.list.mockResolvedValue({ rows: [task], total_count: 1, page: 1, limit: 25 });
  mocks.detail.mockResolvedValue(task);
  mocks.people.mockResolvedValue({
    rows: [{ id: "7", display_name: "Test Staff", status: "active" }],
    total_count: 1,
    page: 1,
    limit: 100,
  });
  mocks.history.mockResolvedValue({ rows: [], total_count: 0, page: 1, limit: 25 });
  mocks.comments.mockResolvedValue({ rows: [], total_count: 0, page: 1, limit: 25 });
  mocks.postComment.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
});

function mount(
  url = "/?section=tasks",
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  clients.push(client);
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <LanguageProvider>
          <MemoryRouter initialEntries={[url]}>
            <HistoryProbe />
            <TasksSection scope="synthetic-scope" />
          </MemoryRouter>
        </LanguageProvider>
      </QueryClientProvider>,
    ),
  };
}

function HistoryProbe() {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <output data-testid="admin-search">{location.search}</output>
      <button type="button" onClick={() => navigate(-1)}>
        Test back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        Test forward
      </button>
    </>
  );
}

it("keeps the overdue task filter in URL state", async () => {
  mount("/?section=tasks");
  fireEvent.click(await screen.findByRole("button", { name: "Show overdue tasks" }));
  await waitFor(() =>
    expect(screen.getByTestId("admin-search").textContent).toContain("taskOverdue=true"),
  );
  expect(screen.getByRole("heading", { name: "Overdue tasks" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Show all tasks" }));
  await waitFor(() =>
    expect(screen.getByTestId("admin-search").textContent).not.toContain("taskOverdue"),
  );
  expect(screen.getByRole("heading", { name: "All tasks" })).toBeTruthy();
});

it("seals comment retries and renders comment content as text", async () => {
  mocks.postComment.mockRejectedValueOnce(new Error("network uncertain")).mockResolvedValueOnce({});
  mocks.comments
    .mockResolvedValueOnce({ rows: [], total_count: 0, page: 1, limit: 25 })
    .mockResolvedValue({
      rows: [
        {
          id: "9",
          task_id: "2",
          author_id: "7",
          author_name: "Test Staff",
          body: "<script>text only</script>",
          operation_id: "b3f75d44-41e5-43d6-b082-bb468aa5ed85",
          created_at: "2026-11-01T10:00:00Z",
          replayed: false,
        },
      ],
      total_count: 1,
      page: 1,
      limit: 25,
    });
  mount("/?section=tasks&taskId=2");
  const comment = "Please inspect this order";
  fireEvent.change(await screen.findByLabelText("Add a comment"), {
    target: { value: comment },
  });
  fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
  expect(await screen.findByText(/result is not confirmed/i)).toBeTruthy();
  const exactRequest = mocks.postComment.mock.calls[0][1];
  expect(exactRequest.body).toBe(comment);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same comment" }));
  await waitFor(() => expect(mocks.postComment).toHaveBeenCalledTimes(2));
  expect(mocks.postComment.mock.calls[1][1]).toEqual(exactRequest);
  expect(await screen.findByText("<script>text only</script>")).toBeTruthy();
  expect(document.querySelector("script")).toBeNull();
});

it("enforces section permission and loads an authorized direct task URL", async () => {
  mocks.read = false;
  const view = mount("/?section=tasks&taskId=2");
  expect(mocks.detail).not.toHaveBeenCalled();
  expect(screen.queryByText("Synthetic delivery")).toBeNull();
  view.unmount();
  mocks.read = true;
  mocks.manage = false;
  mount("/?section=tasks&taskId=2");
  expect(await screen.findByText("Synthetic delivery")).toBeTruthy();
  expect(mocks.detail).toHaveBeenCalledWith("2", expect.any(AbortSignal));
  expect(screen.queryByRole("button", { name: "Edit task" })).toBeNull();
  expect(
    readAdminQuery(new URLSearchParams("section=tasks&taskId=9223372036854775807")).taskId,
  ).toBe("9223372036854775807");
  expect(readAdminQuery(new URLSearchParams("section=tasks&taskId=01")).taskId).toBeUndefined();
});

it("shows delegation controls only to a manager outside support mode", async () => {
  mocks.manage = false;
  const view = mount();
  expect(await screen.findByText("Synthetic delivery")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Create task" })).toBeNull();
  view.unmount();
  mocks.manage = true;
  mocks.support = true;
  mount();
  expect(await screen.findByText("Synthetic delivery")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Create task" })).toBeNull();
});

it("preserves a stale draft until an explicit reload", async () => {
  mocks.patch.mockRejectedValueOnce(new RequestError("conflict", 409, "VERSION_CONFLICT"));
  mocks.detail
    .mockResolvedValueOnce(task)
    .mockResolvedValueOnce({ ...task, title: "Updated elsewhere", version: 2 });
  mount("/?section=tasks&taskId=2");
  fireEvent.click(await screen.findByRole("button", { name: "Edit task" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "My draft" } });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Correcting task details" },
  });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByText(/Your draft is preserved/)).toBeTruthy();
  expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("My draft");
  expect((screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Reload task and discard draft" }));
  await waitFor(() =>
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Updated elsewhere"),
  );
});

it("reuses the same create operation after an uncertain response and remount", async () => {
  mocks.create.mockRejectedValueOnce(new RequestError("network"));
  mocks.create.mockImplementationOnce(async (body) => ({
    id: "9",
    operation_id: body.operation_id,
    replayed: true,
    version: 1,
    status: "pending",
  }));
  const view = mount();
  fireEvent.click(await screen.findByRole("button", { name: "Create task" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Review parcel" } });
  await waitFor(() =>
    expect((screen.getByLabelText("Assigned to") as HTMLSelectElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText("Assigned to"), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Due date and time (Asia/Colombo)"), {
    target: { value: "2026-11-02T10:00" },
  });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Delegating this review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  expect(await screen.findByText(/result is not confirmed/i)).toBeTruthy();
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.create.mock.calls[0][0].due_at).toBe("2026-11-02T04:30:00.000Z");
  const body = mocks.create.mock.calls[0][0];
  view.unmount();
  mount("/?section=tasks", view.client);
  fireEvent.click(await screen.findByRole("button", { name: "Retry the same request" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(2));
  expect(mocks.create.mock.calls[1][0]).toEqual(body);
});

it("clears rendered data when the API denies access", async () => {
  mocks.detail.mockRejectedValue(new RequestError("denied", 403, "INSUFFICIENT_PERMISSION"));
  mount("/?section=tasks&taskId=2");
  await waitFor(() => expect(screen.queryByText("Synthetic delivery")).toBeNull());
  expect(screen.queryByRole("button", { name: "Edit task" })).toBeNull();
});

it("keeps the exact create request after an ambiguous HTTP timeout", async () => {
  mocks.create.mockRejectedValueOnce(new RequestError("timeout", 408));
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "Create task" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Timeout review" } });
  await waitFor(() =>
    expect((screen.getByLabelText("Assigned to") as HTMLSelectElement).disabled).toBe(false),
  );
  fireEvent.change(screen.getByLabelText("Assigned to"), { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Delegating this review" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  expect(await screen.findByRole("button", { name: "Retry the same request" })).toBeTruthy();
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText("Title") as HTMLInputElement).disabled).toBe(true);
});

it("preserves an edit after an ambiguous save and asks for a fresh read", async () => {
  mocks.patch.mockRejectedValueOnce(new RequestError("network"));
  mount("/?section=tasks&taskId=2");
  fireEvent.click(await screen.findByRole("button", { name: "Edit task" }));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Uncertain draft" } });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Editing this task" },
  });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(await screen.findByText(/save result is not confirmed/i)).toBeTruthy();
  expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Uncertain draft");
  expect(screen.getByRole("button", { name: "Reload task and discard draft" })).toBeTruthy();
  expect(mocks.patch).toHaveBeenCalledTimes(1);
});

it("clears a due date explicitly without changing untouched fields", async () => {
  mocks.patch.mockResolvedValue({ id: "2", version: 2, status: "updated" });
  mount("/?section=tasks&taskId=2");
  fireEvent.click(await screen.findByRole("button", { name: "Edit task" }));
  fireEvent.change(screen.getByLabelText("Due date and time (Asia/Colombo)"), {
    target: { value: "" },
  });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Clearing the due date" },
  });
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(mocks.patch).toHaveBeenCalledTimes(1));
  expect(mocks.patch.mock.calls[0][1]).toEqual({
    expected_version: 1,
    due_at: null,
    reason: "Clearing the due date",
  });
});

it("identifies missing task fields and confirms reminder scheduling at the Colombo due time", async () => {
  mocks.create.mockImplementation(async (body) => ({ id: "2", operation_id: body.operation_id }));
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  const save = screen.getByRole("button", { name: "Create task" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  const title = screen.getByLabelText("Title");
  fireEvent.click(save);
  expect(title.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(title, { target: { value: "Review delivery" } });
  const assignee = screen.getByLabelText("Assigned to");
  fireEvent.click(save);
  expect(assignee.getAttribute("aria-invalid")).toBe("true");
  fireEvent.change(assignee, { target: { value: "7" } });
  fireEvent.click(screen.getByRole("checkbox", { name: /enable a due-time reminder/i }));
  const due = screen.getByLabelText("Due date and time (Asia/Colombo)");
  fireEvent.click(save);
  expect(due.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("Set a due date and time to enable the reminder.")).toBeTruthy();
  fireEvent.change(due, { target: { value: "2026-11-14T00:10" } });
  const reason = screen.getByLabelText("Reason for this change");
  fireEvent.click(save);
  expect(reason.getAttribute("aria-invalid")).toBe("true");
  expect(mocks.create).not.toHaveBeenCalled();
  fireEvent.change(reason, { target: { value: "Arrange the delivery review" } });
  fireEvent.click(save);
  await screen.findByText("Task saved. The in-app reminder is scheduled for the due time.");
  expect(mocks.create.mock.calls[0][0]).toMatchObject({
    due_at: "2026-11-13T18:40:00.000Z",
    reminder_enabled: true,
  });
});

it("shows a server-ineligible assignee without exposing internal details or losing the draft", async () => {
  mocks.create.mockRejectedValueOnce(
    new RequestError("Private diagnostic", 422, "TASK_ASSIGNEE_INELIGIBLE"),
  );
  mount();
  fireEvent.click(screen.getByRole("button", { name: "Create task" }));
  const save = screen.getByRole("button", { name: "Create task" });
  await waitFor(() => expect(save).toHaveProperty("disabled", false));
  fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Review delivery" } });
  const assignee = screen.getByLabelText("Assigned to");
  fireEvent.change(assignee, { target: { value: "7" } });
  fireEvent.change(screen.getByLabelText("Reason for this change"), {
    target: { value: "Arrange the delivery review" },
  });
  fireEvent.click(save);
  const alert = await screen.findByText(
    "Choose a staff member who is currently eligible for this task.",
  );
  expect(assignee.getAttribute("aria-describedby")).toBe(alert.id);
  expect(assignee).toHaveProperty("value", "7");
  expect(screen.queryByText("Private diagnostic")).toBeNull();
});

it("restores the list and task detail with browser history", async () => {
  mocks.manage = false;
  mount();
  fireEvent.click(await screen.findByRole("link", { name: /Synthetic delivery/ }));
  expect(await screen.findByRole("heading", { name: "Task details" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Test back" }));
  expect(await screen.findByRole("link", { name: /Synthetic delivery/ })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Test forward" }));
  expect(await screen.findByRole("heading", { name: "Task details" })).toBeTruthy();
});

it("focuses the editor and returns focus when its draft is discarded", async () => {
  mount();
  const launch = await screen.findByRole("button", { name: "Create task" });
  fireEvent.click(launch);
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Create task" }));
  fireEvent.click(screen.getByRole("button", { name: "Discard draft" }));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Create task" }));
});
