import type { components } from "@alphatrade/shared";
import { request } from "@alphatrade/shared/api";

type S = components["schemas"];
export type Task = S["TaskOut"];
export type TaskCreate = S["TaskCreate"];
export type TaskPatch = S["TaskPatch"];
export type TaskPerson = S["TaskPerson"];
export type TaskTransition = S["TaskTransition"];
export type TaskContextPut = S["TaskContextPut"];
export type TaskComment = S["TaskCommentOut"];
export type TaskCommentCreate = S["TaskCommentCreate"];

export function listTasks(page: number, overdue: boolean, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), limit: "25" });
  if (overdue) params.set("overdue", "true");
  return request<S["TaskPage"]>(`/admin/tasks?${params}`, { signal });
}
export function getTask(id: string, signal?: AbortSignal) {
  return request<Task>(`/admin/tasks/${id}`, { signal });
}
export function listTaskAssignees(page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), limit: "100" });
  return request<S["TaskAssigneePage"]>(`/admin/tasks/assignees?${params}`, { signal });
}
export function createTask(body: TaskCreate, signal?: AbortSignal) {
  return request<S["TaskCreated"]>("/admin/tasks", {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
    signal,
  });
}
export function patchTask(id: string, body: TaskPatch, signal?: AbortSignal) {
  return request<S["TaskUpdated"]>(`/admin/tasks/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
    signal,
  });
}
export function getTaskHistory(id: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), limit: "25" });
  return request<S["TaskHistoryPage"]>(`/admin/tasks/${id}/history?${params}`, { signal });
}
export function getTaskComments(id: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), limit: "25" });
  return request<S["TaskCommentPage"]>(`/admin/tasks/${id}/comments?${params}`, { signal });
}
export function postTaskComment(id: string, body: TaskCommentCreate, signal?: AbortSignal) {
  return request<TaskComment>(`/admin/tasks/${id}/comments`, {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
    signal,
  });
}
export function transitionTask(id: string, body: TaskTransition, signal?: AbortSignal) {
  return request<S["TaskTransitioned"]>(`/admin/tasks/${id}/transitions`, {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
    signal,
  });
}
export function putTaskContext(id: string, body: TaskContextPut, signal?: AbortSignal) {
  return request<S["TaskContextUpdated"]>(`/admin/tasks/${id}/context`, {
    method: "PUT",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
    signal,
  });
}
