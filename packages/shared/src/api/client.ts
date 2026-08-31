import { authClient } from "../auth/auth-client";
import { clearAccessToken, getAccessToken } from "../auth/token-manager";
import { resetSessionQueryCache } from "../query/session-cache";
import { API_BASE_URL } from "./base-url";
import { recordApiFailure } from "../diagnostics/clientDiagnostics";

export class RequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: Record<string, unknown> | null;
  readonly kind: "network" | "unauthorized" | "validation" | "server";
  readonly requestId: string | null;

  constructor(
    message: string,
    status = 0,
    code: string | null = null,
    details: Record<string, unknown> | null = null,
    requestId: string | null = null,
  ) {
    super(message);
    this.name = "RequestError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
    this.kind =
      status === 401
        ? "unauthorized"
        : status >= 500
          ? "server"
          : status >= 400
            ? "validation"
            : "network";
  }
}

async function parseError(response: Response, fallback: string) {
  const body = await response.json().catch(() => ({}));
  const nestedDetail = typeof body.detail === "object" && body.detail !== null ? body.detail : null;
  const message = typeof body.message === "string" ? body.message : null;
  const nestedMessage = typeof nestedDetail?.message === "string" ? nestedDetail.message : null;
  const detail = typeof body.detail === "string" ? body.detail : null;
  const displayMessage = message ?? nestedMessage ?? detail ?? fallback;
  const code =
    typeof body.code === "string"
      ? body.code
      : typeof nestedDetail?.code === "string"
        ? nestedDetail.code
        : typeof body.detail === "string" && /^[A-Z][A-Z0-9_]+$/.test(body.detail)
          ? body.detail
          : null;
  const data = typeof body.data === "object" && body.data !== null ? body.data : null;
  const requestId =
    typeof body.request_id === "string"
      ? body.request_id
      : (response.headers.get("x-request-id") ?? response.headers.get("x-correlation-id"));
  return new RequestError(displayMessage, response.status, code, nestedDetail ?? data, requestId);
}

export function isAbortError(cause: unknown, signal?: AbortSignal | null): boolean {
  if (signal?.aborted) return true;
  if (cause instanceof DOMException && cause.name === "AbortError") return true;
  if (cause instanceof Error) {
    const msg = cause.message.toLowerCase();
    if (
      cause.name === "AbortError" ||
      msg.includes("abort") ||
      msg.includes("cancelled") ||
      msg.includes("canceled")
    ) {
      return true;
    }
  }
  return false;
}

export type RequestOptions = RequestInit & {
  /** Keep non-critical telemetry from changing the authenticated app session. */
  suppressUnauthorizedRedirect?: boolean;
};

export async function request<T>(
  path: string,
  options?: RequestOptions,
  retried = false,
): Promise<T> {
  const { suppressUnauthorizedRedirect, ...fetchOptions } = options ?? {};
  const token = await getAccessToken(retried);
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...fetchOptions.headers,
      },
    });
  } catch (cause) {
    if (isAbortError(cause, fetchOptions.signal)) {
      throw cause instanceof DOMException && cause.name === "AbortError"
        ? cause
        : new DOMException("The user aborted a request.", "AbortError");
    }
    const error = new RequestError("Network request failed");
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  if (res.status === 401 && !retried) return request<T>(path, options, true);
  if (res.status === 401) {
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      status: 401,
      code: "UNAUTHORIZED",
      requestId: res.headers.get("x-request-id") || res.headers.get("x-correlation-id"),
      name: "RequestError",
    });
    if (!suppressUnauthorizedRedirect) {
      await resetSessionQueryCache();
      clearAccessToken();
      await authClient.signOut().catch(() => undefined);
      window.location.href = "/";
    }
    throw new RequestError("Unauthorized", 401);
  }
  if (!res.ok) {
    const error = await parseError(res, "Request failed");
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  return res.json();
}

export async function requestStream(
  path: string,
  options?: RequestOptions,
  retried = false,
): Promise<Response> {
  const { suppressUnauthorizedRedirect, ...fetchOptions } = options ?? {};
  const token = await getAccessToken(retried);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      credentials: "include",
      headers: {
        Accept: "text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...fetchOptions.headers,
      },
    });
  } catch (cause) {
    if (isAbortError(cause, fetchOptions.signal)) {
      throw cause instanceof DOMException && cause.name === "AbortError"
        ? cause
        : new DOMException("The user aborted a request.", "AbortError");
    }
    const error = new RequestError("Network request failed");
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  if (response.status === 401 && !retried) return requestStream(path, options, true);
  if (response.status === 401) {
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      status: 401,
      code: "UNAUTHORIZED",
      requestId: response.headers.get("x-request-id") || response.headers.get("x-correlation-id"),
      name: "RequestError",
    });
    if (!suppressUnauthorizedRedirect) {
      await resetSessionQueryCache();
      clearAccessToken();
      await authClient.signOut().catch(() => undefined);
      window.location.href = "/";
    }
    throw new RequestError("Unauthorized", 401);
  }
  if (!response.ok) {
    const error = await parseError(response, "Notification stream request failed");
    recordApiFailure({
      method: String(fetchOptions.method || "GET"),
      path,
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  return response;
}

export type FileResponse = {
  blob: Blob;
  filename: string | null;
};

function responseFilename(response: Response): string | null {
  const disposition = response.headers.get("content-disposition");
  if (!disposition) return null;
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) return decodeURIComponent(utf8Match[1]);
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
}

export async function requestFile(
  path: string,
  options?: RequestInit,
  retried = false,
): Promise<FileResponse> {
  const token = await getAccessToken(retried);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      credentials: "include",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options?.headers,
      },
    });
  } catch (cause) {
    if (isAbortError(cause, options?.signal)) {
      throw cause instanceof DOMException && cause.name === "AbortError"
        ? cause
        : new DOMException("The user aborted a request.", "AbortError");
    }
    const error = new RequestError("Network request failed");
    recordApiFailure({
      method: String(options?.method || "GET"),
      path,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  if (response.status === 401 && !retried) return requestFile(path, options, true);
  if (response.status === 401) {
    recordApiFailure({
      method: String(options?.method || "GET"),
      path,
      status: 401,
      code: "UNAUTHORIZED",
      requestId: response.headers.get("x-request-id") || response.headers.get("x-correlation-id"),
      name: "RequestError",
    });
    await resetSessionQueryCache();
    clearAccessToken();
    await authClient.signOut().catch(() => undefined);
    window.location.href = "/";
    throw new RequestError("Unauthorized", 401);
  }
  if (!response.ok) {
    const error = await parseError(response, "File request failed");
    recordApiFailure({
      method: String(options?.method || "GET"),
      path,
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  return { blob: await response.blob(), filename: responseFilename(response) };
}

export async function requestFormData<T>(
  path: string,
  body: FormData,
  options?: RequestInit,
  retried = false,
): Promise<T> {
  const token = await getAccessToken(retried);
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      method: "POST",
      body,
      credentials: "include",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options?.headers },
    });
  } catch (cause) {
    if (isAbortError(cause, options?.signal)) {
      throw cause instanceof DOMException && cause.name === "AbortError"
        ? cause
        : new DOMException("The user aborted a request.", "AbortError");
    }
    const error = new RequestError("Network request failed");
    recordApiFailure({ method: "POST", path, name: error.name, stack: error.stack });
    throw error;
  }
  if (response.status === 401 && !retried) return requestFormData<T>(path, body, options, true);
  if (response.status === 401) {
    recordApiFailure({
      method: "POST",
      path,
      status: 401,
      code: "UNAUTHORIZED",
      requestId: response.headers.get("x-request-id") || response.headers.get("x-correlation-id"),
      name: "RequestError",
    });
    await resetSessionQueryCache();
    clearAccessToken();
    await authClient.signOut().catch(() => undefined);
    window.location.href = "/";
    throw new RequestError("Unauthorized", 401);
  }
  if (!response.ok) {
    const error = await parseError(response, "Upload failed");
    recordApiFailure({
      method: "POST",
      path,
      status: error.status,
      code: error.code,
      requestId: error.requestId,
      name: error.name,
      stack: error.stack,
    });
    throw error;
  }
  return response.json();
}
