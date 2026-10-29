const KEY = "atc.logout-intent.v1";
let pending = false;
export function hasLogoutIntent(): boolean {
  try {
    return pending || sessionStorage.getItem(KEY) === "pending";
  } catch {
    return pending;
  }
}
export function setLogoutIntent(): void {
  pending = true;
  try {
    sessionStorage.setItem(KEY, "pending");
  } catch {
    /* Memory still fences this tab. */
  }
}
export function clearLogoutIntent(): void {
  pending = false;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* Storage may be unavailable. */
  }
}
