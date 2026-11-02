import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PromotionOutcomesPanel from "@/components/dashboard/PromotionOutcomesPanel";

const mocks = vi.hoisted(() => ({
  allowed: true,
  principal: "admin-1",
  getAggregate: vi.fn(),
}));

vi.mock("@alphatrade/shared", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    principalKey: mocks.principal,
    state: "ready",
    data: { access_version: 1, effective_permissions: mocks.allowed ? ["reports.read"] : [] },
    can: (permission: string) => mocks.allowed && permission === "reports.read",
    canAll: (...permissions: string[]) =>
      mocks.allowed && permissions.every((permission) => permission === "reports.read"),
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({ getAccessTokenClaims: () => ({}) }));
vi.mock("@/api/promotions", () => ({ getPromotionAggregate: mocks.getAggregate }));

function renderPanel(revisionId = "revision-1") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = (id: string) => (
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <PromotionOutcomesPanel revisionId={id} />
      </LanguageProvider>
    </QueryClientProvider>
  );
  return { ...render(view(revisionId)), client, view };
}

beforeEach(() => {
  mocks.allowed = true;
  mocks.principal = "admin-1";
  mocks.getAggregate.mockResolvedValue({
    revision_id: "revision-1",
    observations: 3,
    registrations: 2,
    orders: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("promotion outcomes", () => {
  it("shows scoped aggregate counts and removes them when reporting access is lost", async () => {
    const { rerender, view } = renderPanel();
    expect(await screen.findByText("Buyers with confirmed link")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText(/Counts can decrease after withdrawal or expiry/)).toBeTruthy();
    mocks.allowed = false;
    rerender(view("revision-1"));
    expect(screen.queryByText("Buyers with confirmed link")).toBeNull();
    expect(mocks.getAggregate).toHaveBeenCalledTimes(1);
  });

  it("does not show a previous revision's results while the selected revision loads", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.getAggregate.mockImplementation((revision: string) =>
      revision === "revision-1"
        ? Promise.resolve({ revision_id: revision, observations: 3, registrations: 2, orders: 1 })
        : new Promise((resolve) => {
            finish = resolve;
          }),
    );
    const { rerender, view } = renderPanel();
    await screen.findByText("3");
    rerender(view("revision-2"));
    expect(screen.queryByText("3")).toBeNull();
    await waitFor(() => expect(mocks.getAggregate).toHaveBeenCalledTimes(2));
    finish({ revision_id: "revision-2", observations: 8, registrations: 4, orders: 2 });
    expect(await screen.findByText("8")).toBeTruthy();
  });

  it("offers retry after an ordinary error and hides data after access denial", async () => {
    mocks.getAggregate
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        revision_id: "revision-1",
        observations: 3,
        registrations: 2,
        orders: 1,
      })
      .mockRejectedValueOnce(new RequestError("denied", 403, "FORBIDDEN"));
    const { client } = renderPanel();
    expect(await screen.findByRole("alert")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await screen.findByText("3");
    // A denied background request must not leave the previously authorized totals visible.
    await act(async () => {
      await client.refetchQueries({ queryKey: ["admin", "sales"] });
    });
    expect(mocks.getAggregate).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(screen.queryByText("3")).toBeNull());
  });
});
