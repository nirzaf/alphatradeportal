import { MessageChannel } from "node:worker_threads";
import { RequestError } from "../src/api/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { PwaBoundary } from "../src/pwa/index";
import { beginUpdateWrite, releaseUpdateQuiescence } from "../src/pwa/update-registry";
import { en } from "../src/i18n/translations/en";
const state = vi.hoisted(() => ({
  user: null as { id: number; status: string } | null,
  loading: false,
  authReadState: "ready" as "ready" | "unavailable",
  refreshUser: vi.fn().mockResolvedValue(undefined),
  register: vi.fn(),
  readWorkerRelease: vi.fn(),
  requestAppUpdate: vi.fn(),
  getAppUpdateState: vi.fn(),
  reload: vi.fn(),
  workerIdentity: {
    portal: "buyer",
    buildId: "buyer:test-sha:test-generation",
    releaseSha: "test-sha",
    deploymentGeneration: "test-generation",
    protocolVersion: 1,
  },
  serviceWorker: null as EventTarget | null,
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: state.user,
    loading: state.loading,
    refreshUser: state.refreshUser,
    authReadState: state.authReadState,
  }),
}));
vi.mock("../src/i18n", () => ({ useLanguage: () => ({ t: (key: keyof typeof en) => en[key] }) }));
vi.mock("../src/pwa/registration", () => ({
  registerPortalWorker: state.register,
  readWorkerRelease: state.readWorkerRelease,
  reloadPortal: state.reload,
}));
vi.mock("../src/api/app-updates", () => ({
  getAppUpdateState: state.getAppUpdateState,
  requestAppUpdate: state.requestAppUpdate,
}));
function mount(
  enabled = true,
  draft = "preserved",
  publicOfflineContent?: React.ReactNode,
  releaseProps: Partial<React.ComponentProps<typeof PwaBoundary>> = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PwaBoundary {...releaseProps} enabled={enabled} publicOfflineContent={publicOfflineContent}>
        <input aria-label="Draft" defaultValue={draft} />
        <button>Submit order</button>
      </PwaBoundary>
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  state.user = null;
  state.loading = false;
  state.authReadState = "ready";
  state.register.mockReset();
  state.readWorkerRelease.mockImplementation(async () => state.workerIdentity);
  state.requestAppUpdate.mockReset().mockResolvedValue({ requestRecorded: true });
  state.getAppUpdateState.mockReset().mockResolvedValue({
    target: state.workerIdentity,
    request: null,
  });
  state.refreshUser.mockReset().mockResolvedValue(undefined);
  state.reload.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  state.serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: state.serviceWorker,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => state.workerIdentity }) as Response),
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("MessageChannel", MessageChannel);
});
function waitingWorker() {
  const worker = Object.assign(new EventTarget(), { state: "installed", postMessage: vi.fn() });
  state.register.mockResolvedValue({
    waiting: worker,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  });
  return worker;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}
async function sendWorkerMessage(data: unknown) {
  const channel = new MessageChannel();
  const response = new Promise<unknown>((resolve) => {
    channel.port1.onmessage = (event) => resolve(event.data);
  });
  await act(async () => {
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", { data, ports: [channel.port2] }),
    );
    await response;
  });
  channel.port1.close();
  channel.port2.close();
  return response;
}
afterEach(() => {
  cleanup();
  releaseUpdateQuiescence("accepted-operation");
  state.user = null;
  vi.unstubAllGlobals();
});

it("validates peer identity and reloads only after an accepted update activates", async () => {
  waitingWorker();
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateThisApp });

  await expect(sendWorkerMessage({ type: "CHECK_CLIENT_RELEASE" })).resolves.toMatchObject({
    identity: { portal: "buyer", protocolVersion: 1 },
  });
  await expect(
    sendWorkerMessage({
      type: "CHECK_UPDATE_READY",
      operationId: "old-target",
      target: { ...state.workerIdentity, releaseSha: "stale" },
    }),
  ).resolves.toMatchObject({ ready: false, blockers: ["release_mismatch"] });
  await expect(
    sendWorkerMessage({
      type: "CHECK_UPDATE_READY",
      operationId: "ready-check",
      target: state.workerIdentity,
    }),
  ).resolves.toMatchObject({ ready: true, blockers: [] });

  await expect(
    sendWorkerMessage({
      type: "PREPARE_UPDATE",
      operationId: "accepted-operation",
      target: state.workerIdentity,
    }),
  ).resolves.toMatchObject({ ready: true });
  expect(sessionStorage.getItem("atc:pwa:accepted-update:v1")).toContain("accepted-operation");
  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "UPDATE_ACTIVATING",
          operationId: "accepted-operation",
          target: state.workerIdentity,
        },
      }),
    ),
  );
  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "UPDATE_ACTIVATED",
          operationId: "accepted-operation",
          target: state.workerIdentity,
        },
      }),
    ),
  );
  await waitFor(() => expect(state.reload).toHaveBeenCalledOnce());
  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "RELEASE_UPDATE",
          operationId: "accepted-operation",
          target: state.workerIdentity,
        },
      }),
    ),
  );
});

it("sanitizes blocked-update messages and offers retry after a worker failure", async () => {
  const worker = waitingWorker();
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateThisApp });
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateThisApp }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledOnce());
  const operationId = worker.postMessage.mock.calls[0]?.[0].operationId as string;
  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "UPDATE_BLOCKED",
          operationId,
          target: state.workerIdentity,
          blockers: ["offline", "credential-secret", "release_mismatch"],
          readyCount: 1,
          clientCount: 2,
        },
      }),
    ),
  );
  const options = screen.getByRole("complementary", { name: en.pwaAppOptions });
  const details = options.querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateBlockOffline));

  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: {
          type: "UPDATE_FAILED",
          operationId,
          target: state.workerIdentity,
        },
      }),
    ),
  );
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateFailed));
  fireEvent.click(await screen.findByRole("button", { name: en.pwaUpdateRetry }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(2));
});

it("discards retiring workers and rejects invalid release manifests", async () => {
  const worker = waitingWorker();
  state.readWorkerRelease.mockResolvedValue({ ...state.workerIdentity, removing: true });
  mount();
  await waitFor(() =>
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ type: "PWA_REMOVE" }),
    ),
  );
  expect(screen.queryByRole("region", { name: en.pwaUpdateAvailable })).toBeNull();

  cleanup();
  state.register.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: false }) as Response),
  );
  mount();
  await act(async () => {});
  expect(screen.queryByRole("region", { name: en.pwaUpdateAvailable })).toBeNull();
  expect(screen.queryByRole("button", { name: en.pwaUpdateThisApp })).toBeNull();
  expect(screen.queryByRole("button", { name: en.pwaUpdateAvailable })).toBeNull();
});

it("automatically checks a stale offline hint and keeps the portal blocked on auth failure", async () => {
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  state.refreshUser.mockRejectedValue(new Error("offline"));
  mount();
  await waitFor(() => expect(state.refreshUser).toHaveBeenCalledOnce());
  expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Retry connection" }).hasAttribute("disabled")).toBe(
      false,
    ),
  );
});

it.each(["pending_approval", "suspended", "disabled", "rejected"])(
  "keeps updates local for a %s account without polling the active-user API",
  async (status) => {
    const worker = waitingWorker();
    state.user = { id: 9, status };
    mount();
    const local = await screen.findByRole("button", { name: en.pwaUpdateThisApp });
    act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
    expect(state.getAppUpdateState).not.toHaveBeenCalled();
    fireEvent.click(local);
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
    expect(state.requestAppUpdate).not.toHaveBeenCalled();
  },
);

it("marks a different server release target as a mismatch without requesting it", async () => {
  const worker = waitingWorker();
  state.user = { id: 9, status: "active" };
  state.getAppUpdateState.mockResolvedValue({
    target: { ...state.workerIdentity, deploymentGeneration: "different-generation" },
    request: null,
  });
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
  expect(screen.queryByRole("button", { name: en.pwaUpdateNow })).toBeNull();
  expect(worker.postMessage).not.toHaveBeenCalled();
  expect(state.requestAppUpdate).not.toHaveBeenCalled();
});

it("clears an API/manifest mismatch after a fresh exact identity match without reloading", async () => {
  waitingWorker();
  state.user = { id: 9, status: "active" };
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  state.getAppUpdateState.mockResolvedValueOnce({
    target: { ...state.workerIdentity, deploymentGeneration: "different-generation" },
    request: null,
  });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
  state.getAppUpdateState.mockResolvedValue({ target: state.workerIdentity, request: null });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  await waitFor(() => expect(details.textContent).not.toContain(en.pwaUpdateMismatch));
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.requestAppUpdate).not.toHaveBeenCalled();
});

it("clears a stale mismatch when the running bundle already matches the release manifest", async () => {
  waitingWorker();
  state.user = { id: 9, status: "active" };
  state.serviceWorker = Object.assign(new EventTarget(), {
    controller: { postMessage: vi.fn() },
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: state.serviceWorker,
  });
  const releaseProps = {
    portal: "buyer" as const,
    buildId: state.workerIdentity.buildId,
    release: state.workerIdentity.releaseSha,
    deploymentGeneration: state.workerIdentity.deploymentGeneration,
  };
  mount(true, "preserved", undefined, releaseProps);
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  state.getAppUpdateState.mockResolvedValueOnce({
    target: { ...state.workerIdentity, deploymentGeneration: "different-generation" },
    request: null,
  });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));

  state.getAppUpdateState.mockResolvedValue({ target: state.workerIdentity, request: null });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  await waitFor(() => expect(details.textContent).not.toContain(en.pwaUpdateMismatch));
  expect(state.reload).not.toHaveBeenCalled();
  expect(
    localStorage.getItem("atc:pwa:pending:buyer%3Abuyer%3Atest-sha%3Atest-generation"),
  ).toBeNull();
});

it("resumes a server-requested update after an API/manifest mismatch converges", async () => {
  const worker = waitingWorker();
  state.user = { id: 9, status: "active" };
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  state.getAppUpdateState.mockResolvedValueOnce({
    target: { ...state.workerIdentity, deploymentGeneration: "different-generation" },
    request: null,
  });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));

  state.getAppUpdateState.mockResolvedValue({
    target: state.workerIdentity,
    request: { deploymentGeneration: state.workerIdentity.deploymentGeneration },
  });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  expect(details.textContent).not.toContain(en.pwaUpdateMismatch);
});

it("does not clear a worker mismatch when API and manifest identities agree", async () => {
  const worker = waitingWorker();
  state.user = { id: 9, status: "active" };
  state.getAppUpdateState.mockResolvedValue({ target: state.workerIdentity, request: null });
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateNow }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalled());
  act(() =>
    state.serviceWorker?.dispatchEvent(
      new MessageEvent("message", {
        data: { type: "UPDATE_RELEASE_MISMATCH" },
      }),
    ),
  );
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it("ignores an older API identity response that arrives after a newer matching response", async () => {
  waitingWorker();
  state.user = { id: 9, status: "active" };
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  type ApiState = {
    target: {
      portal: string;
      buildId: string;
      releaseSha: string;
      deploymentGeneration: string;
      protocolVersion: number;
    };
    request: null;
  };
  const stale = deferred<ApiState>();
  const fresh = deferred<ApiState>();
  state.getAppUpdateState
    .mockImplementationOnce(() => stale.promise)
    .mockImplementationOnce(() => fresh.promise);
  act(() => {
    window.dispatchEvent(new Event("atc:app-update-state-check"));
    window.dispatchEvent(new Event("atc:app-update-state-check"));
  });
  await act(async () => fresh.resolve({ target: state.workerIdentity, request: null }));
  await act(async () =>
    stale.resolve({
      target: { ...state.workerIdentity, deploymentGeneration: "stale-generation" },
      request: null,
    }),
  );
  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  expect(details.textContent).not.toContain(en.pwaUpdateMismatch);
});

it("does not roll the release target back when an older manifest fetch completes last", async () => {
  const olderManifest = deferred<Response>();
  const newerManifest = deferred<Response>();
  const newerTarget = { ...state.workerIdentity, deploymentGeneration: "new-generation" };
  const fetchManifest = vi
    .fn()
    .mockImplementationOnce(() => olderManifest.promise)
    .mockImplementationOnce(() => newerManifest.promise)
    .mockImplementation(async () => ({ ok: true, json: async () => newerTarget }) as Response);
  vi.stubGlobal("fetch", fetchManifest);
  state.user = { id: 9, status: "active" };
  waitingWorker();
  mount();
  await waitFor(() => expect(fetchManifest).toHaveBeenCalledTimes(1));
  act(() => window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(fetchManifest.mock.calls.length).toBeGreaterThanOrEqual(2));

  await act(async () =>
    newerManifest.resolve({ ok: true, json: async () => newerTarget } as Response),
  );
  await act(async () =>
    olderManifest.resolve({ ok: true, json: async () => state.workerIdentity } as Response),
  );
  state.getAppUpdateState.mockResolvedValue({ target: state.workerIdentity, request: null });
  act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));

  const details = screen
    .getByRole("complementary", { name: en.pwaAppOptions })
    .querySelector("details")!;
  fireEvent.click(details.querySelector("summary")!);
  await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
  expect(state.requestAppUpdate).not.toHaveBeenCalled();
});

describe("PWA safety boundary", () => {
  it("keeps the ordinary site usable when registration is unsupported or rejected", async () => {
    state.register.mockReturnValue(Promise.reject(new Error("blocked")));
    mount();
    expect(screen.getByRole("button", { name: "Submit order" })).toBeTruthy();
    await act(async () => {});
  });
  it("does not register in development", () => {
    mount(false);
    expect(state.register).not.toHaveBeenCalled();
  });
  it("hides business actions offline, preserves drafts, and requires server revalidation after reconnect", async () => {
    mount();
    act(() => window.dispatchEvent(new Event("offline")));
    expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Connection required" })).toBeTruthy();
    act(() => window.dispatchEvent(new Event("online")));
    expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit order" })).toBeTruthy());
    expect(state.refreshUser).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("textbox", { name: "Draft" }) as HTMLInputElement).value).toBe(
      "preserved",
    );
  });
  it("renders optional public content separately while keeping business controls blocked", async () => {
    mount(true, "preserved", <button>Read public guide</button>);
    expect(screen.queryByRole("button", { name: "Read public guide" })).toBeNull();
    act(() => window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("button", { name: "Read public guide" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
    act(() => window.dispatchEvent(new Event("online")));
    expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit order" })).toBeTruthy());
    expect(state.refreshUser).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Read public guide" })).toBeNull();
  });
  it("shows a compact update notice that can be closed without reloading", async () => {
    const postMessage = vi.fn();
    state.register.mockResolvedValue({
      waiting: { postMessage },
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      update: vi.fn().mockResolvedValue(undefined),
    });
    mount(true, "");
    const notice = await screen.findByRole("region", { name: en.pwaUpdateAvailable });
    expect(notice.className).toContain("right-[max(");
    expect(notice.className).toContain("top-[calc(env(safe-area-inset-top,0px)+4.75rem)]");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(postMessage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: en.pwaLater }));
    expect(screen.queryByRole("region", { name: en.pwaUpdateAvailable })).toBeNull();
    expect(screen.getByRole("button", { name: "Submit order" })).toBeTruthy();
    expect(state.reload).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("complementary", { name: en.pwaAppOptions }).querySelector("summary")!,
    );
    fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateAvailable }));
    expect(screen.getByRole("region", { name: en.pwaUpdateAvailable })).toBeTruthy();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("hides the dismissed update control while update activation is disabled", async () => {
    waitingWorker();
    state.user = { id: 9, status: "active" };
    mount();
    await screen.findByRole("button", { name: en.pwaUpdateNow });
    fireEvent.click(screen.getByRole("button", { name: en.pwaLater }));

    const details = screen
      .getByRole("complementary", { name: en.pwaAppOptions })
      .querySelector("details")!;
    fireEvent.click(details.querySelector("summary")!);
    expect(screen.getByRole("button", { name: en.pwaUpdateAvailable })).toBeTruthy();

    state.getAppUpdateState.mockResolvedValue({
      target: { ...state.workerIdentity, deploymentGeneration: "different-generation" },
      request: null,
    });
    act(() => window.dispatchEvent(new Event("atc:app-update-state-check")));
    await waitFor(() => expect(details.textContent).toContain(en.pwaUpdateMismatch));
    expect(screen.queryByRole("button", { name: en.pwaUpdateAvailable })).toBeNull();
    expect(screen.queryByRole("button", { name: en.pwaUpdateNow })).toBeNull();
  });

  it("prompts installation only from a user click and never declares success", async () => {
    mount();
    const prompt = vi.fn().mockResolvedValue(undefined);
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: "dismissed" }) });
    act(() => window.dispatchEvent(event));
    expect(prompt).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(en.pwaAppOptions));
    fireEvent.click(screen.getByRole("button", { name: "Install app" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Install app" })).toBeNull();
  });
});

it("lets a signed-in user refresh once an exclusive safe-window grant is available", async () => {
  const worker = waitingWorker();
  state.user = { id: 1, status: "active" };
  mount(true, "");
  const search = document.createElement("input");
  search.type = "search";
  search.value = "tea";
  screen.getByRole("textbox", { name: "Draft" }).parentElement!.append(search);
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  expect(worker.postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateNow }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
  expect(worker.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "PREPARE_UPDATE",
      target: state.workerIdentity,
    }),
  );
  expect(state.requestAppUpdate).toHaveBeenCalledWith("test-generation", expect.any(AbortSignal));
  expect(state.reload).not.toHaveBeenCalled();
  expect(state.user).toEqual({ id: 1, status: "active" });
  expect(state.refreshUser).not.toHaveBeenCalled();
});
it("continues a safe local update when cross-session notification fails", async () => {
  const worker = waitingWorker();
  state.user = { id: 2, status: "active" };
  state.requestAppUpdate.mockRejectedValue(new Error("request unavailable"));
  mount(true, "");
  fireEvent.click(await screen.findByRole("button", { name: en.pwaUpdateNow }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getByRole("region", { name: en.pwaUpdateAvailable }).textContent).toContain(
      en.pwaUpdateRemoteFailed,
    ),
  );
});
it("does not treat a populated input or absent Web Locks as an update blocker", async () => {
  const worker = waitingWorker();
  mount(true, "prefilled value");
  await screen.findByRole("button", { name: en.pwaUpdateThisApp });
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateThisApp }));
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
  expect(worker.postMessage.mock.calls[0]?.[0]).toMatchObject({ type: "PREPARE_UPDATE" });
});
it("retains a registered draft blocker and starts the requested update when cleared", async () => {
  const worker = waitingWorker();
  const { registerUpdateBlocker } = await import("../src/pwa/update-registry");
  const release = registerUpdateBlocker({ kind: "dirty_form", owner: "test editor" });
  try {
    mount(true, "draft");
    const update = await screen.findByRole("button", { name: en.pwaUpdateThisApp });
    fireEvent.click(update);
    await screen.findByText(en.pwaUpdateBlockDirty);
    expect(worker.postMessage).not.toHaveBeenCalled();
    expect((screen.getByRole("textbox", { name: "Draft" }) as HTMLInputElement).value).toBe(
      "draft",
    );
    act(() => release());
    await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
  } finally {
    release();
  }
});
it("discovers an installed update without activating it and hides installation after appinstalled", async () => {
  const installing = Object.assign(new EventTarget(), { state: "installing" });
  const reg = Object.assign(new EventTarget(), {
    installing,
    waiting: undefined as ServiceWorker | undefined,
    update: vi.fn().mockResolvedValue(undefined),
  });
  state.register.mockResolvedValue(reg);
  mount();
  await act(async () => {});
  act(() => {
    reg.dispatchEvent(new Event("updatefound"));
    installing.state = "installed";
    reg.waiting = waitingWorker();
    installing.dispatchEvent(new Event("statechange"));
  });
  await screen.findByRole("button", { name: en.pwaUpdateThisApp });
  expect(state.reload).not.toHaveBeenCalled();
  act(() => window.dispatchEvent(new Event("appinstalled")));
  expect(screen.queryByRole("button", { name: "Install app" })).toBeNull();
});

it("keeps business actions hidden when session retry succeeds but an active data read still fails", async () => {
  const client = mount();
  const observer = new QueryObserver(client, {
    queryKey: ["current-price"],
    queryFn: () => Promise.reject(new RequestError("Network unavailable")),
    retry: false,
  });
  let stop: () => void = () => {};
  await act(async () => {
    stop = observer.subscribe(() => {});
  });
  await screen.findByRole("heading", { name: "Connection required" });
  fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
  await waitFor(() => expect(state.refreshUser).toHaveBeenCalledTimes(1));
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Retry connection" }).hasAttribute("disabled")).toBe(
      false,
    ),
  );
  expect(screen.queryByRole("button", { name: "Submit order" })).toBeNull();
  stop();
});

it("explains and disables activation during an in-flight mutation, then restores eligibility", async () => {
  const worker = waitingWorker();
  const write = await beginUpdateWrite("POST", "/orders", "in-flight-update-test");
  mount(true, "");
  const update = await screen.findByRole("button", { name: en.pwaUpdateThisApp });
  fireEvent.click(update);
  await waitFor(() => expect(screen.getByText(en.pwaUpdateBlockWrite)).toBeTruthy());
  await waitFor(() => expect(worker.postMessage).not.toHaveBeenCalled());
  act(() => write.complete());
  await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
});
