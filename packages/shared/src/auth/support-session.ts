import { exchangeSupportSession, revokeSupportSession, type SupportPortal } from "../api/support";

const STORAGE_KEY = "atc.support-session.v1";
export const SUPPORT_SESSION_CHANGED = "atc:support-session-changed";
type SupportState = {
  token: string | null;
  portal: SupportPortal;
  ended: boolean;
  revokeFailed?: boolean;
};
let storageFallback: SupportState | null = null;
let storageWriteFailed = false;

function readState(): SupportState | null {
  if (storageWriteFailed) return storageFallback;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    let value: SupportState | null;
    try {
      value = JSON.parse(raw);
    } catch {
      return { portal: "buyer", token: null, ended: true };
    }
    if (!value || !["admin", "buyer"].includes(value.portal))
      return { portal: "buyer", token: null, ended: true };
    return value;
  } catch {
    return storageFallback;
  }
}

function saveState(value: SupportState) {
  storageFallback = value;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    storageWriteFailed = false;
  } catch {
    storageWriteFailed = true;
  }
  window.dispatchEvent(new Event(SUPPORT_SESSION_CHANGED));
  return !storageWriteFailed;
}

export function isSupportSession(): boolean {
  return readState() !== null;
}

export function supportClaims(token: string): Record<string, unknown> {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

export function expireSupportSession(revokeFailed = false): void {
  const state = readState();
  if (state && (!state.ended || state.revokeFailed !== revokeFailed))
    saveState({ ...state, token: null, ended: true, revokeFailed });
}

export function supportRevocationFailed(): boolean {
  return readState()?.revokeFailed === true;
}

export function getSupportToken(): string | null {
  const state = readState();
  if (!state || state.ended || !state.token) return null;
  const claims = supportClaims(state.token);
  if (typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) {
    expireSupportSession();
    return null;
  }
  return state.token;
}

/** Run before mounting auth, routing or diagnostics. Fragments never reach HTTP logs. */
export async function initializeSupportSession(portal: SupportPortal): Promise<void> {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  if (!fragment.has("support")) {
    const state = readState();
    if (state && state.portal !== portal) expireSupportSession();
    return;
  }
  const code = fragment.get("support") || "";
  if (!saveState({ portal, token: null, ended: false })) {
    // Without persistent tab storage, leave only a non-secret failure marker.
    // A reload must stay fail-closed instead of restoring the operator's cookie.
    window.history.replaceState(
      null,
      "",
      window.location.pathname + window.location.search + "#support=unavailable",
    );
    expireSupportSession();
    return;
  }
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (code === "unavailable") {
    expireSupportSession();
    return;
  }
  try {
    const { token } = await exchangeSupportSession(code, portal);
    const claims = supportClaims(token);
    if (
      !claims.support_session_id ||
      (claims.support_role !== portal &&
        !(portal === "admin" && claims.support_role === "catalog_staff")) ||
      typeof claims.exp !== "number" ||
      claims.exp * 1000 <= Date.now()
    )
      throw new Error("INVALID_SUPPORT_SESSION");
    saveState({ portal, token, ended: false });
  } catch {
    expireSupportSession();
  }
}

export async function endSupportSession(): Promise<void> {
  const token = getSupportToken();
  // Keep the ended marker: reloading this tab must never fall back to the operator's cookie.
  if (token) {
    try {
      await revokeSupportSession(token);
    } catch (error) {
      expireSupportSession(true);
      throw error;
    }
  }
  expireSupportSession();
}

export function assertNormalAuthSession(): void {
  if (isSupportSession()) throw new Error("SUPPORT_AUTH_ACTION_UNAVAILABLE");
}
