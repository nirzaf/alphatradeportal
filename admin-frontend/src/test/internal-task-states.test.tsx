import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import type { Task } from "@/api/tasks";

const mocks = vi.hoisted(() => ({
  transition: vi.fn(),
  list: vi.fn(),
  detail: vi.fn(),
  history: vi.fn(),
  people: vi.fn(),
  comments: vi.fn(),
  postComment: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: "test",
    data: { access_version: 1 },
    can: (key: string) => ["tasks.read", "tasks.update", "tasks.manage"].includes(key),
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessTokenClaims: () => ({}) }));
vi.mock("@/api/tasks", () => ({
  transitionTask: mocks.transition,
  listTasks: mocks.list,
  getTask: mocks.detail,
  getTaskHistory: mocks.history,
  getTaskComments: mocks.comments,
  postTaskComment: mocks.postComment,
  listTaskAssignees: mocks.people,
  createTask: vi.fn(),
  patchTask: vi.fn(),
}));
import TaskStateActions from "@/components/dashboard/tasks/TaskStateActions";
import TaskComments from "@/components/dashboard/tasks/TaskComments";
import TasksSection from "@/components/dashboard/tasks/TasksSection";

const task: Task = {
  id: "2",
  title: "Synthetic task",
  description: "",
  assignee_id: "7",
  assignee_name: "Test Staff",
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
  allowed_transitions: ["in_progress", "blocked", "completed"],
};
const completion = {
  id: "1",
  action: "transitioned" as const,
  actor_name: "Test Staff",
  previous_status: "pending" as const,
  status: "completed" as const,
  reason: null,
  created_at: "2026-10-30T01:00:00Z",
};
let clients: QueryClient[] = [];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ rows: [task], total_count: 1, page: 1, limit: 25 });
  mocks.detail.mockResolvedValue(task);
  mocks.history.mockResolvedValue({ rows: [], total_count: 0, page: 1, limit: 25 });
  mocks.comments.mockResolvedValue({ rows: [], total_count: 0, page: 1, limit: 25 });
  mocks.postComment.mockResolvedValue({});
  mocks.people.mockResolvedValue({ rows: [], total_count: 0, page: 1, limit: 100 });
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
});

function client() {
  const value = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(value);
  return value;
}
function actions(value: Task = task, language: "en" | "ta" | "si" = "en") {
  const queryClient = client();
  const props = {
    task: value,
    scope: "synthetic-scope",
    onDirtyChange: vi.fn(),
    onForbidden: vi.fn(),
    onRefresh: vi.fn().mockResolvedValue(true),
    onSuccess: vi.fn(),
  };
  const tree = (current: Task) => (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider fixedLanguage={language}>
        <TaskStateActions {...props} task={current} />
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { ...render(tree(value)), props, tree };
}

function comments() {
  const queryClient = client();
  const onForbidden = vi.fn();
  const tree = (scope = "synthetic-scope", taskId = "2") => (
    <QueryClientProvider client={queryClient}>
      <LanguageProvider fixedLanguage="en">
        <TaskComments
          key={`${scope}:${taskId}`}
          taskId={taskId}
          scope={scope}
          canWrite
          onForbidden={onForbidden}
        />
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { ...render(tree()), onForbidden, tree };
}

it("identifies local and confirmed server comment validation on the editable body", async () => {
  comments();
  const input = screen.getByLabelText("Add a comment");
  const post = screen.getByRole("button", { name: "Post comment" });
  for (const body of ["   ", "x".repeat(1001)]) {
    fireEvent.change(input, { target: { value: body } });
    fireEvent.click(post);
    const error = screen.getByText("Enter a comment of 1 to 1,000 characters.");
    expect(input.getAttribute("aria-describedby")).toBe(error.id);
  }
  expect(mocks.postComment).not.toHaveBeenCalled();
  mocks.postComment.mockRejectedValueOnce(
    new RequestError("Private diagnostic", 422, "INPUT_INVALID", null, "comment-validation-ref"),
  );
  fireEvent.change(input, { target: { value: "Review this comment" } });
  fireEvent.click(post);
  await screen.findByText(/comment-validation-ref/);
  expect(input).toHaveProperty("value", "Review this comment");
  expect(input).toHaveProperty("disabled", false);
  expect(screen.queryByText("Private diagnostic")).toBeNull();
  expect(screen.queryByRole("button", { name: "Retry the same comment" })).toBeNull();
});

it("clears a confirmed operation conflict and keeps posted status after a list failure", async () => {
  comments();
  await screen.findByText("No comments yet.");
  mocks.postComment.mockRejectedValueOnce(new RequestError("Private", 409, "OPERATION_CONFLICT"));
  const input = screen.getByLabelText("Add a comment");
  fireEvent.change(input, { target: { value: "Original comment" } });
  fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
  await screen.findByText(/conflicts with an earlier one/i);
  expect(input).toHaveProperty("value", "Original comment");
  expect(input).toHaveProperty("disabled", false);
  mocks.comments.mockRejectedValueOnce(new RequestError("Private read failure", 503));
  fireEvent.change(input, { target: { value: "Reviewed comment" } });
  fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
  await screen.findByText("Comments are unavailable. Try again.");
  expect(screen.getByText("Comment posted.").getAttribute("role")).toBe("status");
  expect(mocks.postComment.mock.calls[1][1].operation_id).not.toBe(
    mocks.postComment.mock.calls[0][1].operation_id,
  );
});

it.each([403, 404])("clears a protected comment intent on %s", async (status) => {
  const view = comments();
  mocks.postComment.mockRejectedValueOnce(new RequestError("Private", status));
  fireEvent.change(screen.getByLabelText("Add a comment"), { target: { value: "Comment draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
  await waitFor(() => expect(view.onForbidden).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("button", { name: "Retry the same comment" })).toBeNull();
});

it("restores an uncertain comment only in its original principal and task scope", async () => {
  const view = comments();
  mocks.postComment.mockRejectedValueOnce(new Error("Lost response"));
  fireEvent.change(screen.getByLabelText("Add a comment"), { target: { value: "Scoped comment" } });
  fireEvent.click(screen.getByRole("button", { name: "Post comment" }));
  await screen.findByText(/retry the same comment before changing it/i);
  for (const [scope, taskId] of [
    ["other-scope", "2"],
    ["synthetic-scope", "3"],
  ]) {
    view.rerender(view.tree(scope, taskId));
    expect(screen.getByLabelText("Add a comment")).toHaveProperty("value", "");
  }
  view.rerender(view.tree());
  fireEvent.click(screen.getByRole("button", { name: "Retry the same comment" }));
  await screen.findByText("Comment posted.");
  expect(mocks.postComment.mock.calls[1]).toEqual(mocks.postComment.mock.calls[0]);
});

it("does not render a reopen control when the server denies it", () => {
  actions({ ...task, status: "completed", allowed_transitions: [] });
  expect(screen.queryByRole("button", { name: "Reopen task" })).toBeNull();
});

it("protects a context draft from being replaced by another task action", async () => {
  const queryClient = client();
  render(
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <MemoryRouter initialEntries={["/?section=tasks&taskId=2"]}>
          <TasksSection scope="synthetic-scope" />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Edit related records" }));
  fireEvent.change(screen.getByLabelText("Reason for changing links"), {
    target: { value: "Review this related record" },
  });
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Edit task" }) as HTMLButtonElement).disabled).toBe(
      true,
    ),
  );
  expect((screen.getByRole("button", { name: "Create task" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(
    (screen.getByRole("button", { name: "Mark completed" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it("reloads a conflict without repeating the transition", async () => {
  mocks.transition.mockRejectedValueOnce(new RequestError("conflict", 409, "VERSION_CONFLICT"));
  const view = actions();
  fireEvent.click(screen.getByRole("button", { name: "Mark completed" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm status change" }),
  );
  expect(await screen.findByText(/task changed/i)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Reload status" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(view.props.onRefresh).toHaveBeenCalledTimes(1);
  expect(mocks.transition).toHaveBeenCalledTimes(1);
});

it("keeps an uncertain transition for explicit exact retry after closing", async () => {
  mocks.transition.mockRejectedValueOnce(new RequestError("network"));
  mocks.transition.mockImplementationOnce(async (id, body) => ({
    id,
    operation_id: body.operation_id,
    replayed: true,
    version: 2,
    status: "completed",
    outcome: "updated",
  }));
  const view = actions();
  fireEvent.click(screen.getByRole("button", { name: "Mark completed" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm status change" }),
  );
  expect(await screen.findByText(/status result is not confirmed/i)).toBeTruthy();
  const original = mocks.transition.mock.calls[0][1];
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(mocks.transition).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Review pending status change" }));
  fireEvent.click(screen.getByRole("button", { name: "Retry the same request" }));
  await waitFor(() => expect(view.props.onSuccess).toHaveBeenCalledTimes(1));
  expect(mocks.transition.mock.calls[1][1]).toEqual(original);
});

it("distinguishes an in-flight status change from an uncertain result", async () => {
  let resolve: ((value: unknown) => void) | undefined;
  mocks.transition.mockImplementation(
    (_id, _body) =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const view = actions();
  fireEvent.click(screen.getByRole("button", { name: "Mark completed" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm status change" }),
  );
  expect(await screen.findByText("Saving status…")).toBeTruthy();
  expect(screen.queryByText(/status result is not confirmed/i)).toBeNull();
  const body = mocks.transition.mock.calls[0][1];
  resolve?.({
    id: "2",
    operation_id: body.operation_id,
    replayed: false,
    version: 2,
    status: "completed",
    outcome: "updated",
  });
  await waitFor(() => expect(view.props.onSuccess).toHaveBeenCalledTimes(1));
});

it("uses the version reviewed when the dialog opened", async () => {
  mocks.transition.mockRejectedValueOnce(new RequestError("conflict", 409, "VERSION_CONFLICT"));
  const view = actions();
  fireEvent.click(screen.getByRole("button", { name: "Mark completed" }));
  view.rerender(view.tree({ ...task, version: 2 }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm status change" }),
  );
  await waitFor(() => expect(mocks.transition).toHaveBeenCalledTimes(1));
  expect(mocks.transition.mock.calls[0][1].expected_version).toBe(1);
});

it("restores focus after cancel and translates action labels", async () => {
  const view = actions();
  const trigger = screen.getByRole("button", { name: "Mark blocked" });
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole("dialog")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
  view.unmount();
  actions(task, "ta");
  expect(screen.getByRole("button", { name: "தடைப்பட்டதாகக் குறி" })).toBeTruthy();
  cleanup();
  actions(task, "si");
  expect(screen.getByRole("button", { name: "අවහිර ලෙස සලකුණු කරන්න" })).toBeTruthy();
});

it("retains completion history after reopening and focuses the current status", async () => {
  const completed: Task = {
    ...task,
    status: "completed",
    version: 2,
    completed_at: "2026-10-30T01:00:00Z",
    completed_by: "7",
    allowed_transitions: ["pending"],
  };
  const reopened: Task = {
    ...task,
    status: "pending",
    version: 3,
    allowed_transitions: ["in_progress", "blocked", "completed"],
  };
  mocks.detail.mockResolvedValueOnce(completed).mockResolvedValue(reopened);
  mocks.history
    .mockResolvedValueOnce({ rows: [completion], total_count: 1, page: 1, limit: 25 })
    .mockResolvedValue({
      rows: [
        {
          ...completion,
          id: "2",
          previous_status: "completed",
          status: "pending",
          reason: "Reviewing again",
        },
        completion,
      ],
      total_count: 2,
      page: 1,
      limit: 25,
    });
  mocks.transition.mockImplementation(async (id, body) => ({
    id,
    operation_id: body.operation_id,
    replayed: false,
    version: 3,
    status: "pending",
    outcome: "updated",
  }));
  const queryClient = client();
  render(
    <QueryClientProvider client={queryClient}>
      <LanguageProvider>
        <MemoryRouter initialEntries={["/?section=tasks&taskId=2"]}>
          <TasksSection scope="synthetic-scope" />
        </MemoryRouter>
      </LanguageProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Reopen task" }));
  fireEvent.change(screen.getByLabelText("Reason (required for blocking or reopening)"), {
    target: { value: "Reviewing this again" },
  });
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm status change" }),
  );
  await waitFor(() => expect(screen.getByText("Task status updated.")).toBeTruthy());
  expect(screen.getByText("Pending → Completed")).toBeTruthy();
  expect(screen.getByText("Completed → Pending")).toBeTruthy();
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Pending"));
});
