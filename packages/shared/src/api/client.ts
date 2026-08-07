const API_BASE = import.meta.env.VITE_API_URL || "/api";
import { authClient } from "../auth/auth-client";
import { clearAccessToken, getAccessToken } from "../auth/token-manager";

export async function request<T>(path: string, options?: RequestInit, retried = false): Promise<T> {
  const token = await getAccessToken(retried);
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  });
  if (res.status === 401 && !retried) return request<T>(path, options, true);
  if (res.status === 401) {
    clearAccessToken();
    await authClient.signOut().catch(() => undefined);
    window.location.href = "/";
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Request failed" }));
    throw new Error(err.detail || "Request failed");
  }
  return res.json();
}

export async function requestFormData<T>(path: string, body: FormData, retried = false): Promise<T> {
  const token = await getAccessToken(retried);
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    body,
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (response.status === 401 && !retried) return requestFormData<T>(path, body, true);
  if (response.status === 401) {
    clearAccessToken();
    await authClient.signOut().catch(() => undefined);
    window.location.href = "/";
    throw new Error("Unauthorized");
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({ detail: "Upload failed" }));
    throw new Error(typeof error.detail === "string" ? error.detail : "Upload failed");
  }
  return response.json();
}
