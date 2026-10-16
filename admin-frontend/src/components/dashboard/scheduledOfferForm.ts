// Sri Lanka has a fixed UTC+05:30 offset for the supported schedule dates.
export function colomboInputToUtc(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+05:30`);
  if (!Number.isFinite(date.getTime())) return null;
  const roundtrip = new Date(date.getTime() + 330 * 60_000).toISOString().slice(0, 16);
  return roundtrip === value ? date.toISOString() : null;
}

export function utcToColomboInput(value?: string | null): string {
  if (!value) return "";
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp)
    ? new Date(timestamp + 330 * 60_000).toISOString().slice(0, 16)
    : "";
}
