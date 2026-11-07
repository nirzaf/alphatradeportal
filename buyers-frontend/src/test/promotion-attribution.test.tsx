import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, type User } from "@alphatrade/shared";
import { initializeSupportSession } from "@alphatrade/shared/auth";
import {
  captureInitialPromotionFragment,
  capturePromotionFragment,
  clearPromotionAttempt,
  clearPromotionAttempts,
  getPromotionAttempt,
  getPendingPromotion,
  setPendingPromotion,
} from "@/analytics/promotionLink";
import { usePromotionAttribution } from "@/analytics/usePromotionAttribution";
import PromotionFragmentSync from "@/analytics/PromotionFragmentSync";
import PromotionConsentControl from "@/components/common/PromotionConsentControl";
import ProfileSetupScreen from "@/components/auth/ProfileSetupScreen";
import PublicLandingPage from "@/components/landing/PublicLandingPage";
import { BrowserRouter, MemoryRouter, useLocation, useNavigate } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  claims: { sub: "buyer-1", session_id: "session-1" },
  getConsent: vi.fn(),
  prepareConsent: vi.fn(),
  setConsent: vi.fn(),
  prepareObservation: vi.fn(),
  observe: vi.fn(),
  deleteObservation: vi.fn(),
  createProfile: vi.fn(),
  refreshUser: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared/auth")>()),
  getAccessTokenClaims: () => mocks.claims,
  useAuth: () => ({ refreshUser: mocks.refreshUser }),
}));
vi.mock("@/api/promotionAttribution", async (original) => ({
  ...(await original<typeof import("@/api/promotionAttribution")>()),
  getPromotionConsent: mocks.getConsent,
  preparePromotionConsent: mocks.prepareConsent,
  setPromotionConsent: mocks.setConsent,
  preparePromotionObservation: mocks.prepareObservation,
  recordPromotionObservation: mocks.observe,
  deletePromotionObservation: mocks.deleteObservation,
}));
vi.mock("@alphatrade/shared/api", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared/api")>()),
  createOnboardingProfile: mocks.createProfile,
}));

const revision = "12345678-1234-4234-8234-123456789abc";
const epoch = "22345678-1234-4234-8234-123456789abc";
const newerEpoch = "32345678-1234-4234-8234-123456789abc";
const observationId = "42345678-1234-4234-8234-123456789abc";
const recoveryKey = "atc:buyer:promotion-observation-recovery:v1";
const noConsent = {
  consented: false,
  consent_epoch: null,
  withdrawal_version: null,
  state_proof: "no-consent-proof",
  state_proof_expires_in: 900,
};
const existingConsent = {
  consented: true,
  consent_epoch: epoch,
  withdrawal_version: null,
  state_proof: "consented-proof",
  state_proof_expires_in: 900,
};
const withdrawnConsent = {
  consented: false,
  consent_epoch: null,
  withdrawal_version: epoch,
  state_proof: "withdrawn-proof",
  state_proof_expires_in: 900,
};
type ConsentResponse = {
  consented: boolean;
  consent_epoch: string | null;
  withdrawal_version: string | null;
};

// Models the server's state comparison and subject-serialized grant/withdrawal.
function installConsentFenceModel() {
  let state: ConsentResponse = { consented: false, consent_epoch: null, withdrawal_version: null };
  let sequence = 0;
  let holdDisable = false;
  const intents = new Map<string, { enabled: boolean; snapshot: ConsentResponse }>();
  let grant!: {
    token: string;
    resolve: (value: ConsentResponse) => void;
    reject: (error: unknown) => void;
  };
  let disable!: {
    token: string;
    resolve: (value: ConsentResponse) => void;
    reject: (error: unknown) => void;
  };
  const matches = (left: ConsentResponse, right: ConsentResponse) =>
    left.consented === right.consented &&
    left.consent_epoch === right.consent_epoch &&
    left.withdrawal_version === right.withdrawal_version;
  const commit = (token: string) => {
    const intent = intents.get(token)!;
    if (!matches(state, intent.snapshot)) throw { status: 409 };
    state = intent.enabled
      ? { consented: true, consent_epoch: epoch, withdrawal_version: state.withdrawal_version }
      : { consented: false, consent_epoch: null, withdrawal_version: newerEpoch };
    return { ...state };
  };
  const settle = (operation: typeof grant) => {
    try {
      operation.resolve(commit(operation.token));
    } catch (error) {
      operation.reject(error);
    }
  };
  mocks.getConsent.mockImplementation(async () => ({
    ...state,
    state_proof: "current-proof",
    state_proof_expires_in: 900,
  }));
  mocks.prepareConsent.mockImplementation(async (enabled: boolean, snapshot: ConsentResponse) => {
    if (!matches(state, snapshot)) throw { status: 409 };
    const token = `intent-${++sequence}`;
    intents.set(token, { enabled, snapshot: { ...snapshot } });
    return { intent_token: token, expires_in: 900 };
  });
  mocks.setConsent.mockImplementation((enabled: boolean, token: string) => {
    if (enabled || holdDisable) {
      holdDisable = false;
      return new Promise<ConsentResponse>((resolve, reject) => {
        if (enabled) grant = { token, resolve, reject };
        else disable = { token, resolve, reject };
      });
    }
    return Promise.resolve().then(() => commit(token));
  });
  return {
    state: () => state,
    holdNextDisable: () => {
      holdDisable = true;
    },
    finishGrant: () => settle(grant),
    finishDisable: () => settle(disable),
  };
}
const buyer = {
  id: 4,
  role: "buyer",
  status: "active",
  phone: "+94771234567",
  name: "Buyer One",
  contact_name: "Buyer One",
  business_name: "Shop",
  phone_verified: true,
  email_verified: false,
  email: null,
  language_preference: "en",
} as User;

function encounter(id = revision) {
  window.history.replaceState(
    { usr: { source: "route" }, key: "route", idx: 0 },
    "",
    `/?product=42#promotion=${id}`,
  );
  captureInitialPromotionFragment();
}

function Harness({ user, profile = false }: { user: User | null; profile?: boolean }) {
  return (
    <BrowserRouter>
      <PromotionFragmentSync />
      <HarnessContent user={user} profile={profile} />
    </BrowserRouter>
  );
}

function HarnessContent({ user, profile }: { user: User | null; profile: boolean }) {
  const attribution = usePromotionAttribution(user);
  const navigate = useNavigate();
  return (
    <LanguageProvider>
      <button type="button" onClick={() => navigate(`/?product=42#promotion=${newerEpoch}`)}>
        Open another synthetic promotion
      </button>
      {user &&
        (profile ? (
          <ProfileSetupScreen
            onSwitchToSignIn={vi.fn()}
            promotionAttribution={attribution}
            promotionUser={user}
          />
        ) : (
          <PromotionConsentControl attribution={attribution} user={user} />
        ))}
    </LanguageProvider>
  );
}

function fillProfile() {
  fireEvent.change(document.querySelector("input[name='business-name']")!, {
    target: { value: "Royal Trade" },
  });
  fireEvent.change(document.querySelector("input[name='contact-name']")!, {
    target: { value: "Buyer One" },
  });
  fireEvent.change(document.querySelector("select[name='province']")!, {
    target: { value: "Western" },
  });
  fireEvent.change(document.querySelector("select[name='district']")!, {
    target: { value: "Colombo" },
  });
  fireEvent.change(document.querySelector("select[name='city']")!, { target: { value: "Fort" } });
}

async function checkPromotionConsent() {
  const checkbox = screen.getByRole("checkbox") as HTMLInputElement;
  await waitFor(() => expect(checkbox.disabled).toBe(false));
  fireEvent.click(checkbox);
}

async function clickEnabledRetry() {
  const button = screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

async function clickEnabledWithdrawAndContinue() {
  const button = screen.getByRole("button", {
    name: /Withdraw consent and continue/,
  }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

function RouteProbe() {
  const location = useLocation();
  return <div data-testid="route">{location.pathname + location.search}</div>;
}

function PromotionRouteProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  const attribution = usePromotionAttribution(buyer);
  return (
    <LanguageProvider>
      <output data-testid="promotion-route">
        {JSON.stringify({
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
          state: location.state,
        })}
      </output>
      <button
        type="button"
        onClick={() =>
          navigate(
            {
              pathname: location.pathname,
              search: location.search,
              hash: `#tab=new&promotion=${newerEpoch}&keep=a%2Bb`,
            },
            { state: { source: "in-app" } },
          )
        }
      >
        Open routed promotion
      </button>
      <button
        type="button"
        onClick={() =>
          navigate({
            pathname: location.pathname,
            search: location.search,
            hash: "#tab=invalid&promotion=invalid",
          })
        }
      >
        Open invalid promotion
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        Back
      </button>
      <button type="button" onClick={() => navigate(1)}>
        Forward
      </button>
      <PromotionConsentControl attribution={attribution} user={buyer} />
    </LanguageProvider>
  );
}

function storageContents(storage: Storage) {
  return Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index);
    return key ? [key, storage.getItem(key)] : null;
  });
}

function simulateReload(view: ReturnType<typeof render>) {
  view.unmount();
  clearPromotionAttempts();
  setPendingPromotion(null);
  captureInitialPromotionFragment();
}

function resetPromotionAttempts() {
  for (const identity of [
    JSON.stringify(["buyer-1", "session-1"]),
    JSON.stringify(["buyer-2", "session-2"]),
  ]) {
    const attempt = getPromotionAttempt(identity)?.attempt;
    if (attempt) clearPromotionAttempt(attempt);
  }
}

let serverConsent: ConsentResponse;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  setPendingPromotion(null);
  resetPromotionAttempts();
  mocks.claims = { sub: "buyer-1", session_id: "session-1" };
  serverConsent = noConsent;
  mocks.getConsent.mockImplementation(async () => serverConsent);
  mocks.prepareConsent.mockResolvedValue({ intent_token: "consent-token", expires_in: 900 });
  mocks.prepareObservation.mockResolvedValue({
    observation_id: observationId,
    intent_token: "observation-token",
    expires_in: 900,
  });
  mocks.setConsent.mockImplementation(async (value: boolean) => {
    serverConsent = value ? existingConsent : withdrawnConsent;
    const { consented, consent_epoch, withdrawal_version } = serverConsent;
    return { consented, consent_epoch, withdrawal_version };
  });
  mocks.observe.mockResolvedValue({ accepted: true });
  mocks.deleteObservation.mockResolvedValue(undefined);
  mocks.createProfile.mockResolvedValue(undefined);
  mocks.refreshUser.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setPendingPromotion(null);
  resetPromotionAttempts();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("promotion attribution privacy", () => {
  it("consumes an initial fragment through the router without resetting its encounter", async () => {
    let elapsed = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    const initialLength = window.history.length;
    window.history.replaceState(
      { usr: { source: "deep-link" }, key: "deep-link", idx: 0 },
      "",
      `/?product=42&keep=1#tab=old%20view&promotion=${revision}&flag=a%2Bb`,
    );
    captureInitialPromotionFragment();
    const original = getPendingPromotion();
    expect(original?.encounteredMonotonic).toBe(1_000);
    elapsed = 8_000;
    render(
      <StrictMode>
        <BrowserRouter>
          <PromotionFragmentSync />
          <PromotionRouteProbe />
        </BrowserRouter>
      </StrictMode>,
    );
    await waitFor(() => expect(window.location.hash).toBe("#tab=old%20view&flag=a%2Bb"));
    expect(getPendingPromotion()).toBe(original);
    expect(window.location.search).toBe("?product=42&keep=1");
    expect(window.history.state.usr).toEqual({ source: "deep-link" });
    expect(window.history.length).toBe(initialLength);
    expect(JSON.parse(screen.getByTestId("promotion-route").textContent!)).toMatchObject({
      hash: "#tab=old%20view&flag=a%2Bb",
      state: { source: "deep-link" },
    });
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("captures router links and preserves back/forward entries without reusing a checked choice", async () => {
    window.history.replaceState(
      { usr: { source: "deep-link" }, key: "deep-link", idx: 0 },
      "",
      `/?product=42&keep=1#tab=old&promotion=${revision}&flag=a%2Bb`,
    );
    captureInitialPromotionFragment();
    render(
      <BrowserRouter>
        <PromotionFragmentSync />
        <PromotionRouteProbe />
      </BrowserRouter>,
    );
    await waitFor(() => expect(window.location.hash).toBe("#tab=old&flag=a%2Bb"));
    await checkPromotionConsent();
    const length = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Open routed promotion" }));
    await waitFor(() => expect(getPendingPromotion()?.revisionId).toBe(newerEpoch));
    await waitFor(() => expect(window.location.hash).toBe("#tab=new&keep=a%2Bb"));
    expect(window.location.search).toBe("?product=42&keep=1");
    expect(window.history.state.usr).toEqual({ source: "in-app" });
    expect(window.history.length).toBe(length + 1);
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    const captured = getPendingPromotion();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(window.location.hash).toBe("#tab=old&flag=a%2Bb"));
    expect(window.location.search).toBe("?product=42&keep=1");
    fireEvent.click(screen.getByRole("button", { name: "Forward" }));
    await waitFor(() => expect(window.location.hash).toBe("#tab=new&keep=a%2Bb"));
    expect(getPendingPromotion()).toBe(captured);
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("preserves the fail-closed support marker and other fields after support bootstrap", async () => {
    window.history.replaceState(
      null,
      "",
      `/?keep=1#promotion=${revision}&support=synthetic-code&tab=a%2Bb`,
    );
    captureInitialPromotionFragment();
    expect(getPendingPromotion()).toBeNull();
    window.history.replaceState(null, "", "/?keep=1#support=unavailable");
    render(
      <BrowserRouter>
        <PromotionFragmentSync />
      </BrowserRouter>,
    );
    await waitFor(() => expect(window.location.hash).toBe("#support=unavailable&tab=a%2Bb"));
    expect(window.location.search).toBe("?keep=1");
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("clears a checked choice when an invalid routed link replaces it", async () => {
    encounter();
    render(
      <BrowserRouter>
        <PromotionFragmentSync />
        <PromotionRouteProbe />
      </BrowserRouter>,
    );
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Open invalid promotion" }));
    await waitFor(() => expect(window.location.hash).toBe("#tab=invalid"));
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open routed promotion" }));
    await waitFor(() => expect(getPendingPromotion()?.revisionId).toBe(newerEpoch));
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("keeps an anonymous link in memory when navigating from landing to registration", () => {
    encounter();
    render(
      <LanguageProvider>
        <MemoryRouter initialEntries={["/?product=42"]}>
          <PublicLandingPage />
          <RouteProbe />
        </MemoryRouter>
      </LanguageProvider>,
    );
    fireEvent.click(screen.getAllByRole("link", { name: "Create buyer account" })[0]);
    expect(screen.getByTestId("route").textContent).toBe("/?product=42&auth=register");
    expect(getPendingPromotion()?.revisionId).toBe(revision);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("removes the fragment, retains it only in memory across anonymous login, and requires confirmation", async () => {
    encounter();
    expect(window.location.hash).toContain(revision);
    expect(JSON.stringify(storageContents(localStorage))).not.toContain(revision);
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain(revision);
    const view = render(<Harness user={null} />);
    await waitFor(() => expect(window.location.href).not.toContain(revision));
    expect(window.location.search).toBe("?product=42");
    expect(window.history.state.usr).toEqual({ source: "route" });
    expect(mocks.getConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    view.rerender(<Harness user={buyer} />);
    const checkbox = screen.getByRole("checkbox", {
      name: /I agree to link this promotion/i,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Confirm link" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/Buyer account: \+94771234567/)).toBeTruthy();
    await waitFor(() => expect(checkbox.disabled).toBe(false));
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.setConsent).toHaveBeenCalledWith(true, "consent-token");
    expect(mocks.prepareConsent).toHaveBeenCalledWith(true, noConsent);
    expect(mocks.prepareObservation).toHaveBeenCalledWith(revision, expect.any(Number), epoch);
    expect(mocks.observe).toHaveBeenCalledWith(
      revision,
      observationId,
      expect.any(Number),
      epoch,
      "observation-token",
    );
    expect(mocks.setConsent.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.observe.mock.invocationCallOrder[0],
    );
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  });

  it("dismisses without sending consent or observation", async () => {
    encounter();
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    expect(getPendingPromotion()).toBeNull();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("expires an unconfirmed in-memory link after 30 days", () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    encounter();
    clock.mockReturnValue(now + 30 * 24 * 60 * 60 * 1000);
    render(<Harness user={buyer} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(getPendingPromotion()).toBeNull();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    clock.mockRestore();
  });

  it("sends elapsed age from the original encounter after consent, including time spent confirming", async () => {
    let elapsed = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    const wall = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    elapsed = 29 * 24 * 60 * 60 * 1000 + 123;
    let finishConsent!: (value: ConsentResponse) => void;
    mocks.setConsent.mockReturnValue(
      new Promise((resolve) => {
        finishConsent = resolve;
      }),
    );
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    expect(mocks.observe).not.toHaveBeenCalled();
    elapsed += 2_000;
    wall.mockReturnValue(1_000_000 - 10_000);
    await act(async () => finishConsent(existingConsent));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.observe.mock.calls[0][2]).toBe(elapsed);
  });

  it("does not send consent or observation when the link expires after it is displayed", async () => {
    let elapsed = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    encounter();
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    elapsed = 30 * 24 * 60 * 60 * 1000;
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("uses wall time when the monotonic clock pauses during sleep", async () => {
    vi.spyOn(performance, "now").mockReturnValue(100);
    const wall = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    wall.mockReturnValue(1_000_000 + 27_500);
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.observe.mock.calls[0][2]).toBe(27_500);
  });

  it.each([
    [9_000, 0],
    [10_123.9, 123],
  ])("sends a nonnegative integer age after clock changes", async (current, expected) => {
    let elapsed = 10_000;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    const wall = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    wall.mockReturnValue(900_000);
    elapsed = current;
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.observe.mock.calls[0][2]).toBe(expected);
  });

  it("does not post when the link expires while consent is being confirmed", async () => {
    let elapsed = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    encounter();
    mocks.getConsent.mockResolvedValueOnce(noConsent).mockResolvedValue(existingConsent);
    let finishConsent!: (value: ConsentResponse) => void;
    mocks.setConsent.mockReturnValue(
      new Promise((resolve) => {
        finishConsent = resolve;
      }),
    );
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledOnce());
    elapsed = 30 * 24 * 60 * 60 * 1000;
    await act(async () => finishConsent(existingConsent));
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Withdraw consent and continue/ })).toBeTruthy();
  });

  it("requires a fresh link confirmation even when the buyer already consented", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={buyer} />);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledOnce());
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
  });

  it("clears the link on account or session change and never attaches it to the new identity", async () => {
    encounter();
    const view = render(<Harness user={buyer} />);
    expect(screen.getByRole("checkbox")).toBeTruthy();
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5, phone: "+94772222222" }} />);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(getPendingPromotion()).toBeNull();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("does not send the observation if the session changes while consent is in flight", async () => {
    encounter();
    let finishConsent!: (value: ConsentResponse) => void;
    mocks.setConsent.mockReturnValue(
      new Promise((resolve) => {
        finishConsent = resolve;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    expect(getPendingPromotion()?.observationId).toBeUndefined();
    expect(mocks.observe).not.toHaveBeenCalled();
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5 }} />);
    await act(async () => finishConsent(existingConsent));
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(getPendingPromotion()).toBeNull();
  });

  it("leaves support fragments for their handler and disables all attribution in support", async () => {
    window.history.replaceState(
      null,
      "",
      `/?product=42#promotion=${revision}&support=synthetic-code&other=hello%20world`,
    );
    captureInitialPromotionFragment();
    expect(window.location.hash).toBe(
      `#promotion=${revision}&support=synthetic-code&other=hello%20world`,
    );
    expect(getPendingPromotion()).toBeNull();
    const supportToken = `header.${btoa(
      JSON.stringify({
        support_session_id: "synthetic-support",
        support_role: "buyer",
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    )}.signature`;
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ token: supportToken }), { status: 200 }),
    );
    await initializeSupportSession("buyer");
    expect(window.location.hash).toBe("");
    render(<Harness user={buyer} />);
    await waitFor(() => expect(window.location.hash).toBe("#other=hello%20world"));
    expect(window.location.search).toBe("?product=42");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(mocks.getConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("retries an unaccepted observation with the same id and allows withdrawal", async () => {
    encounter();
    mocks.observe
      .mockResolvedValueOnce({ accepted: false })
      .mockResolvedValueOnce({ accepted: true });
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    await clickEnabledRetry();
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledTimes(2));
    expect(mocks.observe.mock.calls[0].slice(0, 2)).toEqual(
      mocks.observe.mock.calls[1].slice(0, 2),
    );
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Withdraw promotion consent/ })).toBeTruthy(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Withdraw promotion consent/ }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
  });

  it("reuses the original observation ID, token, revision and prepared age on retry", async () => {
    let elapsed = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    elapsed += 10_000;
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    elapsed += 20_000;
    await clickEnabledRetry();
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledTimes(2));
    expect(mocks.observe.mock.calls[0][1]).toBe(mocks.observe.mock.calls[1][1]);
    expect(mocks.prepareObservation).toHaveBeenCalledOnce();
    expect(mocks.observe.mock.calls.map((call) => call[4])).toEqual([
      "observation-token",
      "observation-token",
    ]);
    expect(mocks.prepareObservation).toHaveBeenCalledWith(revision, 10_000, epoch);
    expect(mocks.observe.mock.calls.map((call) => call[2])).toEqual([10_000, 10_000]);
    expect(mocks.observe.mock.calls.map((call) => call[0])).toEqual([revision, revision]);
    expect(mocks.observe.mock.calls.map((call) => call[3])).toEqual([epoch, epoch]);
  });

  it("keeps a lost observation in memory only and loses its retry on reload", async () => {
    sessionStorage.setItem("unrelated-session", "keep");
    localStorage.setItem("unrelated-local", "keep");
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    expect(
      screen.getByText(/Reloading loses the ability to retry or remove only this link/),
    ).toBeTruthy();
    expect(getPendingPromotion()?.attempt?.intentToken).toBe("observation-token");
    expect(storageContents(sessionStorage)).toEqual([["unrelated-session", "keep"]]);
    expect(storageContents(localStorage)).toEqual([["unrelated-local", "keep"]]);

    simulateReload(view);
    render(<Harness user={buyer} />);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(mocks.observe).toHaveBeenCalledOnce();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
  });

  it("clears only the legacy recovery key at startup even when consent is offline", async () => {
    sessionStorage.setItem(
      recoveryKey,
      JSON.stringify({ revision, observationId, token: "old-token" }),
    );
    sessionStorage.setItem("unrelated-session", "keep");
    localStorage.setItem("unrelated-local", "keep");
    mocks.getConsent.mockRejectedValue(new Error("offline"));
    capturePromotionFragment();
    render(<Harness user={buyer} />);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledOnce());
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
    expect(sessionStorage.getItem("unrelated-session")).toBe("keep");
    expect(localStorage.getItem("unrelated-local")).toBe("keep");
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it("continues in memory if legacy storage cleanup is blocked", async () => {
    const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledWith(observationId, epoch));
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
    remove.mockRestore();
  });

  it("has no promotion data for an auxiliary window to copy", async () => {
    sessionStorage.setItem("unrelated-session", "keep");
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const auxiliaryStorageCopy = storageContents(sessionStorage).map(
      (entry) => entry && [...entry],
    );
    expect(auxiliaryStorageCopy).toEqual([["unrelated-session", "keep"]]);
    expect(JSON.stringify(auxiliaryStorageCopy)).not.toMatch(/observation-token|123456789abc/);
  });

  it.each(["account", "session"])(
    "does not carry an uncertain observation across a %s change and offline reload",
    async (boundary) => {
      encounter();
      mocks.getConsent.mockResolvedValue(existingConsent);
      mocks.observe.mockRejectedValueOnce(new Error("response lost"));
      const view = render(<Harness user={buyer} />);
      await checkPromotionConsent();
      fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
      await screen.findByRole("alert");
      const attempt = getPendingPromotion()!.attempt!;
      simulateReload(view);
      mocks.claims =
        boundary === "account"
          ? { sub: "buyer-2", session_id: "session-1" }
          : { sub: "buyer-1", session_id: "session-2" };
      mocks.getConsent.mockRejectedValue(new Error("offline"));
      render(<Harness user={boundary === "account" ? { ...buyer, id: 5 } : buyer} />);
      await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(2));
      expect(attempt.intentToken).toBeUndefined();
      expect(getPendingPromotion()).toBeNull();
      expect(sessionStorage.getItem(recoveryKey)).toBeNull();
      expect(mocks.observe).toHaveBeenCalledOnce();
      expect(mocks.deleteObservation).not.toHaveBeenCalled();
    },
  );

  it("stops retrying an expired observation but retains its ID for cleanup", async () => {
    let elapsed = 0;
    vi.spyOn(performance, "now").mockImplementation(() => elapsed);
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const id = mocks.observe.mock.calls[0][1];
    elapsed = 30 * 24 * 60 * 60 * 1000;
    await clickEnabledRetry();
    expect(mocks.observe).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledWith(id, epoch));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
  });

  it("provides withdrawal while a buyer is awaiting approval", async () => {
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={{ ...buyer, status: "pending_approval" }} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(await screen.findByRole("button", { name: /Withdraw promotion consent/ }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("waits for the consent read before allowing confirmation", async () => {
    encounter();
    let finishRead!: (value: ConsentResponse) => void;
    mocks.getConsent.mockReturnValue(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    render(<Harness user={buyer} />);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    await act(async () => finishRead(existingConsent));
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    expect(screen.getByRole("button", { name: /Withdraw promotion consent/ })).toBeTruthy();
  });

  it("requires a successful consent read after a read failure", async () => {
    encounter();
    mocks.getConsent
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(existingConsent);
    render(<Harness user={buyer} />);
    await screen.findByText(/Unable to load promotion consent/);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    await clickEnabledRetry();
    await waitFor(() =>
      expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(false),
    );
  });

  it("fails closed when the consent response is malformed", async () => {
    encounter();
    mocks.getConsent.mockResolvedValueOnce({ consented: "invalid" });
    render(<Harness user={buyer} />);
    await screen.findByText(/Unable to load promotion consent/);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it.each([
    { consented: true },
    { consented: true, consent_epoch: null },
    { consented: true, consent_epoch: "invalid" },
    { consented: false },
    { consented: false, consent_epoch: epoch },
    { consented: false, consent_epoch: null, withdrawal_version: null },
    { ...noConsent, state_proof: "" },
    { ...noConsent, state_proof_expires_in: 0 },
  ])("rejects consent reads without a consistent epoch", async (response) => {
    encounter();
    mocks.getConsent.mockResolvedValueOnce(response);
    render(<Harness user={buyer} />);
    await screen.findByText(/Unable to load promotion consent/);
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it.each([
    { consented: true },
    { consented: true, consent_epoch: null },
    { consented: true, consent_epoch: "invalid" },
  ])(
    "does not post or automatically withdraw when a grant has no usable epoch",
    async (response) => {
      encounter();
      mocks.setConsent.mockResolvedValueOnce(response);
      render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
      fillProfile();
      await checkPromotionConsent();
      fireEvent.submit(document.querySelector("form")!);
      await screen.findByRole("alert");
      expect(mocks.observe).not.toHaveBeenCalled();
      expect(mocks.deleteObservation).not.toHaveBeenCalled();
      expect(screen.getByText(/earlier consent request may still be processing/i)).toBeTruthy();
      expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
    },
  );

  it("requires successful selective cleanup after a lost response and preserves existing consent", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    mocks.deleteObservation.mockRejectedValueOnce(new Error("cleanup response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    expect(screen.getByText(/this link may already have been recorded/i)).toBeTruthy();
    expect(
      screen.getByText(/Reloading loses the ability to retry or remove only this link/i),
    ).toBeTruthy();
    expect(getPendingPromotion()?.attempt?.intentToken).toBe("observation-token");
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain("observation-token");
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain(revision);
    expect(JSON.stringify(storageContents(localStorage))).not.toContain(revision);
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledTimes(1));
    await screen.findByRole("alert");
    expect(getPendingPromotion()).not.toBeNull();
    expect(mocks.deleteObservation).toHaveBeenCalledWith(mocks.observe.mock.calls[0][1], epoch);
    expect(mocks.observe.mock.calls[0][3]).toBe(epoch);
    expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledTimes(2));
    expect(mocks.deleteObservation.mock.calls[0]).toEqual(mocks.deleteObservation.mock.calls[1]);
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain("observation-token");
    expect(mocks.setConsent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    expect(screen.getByRole("button", { name: /Withdraw promotion consent/ })).toBeTruthy();
  });

  it("clears the old attempt when a newer consent epoch is observed", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    view.unmount();
    mocks.getConsent.mockResolvedValue({ ...existingConsent, consent_epoch: newerEpoch });
    render(<Harness user={buyer} />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(mocks.observe).toHaveBeenCalledOnce();
    expect(getPendingPromotion()).toBeNull();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
  });

  it("does not delete an uncertain observation if its original epoch is unavailable", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const attempt = getPendingPromotion()?.attempt;
    expect(attempt).toBeTruthy();
    attempt!.consentEpoch = null;
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(getPendingPromotion()).not.toBeNull();
  });

  it("requires accepted consent and observation before profile submission, with retry", async () => {
    encounter();
    mocks.observe
      .mockResolvedValueOnce({ accepted: false })
      .mockResolvedValueOnce({ accepted: true });
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    expect(mocks.createProfile).not.toHaveBeenCalled();
    await clickEnabledRetry();
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.observe.mock.calls[0].slice(0, 2)).toEqual(
      mocks.observe.mock.calls[1].slice(0, 2),
    );
    expect(mocks.observe.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.createProfile.mock.invocationCallOrder[0],
    );
  });

  it("waits for a new displayed proof after granting before allowing a profile retry", async () => {
    encounter();
    let finishRead!: (value: typeof existingConsent) => void;
    mocks.getConsent.mockResolvedValueOnce(noConsent).mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(2));
    expect((screen.getByRole("button", { name: "Retry" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole("button", { name: "Submit for approval" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(mocks.createProfile).not.toHaveBeenCalled();
    await act(async () => finishRead(existingConsent));
    await clickEnabledRetry();
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.observe).toHaveBeenCalledTimes(2);
  });

  it("does not submit a profile while selective cleanup is unresolved", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    mocks.deleteObservation.mockRejectedValueOnce(new Error("cleanup failed"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledOnce());
    fireEvent.submit(document.querySelector("form")!);
    expect(mocks.createProfile).not.toHaveBeenCalled();
    expect(mocks.observe).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
  });

  it("does not treat an empty observation response as acceptance", async () => {
    encounter();
    mocks.observe.mockResolvedValue(undefined);
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    expect(mocks.createProfile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Withdraw consent and continue/ })).toBeTruthy();
  });

  it("submits ordinary registration without consent or observation when unchecked", async () => {
    encounter();
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(getPendingPromotion()).toBeNull();
  });

  it("does not block unchecked registration when the consent read fails", async () => {
    encounter();
    mocks.getConsent.mockRejectedValueOnce(new Error("offline"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await screen.findByText(/Unable to load promotion consent/);
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("withdraws an uncertain attempt before continuing without attribution", async () => {
    encounter();
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    expect(mocks.observe.mock.calls[0][3]).toBe(epoch);
    await clickEnabledWithdrawAndContinue();
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(mocks.prepareConsent).toHaveBeenLastCalledWith(false, existingConsent);
    expect(mocks.getConsent.mock.calls.length).toBeGreaterThanOrEqual(2);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
    expect(mocks.setConsent.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.createProfile.mock.invocationCallOrder[0],
    );
  });

  it.each([{ consented: false }, { consented: false, consent_epoch: epoch }, undefined])(
    "does not confirm withdrawal without a valid null epoch",
    async (response) => {
      encounter();
      mocks.observe.mockRejectedValueOnce(new Error("response lost"));
      render(<Harness user={buyer} />);
      await checkPromotionConsent();
      fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
      await screen.findByRole("alert");
      mocks.setConsent.mockResolvedValueOnce(response);
      await clickEnabledWithdrawAndContinue();
      await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
      expect(getPendingPromotion()).not.toBeNull();
      expect(await screen.findByRole("alert")).toBeTruthy();
    },
  );

  it("requires an explicit fenced withdrawal after an ambiguous grant", async () => {
    encounter();
    mocks.setConsent.mockRejectedValueOnce(new Error("grant response lost"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    expect(screen.getByText(/earlier consent request may still be processing/i)).toBeTruthy();
    expect(screen.getByText(/Reloading loses this pending request/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(mocks.setConsent).toHaveBeenCalledTimes(1);
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(mocks.createProfile).not.toHaveBeenCalled();
    const withdraw = screen.getByRole("button", {
      name: /Withdraw consent and continue/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(withdraw.disabled).toBe(false));
    fireEvent.click(withdraw);
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    expect(mocks.prepareConsent).toHaveBeenLastCalledWith(false, noConsent);
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    expect(mocks.setConsent.mock.calls.filter((call) => call[0] === true)).toHaveLength(1);
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
  });

  it("fences an earlier delayed grant when the buyer explicitly ensures disabled after reload", async () => {
    const server = installConsentFenceModel();
    encounter();
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(true, "intent-1"));
    simulateReload(view);

    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Ensure promotion consent is disabled" }),
    );
    await screen.findByText("Your request to disable promotion attribution was confirmed.");
    expect(mocks.prepareConsent.mock.calls.filter((call) => call[0] === false)).toHaveLength(1);
    expect(server.state()).toMatchObject({ consented: false, withdrawal_version: newerEpoch });
    await act(async () => server.finishGrant());
    expect(server.state().consented).toBe(false);
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
  });

  it("requires another explicit withdrawal if the earlier grant wins the ordering race", async () => {
    const server = installConsentFenceModel();
    encounter();
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(true, "intent-1"));
    simulateReload(view);

    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    const ensureDisabled = await screen.findByRole("button", {
      name: "Ensure promotion consent is disabled",
    });
    server.holdNextDisable();
    fireEvent.click(ensureDisabled);
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "intent-2"));
    await act(async () => server.finishGrant());
    expect(server.state().consented).toBe(true);
    await act(async () => server.finishDisable());
    await screen.findByText(/Review your choice and select the action again/);
    expect(
      screen.queryByText("Your request to disable promotion attribution was confirmed."),
    ).toBeNull();
    expect(mocks.prepareConsent.mock.calls.filter((call) => call[0] === false)).toHaveLength(1);
    const withdraw = await screen.findByRole("button", { name: /Withdraw promotion consent/ });
    fireEvent.click(withdraw);
    await screen.findByText("Your request to disable promotion attribution was confirmed.");
    expect(server.state().consented).toBe(false);
    expect(mocks.prepareConsent.mock.calls.filter((call) => call[0] === false)).toHaveLength(2);
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("does not report a successful disable after a lost withdrawal response", async () => {
    mocks.getConsent.mockResolvedValue(noConsent);
    mocks.setConsent.mockRejectedValueOnce(new Error("withdrawal response lost"));
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Ensure promotion consent is disabled" }),
    );
    await screen.findByText("The promotion action could not be confirmed. Please retry.");
    expect(
      screen.queryByText("Your request to disable promotion attribution was confirmed."),
    ).toBeNull();
    expect(mocks.setConsent).toHaveBeenCalledTimes(1);
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("does not report a successful disable without a withdrawal fence", async () => {
    mocks.getConsent.mockResolvedValue(noConsent);
    mocks.setConsent.mockResolvedValueOnce({
      consented: false,
      consent_epoch: null,
      withdrawal_version: null,
    });
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(
      await screen.findByRole("button", { name: "Ensure promotion consent is disabled" }),
    );
    await screen.findByText("The promotion action could not be confirmed. Please retry.");
    expect(
      screen.queryByText("Your request to disable promotion attribution was confirmed."),
    ).toBeNull();
    expect(mocks.setConsent).toHaveBeenCalledTimes(1);
  });

  it("does not carry an ensure-disabled click across a batched focus refresh", async () => {
    mocks.getConsent.mockResolvedValue(noConsent);
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    const button = await screen.findByRole("button", {
      name: "Ensure promotion consent is disabled",
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      fireEvent.click(button);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(await screen.findByText(/Review your choice and select the action again/)).toBeTruthy();
    expect(
      screen.queryByText("Your request to disable promotion attribution was confirmed."),
    ).toBeNull();
  });

  it("requires a live consent read before ensuring a disabled state", async () => {
    mocks.getConsent.mockRejectedValue(new Error("offline"));
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    await screen.findByRole("button", { name: "Retry" });
    expect(
      screen.queryByRole("button", { name: "Ensure promotion consent is disabled" }),
    ).toBeNull();
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
  });

  it("keeps a failed withdrawal retryable after a confirmed grant", async () => {
    encounter();
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    mocks.getConsent.mockResolvedValueOnce(noConsent).mockResolvedValue(existingConsent);
    mocks.setConsent
      .mockResolvedValueOnce(existingConsent)
      .mockRejectedValueOnce(new Error("withdrawal response lost"))
      .mockResolvedValueOnce(withdrawnConsent);
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    await clickEnabledWithdrawAndContinue();
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledTimes(2));
    expect(getPendingPromotion()).not.toBeNull();
    expect(mocks.createProfile).not.toHaveBeenCalled();
    await clickEnabledWithdrawAndContinue();
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(mocks.setConsent).toHaveBeenNthCalledWith(2, false, "consent-token");
    expect(mocks.setConsent).toHaveBeenNthCalledWith(3, false, "consent-token");
  });

  it("does not withdraw a newer grant when dismissing an earlier new-consent attempt", async () => {
    encounter();
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    mocks.getConsent.mockResolvedValue({ ...existingConsent, consent_epoch: newerEpoch });
    await waitFor(() => {
      const withdraw = screen.queryByRole("button", {
        name: /Withdraw consent and continue/,
      }) as HTMLButtonElement | null;
      expect(getPendingPromotion() === null || Boolean(withdraw && !withdraw.disabled)).toBe(true);
    });
    if (getPendingPromotion()) {
      fireEvent.click(screen.getByRole("button", { name: /Withdraw consent and continue/ }));
    }
    await waitFor(() => expect(mocks.getConsent.mock.calls.length).toBeGreaterThanOrEqual(2));
    expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
  });

  it("does not withdraw if the session switches while checking the grant epoch", async () => {
    encounter();
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const withdraw = screen.getByRole("button", {
      name: /Withdraw consent and continue/,
    }) as HTMLButtonElement;
    await waitFor(() => expect(withdraw.disabled).toBe(false));
    const readCount = mocks.getConsent.mock.calls.length;
    let finishRead!: (value: ConsentResponse) => void;
    mocks.getConsent.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    fireEvent.click(withdraw);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(readCount + 1));
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5 }} />);
    await act(async () => finishRead(existingConsent));
    expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
  });

  it("still requires resolution if a different link arrives after an uncertain attempt", async () => {
    encounter();
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={{ ...buyer, id: 0, status: "profile_required" }} profile />);
    fillProfile();
    await checkPromotionConsent();
    fireEvent.submit(document.querySelector("form")!);
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Open another synthetic promotion" }));
    expect(getPendingPromotion()?.revisionId).toBe(revision);
    expect(mocks.createProfile).not.toHaveBeenCalled();
    expect(mocks.setConsent).toHaveBeenCalledTimes(1);
    await clickEnabledWithdrawAndContinue();
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(mocks.createProfile).toHaveBeenCalledOnce());
  });

  it("does not start an observation after unmount during consent", async () => {
    encounter();
    let finishConsent!: (value: ConsentResponse) => void;
    mocks.setConsent.mockReturnValue(
      new Promise((resolve) => {
        finishConsent = resolve;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finishConsent(existingConsent));
    expect(mocks.observe).not.toHaveBeenCalled();
    render(<Harness user={buyer} />);
    expect(
      await screen.findByRole("button", { name: /Withdraw consent and continue/ }),
    ).toBeTruthy();
  });

  it("retains the granted epoch when a consent response arrives after unmount", async () => {
    encounter();
    let finishConsent!: (value: ConsentResponse) => void;
    mocks.setConsent.mockReturnValueOnce(
      new Promise((resolve) => {
        finishConsent = resolve;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finishConsent(existingConsent));
    expect(mocks.observe).not.toHaveBeenCalled();
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={buyer} />);
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    await clickEnabledRetry();
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.observe.mock.calls[0][3]).toBe(epoch);
    expect(mocks.setConsent).toHaveBeenCalledTimes(1);
  });

  it("keeps an in-flight observation recoverable across unmount and does not delete before it settles", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    let failObservation!: (reason: Error) => void;
    mocks.observe.mockReturnValue(
      new Promise((_resolve, reject) => {
        failObservation = reject;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    const id = mocks.observe.mock.calls[0][1];
    view.unmount();
    render(<Harness user={buyer} />);
    expect(
      (screen.getByRole("button", { name: "Continue without this link" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    await act(async () => failObservation(new Error("response lost")));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Continue without this link" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledWith(id, epoch));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
  });

  it("clears recovery on account or session change without cleaning under another identity", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    expect(getPendingPromotion()?.observationId).toBe(observationId);
    const attempt = getPendingPromotion()!.attempt!;
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5 }} />);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(attempt.intentToken).toBeUndefined();
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain(observationId);
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    mocks.claims = { sub: "buyer-1", session_id: "session-1" };
    view.rerender(<Harness user={buyer} />);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(mocks.setConsent.mock.calls.some((call) => call[0] === false)).toBe(false);
  });

  it("clears uncertain observation recovery when entering support", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    expect(getPendingPromotion()?.observationId).toBe(observationId);
    const attempt = getPendingPromotion()!.attempt!;
    act(() => {
      sessionStorage.setItem(
        "atc.support-session.v1",
        JSON.stringify({ portal: "buyer", token: "fixture", ended: false }),
      );
      window.dispatchEvent(new Event("atc:support-session-changed"));
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(attempt.intentToken).toBeUndefined();
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain(observationId);
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    act(() => {
      sessionStorage.removeItem("atc.support-session.v1");
      window.dispatchEvent(new Event("atc:support-session-changed"));
      view.rerender(<Harness user={buyer} />);
    });
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it("clears post-consent recovery on logout", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const attempt = getPendingPromotion()!.attempt!;
    view.rerender(<Harness user={null} />);
    await waitFor(() => expect(attempt.intentToken).toBeUndefined());
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it("requires a new explicit choice after an observation intent conflict", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce({ status: 409 });
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByText(/This request expired or promotion settings changed/);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(mocks.prepareObservation).toHaveBeenCalledOnce();
    expect(mocks.observe).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledWith(observationId, epoch));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    expect(mocks.setConsent).not.toHaveBeenCalled();
  });

  it("does not replay a consent choice after a preparation conflict", async () => {
    encounter();
    mocks.prepareConsent.mockRejectedValueOnce({ status: 409 });
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByText(/This request expired or promotion settings changed/);
    await waitFor(() => expect(mocks.getConsent.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.prepareConsent).toHaveBeenCalledOnce();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
  });

  it("refreshes after a consent PUT conflict without replaying the grant", async () => {
    encounter();
    mocks.setConsent.mockRejectedValueOnce({ status: 409 });
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByText(/This request expired or promotion settings changed/);
    await waitFor(() => expect(mocks.getConsent.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.prepareConsent).toHaveBeenCalledOnce();
    expect(mocks.setConsent).toHaveBeenCalledOnce();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("does not send a grant if a consent refresh interrupts intent preparation", async () => {
    encounter();
    let finishIntent!: (value: { intent_token: string; expires_in: number }) => void;
    mocks.prepareConsent.mockReturnValueOnce(
      new Promise((resolve) => {
        finishIntent = resolve;
      }),
    );
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.prepareConsent).toHaveBeenCalledOnce());
    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () => finishIntent({ intent_token: "consent-token", expires_in: 900 }));
    await screen.findByText(/This request expired or promotion settings changed/);
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it.each(["focus", "broadcast"])(
    "does not carry a checked grant choice across a batched %s refresh and click",
    async (source) => {
      let notify: (() => void) | null = null;
      if (source === "broadcast") {
        vi.stubGlobal(
          "BroadcastChannel",
          class {
            onmessage: (() => void) | null = null;
            postMessage = vi.fn();
            close = vi.fn();
            constructor() {
              notify = () => this.onmessage?.();
            }
          },
        );
      }
      encounter();
      render(<Harness user={buyer} />);
      await checkPromotionConsent();
      const confirm = screen.getByRole("button", { name: "Confirm link" });
      await act(async () => {
        if (source === "focus") window.dispatchEvent(new Event("focus"));
        else notify?.();
        fireEvent.click(confirm);
        expect(mocks.getConsent).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
      });
      expect(mocks.prepareConsent).not.toHaveBeenCalled();
      expect(mocks.setConsent).not.toHaveBeenCalled();
      expect(mocks.prepareObservation).not.toHaveBeenCalled();
      expect(mocks.observe).not.toHaveBeenCalled();
      expect(
        await screen.findByText(/This request expired or promotion settings changed/),
      ).toBeTruthy();
    },
  );

  it("does not carry a withdrawal choice across a batched focus refresh and click", async () => {
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    const withdraw = await screen.findByRole("button", { name: /Withdraw promotion consent/ });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      fireEvent.click(withdraw);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(await screen.findByText(/Review your choice and select the action again/)).toBeTruthy();
  });

  it("does not prepare an existing-consent observation after a batched focus refresh and click", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    const confirm = screen.getByRole("button", { name: "Confirm link" });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      fireEvent.click(confirm);
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.prepareObservation).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/This request expired or promotion settings changed/),
    ).toBeTruthy();
  });

  it("does not prepare withdrawal if consent refreshes during its fresh proof read", async () => {
    mocks.getConsent.mockResolvedValue(existingConsent);
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    const withdraw = await screen.findByRole("button", { name: /Withdraw promotion consent/ });
    let finishRead!: (value: typeof existingConsent) => void;
    mocks.getConsent.mockReturnValueOnce(
      new Promise((resolve) => {
        finishRead = resolve;
      }),
    );
    fireEvent.click(withdraw);
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(2));
    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () => finishRead(existingConsent));
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(await screen.findByText(/Review your choice and select the action again/)).toBeTruthy();
  });

  it("refreshes an expired state proof without reusing the previous confirmation", async () => {
    const wall = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    mocks.getConsent.mockResolvedValue({ ...noConsent, state_proof_expires_in: 2 });
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    wall.mockReturnValue(1_002_001);
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByText(/This request expired or promotion settings changed/);
    await waitFor(() => expect(mocks.getConsent.mock.calls.length).toBeGreaterThan(1));
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("does not apply a withdrawal click to a newer consent state", async () => {
    mocks.getConsent.mockResolvedValueOnce(existingConsent).mockResolvedValue({
      ...existingConsent,
      consent_epoch: newerEpoch,
    });
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(await screen.findByRole("button", { name: /Withdraw promotion consent/ }));
    await screen.findByText(/Review your choice and select the action again/);
    expect(mocks.prepareConsent).not.toHaveBeenCalled();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    await waitFor(() => expect(mocks.getConsent.mock.calls.length).toBeGreaterThan(2));
  });

  it("drops an uncertain observation after observing withdrawal on focus", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const attempt = getPendingPromotion()!.attempt!;
    expect(attempt.intentToken).toBe("observation-token");
    expect(getPendingPromotion()?.observationId).toBe(observationId);
    mocks.getConsent.mockResolvedValue(withdrawnConsent);
    act(() => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    expect(attempt.intentToken).toBeUndefined();
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain(observationId);
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
    expect(mocks.observe).toHaveBeenCalledOnce();
  });

  it("refreshes consent on a cross-tab notification without sharing link data", async () => {
    const channels: Array<{
      onmessage: (() => void) | null;
      postMessage: ReturnType<typeof vi.fn>;
      close: ReturnType<typeof vi.fn>;
    }> = [];
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: (() => void) | null = null;
        postMessage = vi.fn();
        close = vi.fn();
        constructor() {
          channels.push(this);
        }
      },
    );
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    const attempt = getPendingPromotion()!.attempt!;
    mocks.getConsent.mockResolvedValue(withdrawnConsent);
    act(() => channels[0]!.onmessage?.());
    await waitFor(() => expect(getPendingPromotion()).toBeNull());
    expect(attempt.intentToken).toBeUndefined();
    expect(channels[0]!.postMessage).not.toHaveBeenCalled();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it("announces a consent change without broadcasting a promotion or token", async () => {
    const messages = vi.fn();
    vi.stubGlobal(
      "BroadcastChannel",
      class {
        onmessage: (() => void) | null = null;
        postMessage = messages;
        close = vi.fn();
      },
    );
    encounter();
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(messages).toHaveBeenCalledOnce();
    expect(messages).toHaveBeenCalledWith("changed");
  });

  it("does not post a prepared observation after a consent refresh interrupts confirmation", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    let finishIntent!: (value: {
      observation_id: string;
      intent_token: string;
      expires_in: number;
    }) => void;
    mocks.prepareObservation.mockReturnValueOnce(
      new Promise((resolve) => {
        finishIntent = resolve;
      }),
    );
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.prepareObservation).toHaveBeenCalledOnce());
    act(() => window.dispatchEvent(new Event("focus")));
    await act(async () =>
      finishIntent({
        observation_id: observationId,
        intent_token: "observation-token",
        expires_in: 900,
      }),
    );
    await screen.findByText(/This request expired or promotion settings changed/);
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("requires another withdrawal click after a conflict", async () => {
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.prepareConsent.mockRejectedValueOnce({ status: 409 });
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    const withdraw = await screen.findByRole("button", { name: /Withdraw promotion consent/ });
    fireEvent.click(withdraw);
    await screen.findByText(/Review your choice and select the action again/);
    expect(mocks.prepareConsent).toHaveBeenCalledOnce();
    expect(mocks.setConsent).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button", { name: /Withdraw promotion consent/ }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    expect(mocks.prepareConsent).toHaveBeenCalledTimes(2);
  });

  it("reads a new proof before a later consent choice after withdrawal", async () => {
    mocks.getConsent
      .mockResolvedValueOnce(existingConsent)
      .mockResolvedValueOnce(existingConsent)
      .mockResolvedValue(withdrawnConsent);
    render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(await screen.findByRole("button", { name: /Withdraw promotion consent/ }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    await screen.findByText("Promotion attribution consent currently appears off.");
    fireEvent.click(screen.getByRole("button", { name: "Open another synthetic promotion" }));
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    expect(mocks.getConsent.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(mocks.prepareConsent).toHaveBeenLastCalledWith(true, withdrawnConsent);
  });

  it("does not retain a post-withdrawal proof when the session changes during its read", async () => {
    let finishRead!: (value: typeof withdrawnConsent) => void;
    mocks.getConsent
      .mockResolvedValueOnce(existingConsent)
      .mockResolvedValueOnce(existingConsent)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRead = resolve;
        }),
      );
    const view = render(<Harness user={buyer} />);
    fireEvent.click(screen.getByText("Promotion attribution privacy"));
    fireEvent.click(await screen.findByRole("button", { name: /Withdraw promotion consent/ }));
    await waitFor(() => expect(mocks.setConsent).toHaveBeenCalledWith(false, "consent-token"));
    await waitFor(() => expect(mocks.getConsent).toHaveBeenCalledTimes(3));
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5 }} />);
    await act(async () => finishRead(withdrawnConsent));
    expect(mocks.prepareConsent.mock.calls.filter((call) => call[0] === true)).toHaveLength(0);
    expect(mocks.observe).not.toHaveBeenCalled();
  });

  it("expires an intent without reposting and retains the ID in memory for cleanup", async () => {
    const wall = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    mocks.observe.mockRejectedValueOnce(new Error("response lost"));
    render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await screen.findByRole("alert");
    expect(getPendingPromotion()?.attempt?.intentToken).toBe("observation-token");
    wall.mockReturnValue(1_900_001);
    await clickEnabledRetry();
    await screen.findByText(/This request expired or promotion settings changed/);
    expect(mocks.observe).toHaveBeenCalledOnce();
    expect(mocks.prepareObservation).toHaveBeenCalledOnce();
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain("observation-token");
    fireEvent.click(screen.getByRole("button", { name: "Continue without this link" }));
    await waitFor(() => expect(mocks.deleteObservation).toHaveBeenCalledWith(observationId, epoch));
  });

  it("does not post when the observation intent resolves after a session switch", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    let finishIntent!: (value: {
      observation_id: string;
      intent_token: string;
      expires_in: number;
    }) => void;
    mocks.prepareObservation.mockReturnValueOnce(
      new Promise((resolve) => {
        finishIntent = resolve;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.prepareObservation).toHaveBeenCalledOnce());
    mocks.claims = { sub: "buyer-2", session_id: "session-2" };
    view.rerender(<Harness user={{ ...buyer, id: 5 }} />);
    await act(async () =>
      finishIntent({
        observation_id: observationId,
        intent_token: "observation-token",
        expires_in: 900,
      }),
    );
    expect(mocks.observe).not.toHaveBeenCalled();
    expect(JSON.stringify(storageContents(sessionStorage))).not.toContain("observation-token");
  });

  it("does not restore an attempt after its lost response arrives under another session", async () => {
    encounter();
    mocks.getConsent.mockResolvedValue(existingConsent);
    let failObservation!: (error: Error) => void;
    mocks.observe.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failObservation = reject;
      }),
    );
    const view = render(<Harness user={buyer} />);
    await checkPromotionConsent();
    fireEvent.click(screen.getByRole("button", { name: "Confirm link" }));
    await waitFor(() => expect(mocks.observe).toHaveBeenCalledOnce());
    const attempt = getPendingPromotion()!.attempt!;
    mocks.claims = { sub: "buyer-1", session_id: "session-2" };
    view.rerender(<Harness user={buyer} />);
    await act(async () => failObservation(new Error("response lost")));
    expect(attempt.intentToken).toBeUndefined();
    expect(getPendingPromotion()).toBeNull();
    expect(sessionStorage.getItem(recoveryKey)).toBeNull();
    expect(mocks.deleteObservation).not.toHaveBeenCalled();
  });

  it("discards the link when the buyer logs out", async () => {
    encounter();
    const view = render(<Harness user={buyer} />);
    await act(async () => view.rerender(<Harness user={null} />));
    expect(getPendingPromotion()).toBeNull();
  });
});
