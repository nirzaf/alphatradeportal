export type PendingFacebookOperation = {
  context: string;
  pageId: string;
  revisionId: string;
  operationId: string;
  language: "en" | "ta" | "si";
  startedAt: number;
};

const STORAGE_PREFIX = "alphatrade:facebook-publication-pending:v1:";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAGE_ID = /^(?:0|[1-9][0-9]{0,19})$/;

function storageKey(pageId: string, revisionId: string): string {
  return `${STORAGE_PREFIX}${pageId}:${revisionId}`;
}

export function readPendingFacebookOperation(
  context: string,
  pageId: string,
  revisionId: string,
): PendingFacebookOperation | null {
  try {
    if (!PAGE_ID.test(pageId) || !UUID.test(revisionId)) return null;
    const raw = window.sessionStorage.getItem(storageKey(pageId, revisionId));
    if (!raw || raw.length > 2_000) return null;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const pending = value as Partial<PendingFacebookOperation>;
    if (
      pending.context !== context ||
      typeof pending.pageId !== "string" ||
      !PAGE_ID.test(pending.pageId) ||
      typeof pending.revisionId !== "string" ||
      !UUID.test(pending.revisionId) ||
      typeof pending.operationId !== "string" ||
      !UUID.test(pending.operationId) ||
      !["en", "ta", "si"].includes(pending.language ?? "") ||
      typeof pending.startedAt !== "number" ||
      !Number.isSafeInteger(pending.startedAt) ||
      pending.startedAt <= 0
    ) {
      return null;
    }
    return pending as PendingFacebookOperation;
  } catch {
    return null;
  }
}

export function writePendingFacebookOperation(pending: PendingFacebookOperation): boolean {
  try {
    if (
      !PAGE_ID.test(pending.pageId) ||
      !UUID.test(pending.revisionId) ||
      !UUID.test(pending.operationId)
    ) {
      return false;
    }
    window.sessionStorage.setItem(
      storageKey(pending.pageId, pending.revisionId),
      JSON.stringify(pending),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearPendingFacebookOperation(
  pageId: string,
  revisionId: string,
  operationId: string,
): void {
  try {
    const key = storageKey(pageId, revisionId);
    const existing = window.sessionStorage.getItem(key);
    if (!existing) return;
    const parsed: unknown = JSON.parse(existing);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "operationId" in parsed &&
      parsed.operationId === operationId
    ) {
      window.sessionStorage.removeItem(key);
    }
    // ui-feedback-ignore: Cleanup failure can only leave the attempt safely blocked.
  } catch {
    return;
  }
}

export function clearAllPendingFacebookOperations(): void {
  try {
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key?.startsWith(STORAGE_PREFIX)) window.sessionStorage.removeItem(key);
    }
    // ui-feedback-ignore: Session cleanup failure cannot authorize or change a server-side publication.
  } catch {
    return;
  }
}
