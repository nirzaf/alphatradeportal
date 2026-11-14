import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ allow: true, support: false, download: vi.fn() }));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({ state: "ready", principalKey: "staff", can: () => state.allow }),
  PermissionGate: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (state.support ? { support_session_id: "support" } : {}),
}));
vi.mock("@/api/catalog", () => ({ downloadCatalog: state.download }));
import CatalogSection from "@/components/dashboard/CatalogSection";

function renderCatalog() {
  const noop = () => {};
  return render(
    <LanguageProvider fixedLanguage="en">
      <MemoryRouter>
        <CatalogSection
          products={[]}
          categories={[]}
          loading={false}
          error=""
          notice=""
          page={1}
          totalCount={0}
          search=""
          category=""
          inStock={false}
          activity="active"
          onSearch={noop}
          onCategory={noop}
          onStock={noop}
          onActivity={noop}
          onClearFilters={noop}
          onPage={noop}
          onManageCategories={noop}
          onAddProduct={noop}
          onOpenProduct={noop}
          onEditProduct={noop}
          onStatus={noop}
        />
      </MemoryRouter>
    </LanguageProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  state.allow = true;
  state.support = false;
  state.download.mockReset();
});

it("downloads the complete catalog and releases its object URL", async () => {
  state.download.mockResolvedValue({ blob: new Blob(["sku,name\nA,Tea"]) });
  const create = vi.fn(() => "blob:catalog");
  const revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Download catalog (CSV)" }));
  await waitFor(() => expect(click).toHaveBeenCalledOnce());
  expect(state.download).toHaveBeenCalledOnce();
  await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:catalog"));
});

it("shows a retryable error when the download fails", async () => {
  state.download.mockRejectedValue(new Error("offline"));
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Download catalog (CSV)" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not retrieve the catalog",
  );
});

it("distinguishes a browser download-start failure after the catalog was retrieved", async () => {
  state.download.mockResolvedValue({ blob: new Blob(["sku,name\\nA,Tea"]) });
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:catalog"), revokeObjectURL: vi.fn() }),
  );
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {
    throw new Error("browser refused download");
  });
  renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Download catalog (CSV)" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "browser could not start the download",
  );
  expect(state.download).toHaveBeenCalledOnce();
});

it("hides the download without catalog access or in a support session", () => {
  state.allow = false;
  const view = renderCatalog();
  expect(screen.queryByRole("button", { name: "Download catalog (CSV)" })).toBeNull();
  view.unmount();
  state.allow = true;
  state.support = true;
  renderCatalog();
  expect(screen.queryByRole("button", { name: "Download catalog (CSV)" })).toBeNull();
});

it("aborts a pending download when the catalog view unmounts", async () => {
  let resolve!: (value: { blob: Blob }) => void;
  state.download.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const create = vi.fn(() => "blob:catalog");
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() }));
  const view = renderCatalog();
  fireEvent.click(screen.getByRole("button", { name: "Download catalog (CSV)" }));
  const signal = state.download.mock.calls[0][0] as AbortSignal;
  view.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => resolve({ blob: new Blob(["stale"]) }));
  expect(create).not.toHaveBeenCalled();
});
