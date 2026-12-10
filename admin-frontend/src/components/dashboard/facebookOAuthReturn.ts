import { MARKETING_TABS, type MarketingTab } from "./adminDashboardQuery";

const storageKey = "alphatrade:facebook-oauth-return";
const lifetime = 15 * 60_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const pageIdentity = /^[1-9][0-9]{0,19}$/;

type ReturnContext = {
  scope: string;
  tab: MarketingTab;
  productId: number | null;
  revisionId: string | null;
  pageId: string | null;
  language: "en" | "ta" | "si";
  flow: "connect" | "reconnect";
  startedAt: number;
};

export function saveFacebookOAuthReturn(context: Omit<ReturnContext, "startedAt">) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ ...context, startedAt: Date.now() }));
    // ui-feedback-ignore: OAuth can still complete in Connections when session storage is unavailable.
  } catch {
    return;
  }
}

export function readFacebookOAuthReturn(scope: string): ReturnContext | null {
  try {
    const value: Partial<ReturnContext> | null = JSON.parse(
      sessionStorage.getItem(storageKey) ?? "null",
    );
    if (
      !value ||
      value.scope !== scope ||
      !value.tab ||
      !MARKETING_TABS.includes(value.tab) ||
      !value.startedAt ||
      !Number.isFinite(value.startedAt) ||
      Date.now() - value.startedAt < 0 ||
      Date.now() - value.startedAt > lifetime ||
      (value.productId !== null &&
        (!Number.isSafeInteger(value.productId) || Number(value.productId) <= 0)) ||
      (value.revisionId !== null &&
        (typeof value.revisionId !== "string" || !uuid.test(value.revisionId))) ||
      (value.pageId !== null &&
        (typeof value.pageId !== "string" || !pageIdentity.test(value.pageId))) ||
      (value.language !== "en" && value.language !== "ta" && value.language !== "si") ||
      (value.flow !== "connect" && value.flow !== "reconnect")
    )
      return null;
    return value as ReturnContext;
  } catch {
    return null;
  }
}

export function clearFacebookOAuthReturn() {
  try {
    sessionStorage.removeItem(storageKey);
    // ui-feedback-ignore: There is no accessible stored context to remove.
  } catch {
    return;
  }
}
