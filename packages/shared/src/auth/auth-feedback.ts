export function isAuthServiceUnavailable(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const error = cause as { code?: unknown; name?: unknown; status?: unknown };
  return (
    error.code === "AUTH_TRANSPORT_FAILED" ||
    error.status === 0 ||
    error.name === "AbortError" ||
    (cause instanceof TypeError &&
      /failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(
        cause.message,
      ))
  );
}
