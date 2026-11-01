import { expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import {
  createTask,
  getTask,
  getTaskComments,
  getTaskHistory,
  listTaskAssignees,
  listTasks,
  patchTask,
  postTaskComment,
  putTaskContext,
  transitionTask,
} from "@/api/tasks";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn() }));

it("uses bounded task endpoints and disables automatic retries for mutations", async () => {
  const signal = new AbortController().signal;
  const createBody = { title: "Review", operation_id: "create-op" } as never;
  const patchBody = { expected_version: 1, reason: "Update task" } as never;
  const transitionBody = { expected_version: 1, operation_id: "transition-op" } as never;
  const contextBody = { expected_version: 1, operation_id: "context-op" } as never;
  const commentBody = { operation_id: "comment-op", body: "Reviewed" } as never;

  await listTasks(2, false, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks?page=2&limit=25", { signal });
  await listTasks(3, true);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks?page=3&limit=25&overdue=true", {
    signal: undefined,
  });
  await getTask("9", signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9", { signal });
  await listTaskAssignees(2, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/assignees?page=2&limit=100", { signal });
  await getTaskHistory("9", 4, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9/history?page=4&limit=25", { signal });
  await getTaskComments("9", 5, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9/comments?page=5&limit=25", { signal });

  await createTask(createBody, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks", {
    method: "POST",
    body: JSON.stringify(createBody),
    noAutomaticRetry: true,
    signal,
  });
  await patchTask("9", patchBody, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9", {
    method: "PATCH",
    body: JSON.stringify(patchBody),
    noAutomaticRetry: true,
    signal,
  });
  await postTaskComment("9", commentBody, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9/comments", {
    method: "POST",
    body: JSON.stringify(commentBody),
    noAutomaticRetry: true,
    signal,
  });
  await transitionTask("9", transitionBody, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9/transitions", {
    method: "POST",
    body: JSON.stringify(transitionBody),
    noAutomaticRetry: true,
    signal,
  });
  await putTaskContext("9", contextBody, signal);
  expect(request).toHaveBeenLastCalledWith("/admin/tasks/9/context", {
    method: "PUT",
    body: JSON.stringify(contextBody),
    noAutomaticRetry: true,
    signal,
  });
});
