import { RequestError } from "../src/api/client";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { PwaBoundary } from "../src/pwa/index";
import { en } from "../src/i18n/translations/en";
const state = vi.hoisted(() => ({
  user: null as { id: number } | null,
  refreshUser: vi.fn().mockResolvedValue(undefined),
  register: vi.fn(),
  reload: vi.fn(),
}));
vi.mock("../src/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: state.user,
    loading: false,
    refreshUser: state.refreshUser,
    authReadState: "ready",
  }),
}));
vi.mock("../src/i18n", () => ({ useLanguage: () => ({ t: (key: keyof typeof en) => en[key] }) }));
vi.mock("../src/pwa/registration", () => ({
  registerPortalWorker: state.register,
  reloadPortal: state.reload,
}));
function mount(enabled = true, draft = "preserved", publicOfflineContent?: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PwaBoundary enabled={enabled} publicOfflineContent={publicOfflineContent}>
        <input aria-label="Draft" defaultValue={draft} />
        <button>Submit order</button>
      </PwaBoundary>
    </QueryClientProvider>,
  );
  return client;
}
beforeEach(() => {
  state.user = null;
  state.register.mockReset();
  state.refreshUser.mockClear();
  state.reload.mockClear();
  Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(() => {
  cleanup();
  state.user = null;
  vi.unstubAllGlobals();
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
    expect(notice.className).toContain("top-[calc(");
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
  const worker = Object.assign(new EventTarget(), {
    state: "installed",
    postMessage: vi.fn(() => {
      worker.state = "activating";
      worker.dispatchEvent(new Event("statechange"));
      worker.state = "activated";
      worker.dispatchEvent(new Event("statechange"));
    }),
  });
  const request = vi.fn(
    (_name: string, options: { mode: string }, callback: (lock: object) => unknown) =>
      Promise.resolve(callback({ name: "test", mode: options.mode })),
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  state.user = { id: 1 };
  state.register.mockResolvedValue({
    waiting: worker,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  });
  mount(true, "");
  const search = document.createElement("input");
  search.type = "search";
  search.value = "tea";
  screen.getByRole("textbox", { name: "Draft" }).parentElement!.append(search);
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  expect(worker.postMessage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateNow }));
  await waitFor(() => expect(state.reload).toHaveBeenCalledTimes(1));
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "SKIP_WAITING" });
  expect(request.mock.calls.some((call) => call[1].mode === "exclusive")).toBe(true);
  expect(state.user).toEqual({ id: 1 });
  expect(state.refreshUser).not.toHaveBeenCalled();
});
it("discovers an installed update without activating it and hides installation after appinstalled", async () => {
  const installing = Object.assign(new EventTarget(), { state: "installing" });
  const reg = Object.assign(new EventTarget(), {
    installing,
    waiting: undefined,
    update: vi.fn().mockResolvedValue(undefined),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { controller: {} },
  });
  state.register.mockResolvedValue(reg);
  mount();
  await act(async () => {});
  act(() => {
    reg.dispatchEvent(new Event("updatefound"));
    installing.state = "installed";
    installing.dispatchEvent(new Event("statechange"));
  });
  await screen.findByRole("button", { name: en.pwaUpdateNow });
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

it("keeps a slow activation guarded and reloads only once if activation arrives later", async () => {
  const worker = Object.assign(new EventTarget(), { state: "installed", postMessage: vi.fn() });
  const request = vi.fn(
    (_name: string, options: { mode: string }, callback: (lock: object) => unknown) =>
      Promise.resolve(callback({ mode: options.mode })),
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  state.register.mockResolvedValue({
    waiting: worker,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  });
  mount(true, "");
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateNow }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15001);
    });
    expect(state.reload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: en.pwaUpdateNow }).hasAttribute("disabled")).toBe(
      true,
    );
    expect(document.querySelector("[inert]")).not.toBeNull();
    await act(async () => {
      worker.state = "activating";
      worker.dispatchEvent(new Event("statechange"));
      worker.state = "activated";
      worker.dispatchEvent(new Event("statechange"));
    });
    expect(state.reload).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("defers for prefilled signed-out forms even without a trusted input event", async () => {
  const postMessage = vi.fn();
  state.register.mockResolvedValue({
    waiting: { postMessage },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  });
  mount();
  await screen.findByRole("button", { name: en.pwaUpdateNow });
  fireEvent.click(screen.getByRole("button", { name: en.pwaUpdateNow }));
  expect(postMessage).not.toHaveBeenCalled();
  expect(screen.getByText(en.pwaUpdateDeferred)).toBeTruthy();
});

it("explains and disables activation during an in-flight mutation, then restores eligibility", async () => {
  const postMessage = vi.fn();
  state.register.mockResolvedValue({
    waiting: { postMessage },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
  });
  const client = mount(true, "");
  const update = await screen.findByRole("button", { name: en.pwaUpdateNow });
  let finish = () => {};
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const mutation = client.getMutationCache().build(client, { mutationFn: () => pending });
  let completed: Promise<void>;
  act(() => {
    completed = mutation.execute(undefined);
  });
  await waitFor(() => expect((update as HTMLButtonElement).disabled).toBe(true));
  expect(screen.getByText(en.pwaUpdateFinishWork)).toBeTruthy();
  expect(update.getAttribute("aria-describedby")).toBe("pwa-update-reason");
  fireEvent.click(update);
  expect(postMessage).not.toHaveBeenCalled();
  await act(async () => {
    finish();
    await completed;
  });
  await waitFor(() => expect((update as HTMLButtonElement).disabled).toBe(false));
});
