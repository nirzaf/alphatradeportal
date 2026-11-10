import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider, type Language, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { translate } from "@alphatrade/shared/i18n";
import { clearAccessToken, setAccessToken } from "../../../packages/shared/src/auth/token-manager";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ChangePlan, CommitReceipt } from "@/api/catalogImports";

const mocks = vi.hoisted(() => ({
  principal: "staff-A",
  version: 1,
  support: false,
  permissions: ["catalog.read", "catalog.write", "catalog.prices.write", "inventory.adjust"],
  preview: vi.fn(),
  read: vi.fn(),
  commit: vi.fn(),
}));
vi.mock("@alphatrade/shared", async (original) => ({
  ...(await original<typeof import("@alphatrade/shared")>()),
  useEffectiveAccess: () => ({
    state: "ready",
    principalKey: mocks.principal,
    data: { access_version: mocks.version, effective_permissions: mocks.permissions },
    can: (key: string) => mocks.permissions.includes(key),
  }),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => (mocks.support ? { support_session_id: "support" } : {}),
}));
vi.mock("@/api/catalogImports", () => ({
  previewCatalogImport: mocks.preview,
  getCatalogChangePlan: mocks.read,
  commitCatalogChangePlan: mocks.commit,
}));
import CatalogImportDialog from "@/components/dashboard/catalog/CatalogImportDialog";

const plan: ChangePlan = {
  id: "7",
  kind: "import",
  plan_hash: "a".repeat(64),
  source_hash: "b".repeat(64),
  schema_version: 1,
  options: { mode: "upsert", delimiter: "comma", mapping: { SKU: "sku" }, blank_policy: {} },
  row_count: 1,
  error_count: 0,
  action_counts: { create: 0, update: 1, unchanged: 0, invalid: 0, inventory_proposal: 0 },
  status: "previewed",
  created_at: "2026-10-30T00:00:00Z",
  expires_at: "2026-10-31T00:00:00Z",
  page: 1,
  limit: 25,
  commit_result: null,
  rows: [
    {
      row_number: 2,
      action: "update",
      product_id: "31",
      resolved_sku: "ATC-1",
      expected_updated_at: "2026-10-30T00:00:00Z",
      expected_inventory_unit_version: 1,
      intended_json: { name: "New" },
      diff_json: { name: { before: "Old", after: "New" } },
      errors_json: [],
    },
  ],
};
const operation = "00000000-0000-0000-0000-000000000001";
const receipt: CommitReceipt = {
  plan_id: "7",
  operation_id: operation,
  created: 0,
  updated: 1,
  unchanged: 0,
  replayed: false,
  page: 1,
  limit: 25,
  total: 1,
  items: [{ row_number: 2, product_id: "31", sku: "ATC-1", action: "update" }],
};
let clients: QueryClient[] = [];
function Harness({ done }: { done: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open test dialog
      </button>
      <CatalogImportDialog open={open} onClose={() => setOpen(false)} onComplete={done} />
    </>
  );
}
function setup(language: Language = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  clients.push(client);
  const done = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage={language}>
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  return { ...view, client, done };
}
function chooseMapping(language: Language = "en") {
  fireEvent.change(screen.getByLabelText(translate(language, "importFile")), {
    target: { files: [new File(["SKU\nATC-1"], "test.csv", { type: "text/csv" })] },
  });
  fireEvent.change(screen.getByLabelText(`${translate(language, "importSourceHeader")} 1`), {
    target: { value: "SKU" },
  });
  fireEvent.change(screen.getByLabelText(`${translate(language, "importTarget")} 1`), {
    target: { value: "sku" },
  });
}
async function preview() {
  chooseMapping();
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
}
function confirmCommit() {
  fireEvent.click(screen.getByLabelText("I reviewed this plan and want to apply it."));
  fireEvent.click(screen.getByRole("button", { name: "Confirm and apply reviewed changes" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.principal = "staff-A";
  mocks.version = 1;
  mocks.support = false;
  mocks.permissions = ["catalog.read", "catalog.write", "catalog.prices.write", "inventory.adjust"];
  mocks.preview.mockResolvedValue(plan);
  mocks.read.mockResolvedValue(plan);
  mocks.commit.mockResolvedValue(receipt);
  vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValue(operation);
});
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients = [];
  clearAccessToken();
  vi.restoreAllMocks();
});

it.each([
  ["missing", null, "importFileRequired"],
  [
    "oversized",
    new File([new Uint8Array(8 * 1024 * 1024 + 1)], "products.csv"),
    "importFileTooLarge",
  ],
  ["unsupported", new File(["data"], "products.json"), "importFileUnsupported"],
] as const)("explains a %s file problem and retains a selected file", (_case, file, key) => {
  setup();
  const input = screen.getByLabelText("CSV or Excel file") as HTMLInputElement;
  if (file) fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  expect(screen.getByRole("alert").textContent).toBe(translate("en", key));
  expect(mocks.preview).not.toHaveBeenCalled();
  if (file) expect(input.files?.[0]?.name).toBe(file.name);
});

const invalidMappings: {
  name: string;
  rows: [string, string][];
  field: string;
  key: TranslationKey;
}[] = [
  {
    name: "missing source",
    rows: [["", "sku"]],
    field: "File column header 1",
    key: "importMappingSourceRequired",
  },
  {
    name: "missing target",
    rows: [["SKU", ""]],
    field: "Product field 1",
    key: "importMappingTargetRequired",
  },
  {
    name: "duplicate source",
    rows: [
      ["SKU", "sku"],
      ["SKU", "name"],
    ],
    field: "File column header 1",
    key: "importMappingSourceDuplicate",
  },
  {
    name: "duplicate target",
    rows: [
      ["SKU", "sku"],
      ["Name", "sku"],
    ],
    field: "Product field 1",
    key: "importMappingTargetDuplicate",
  },
  {
    name: "NFKC and case equivalent source",
    rows: [
      ["SKU", "sku"],
      ["ｓｋｕ", "name"],
    ],
    field: "File column header 2",
    key: "importMappingSourceDuplicate",
  },
];

it.each(invalidMappings)(
  "highlights the $name mapping and retains the file and choices",
  ({ rows, field, key }) => {
    setup();
    const fileInput = screen.getByLabelText("CSV or Excel file") as HTMLInputElement;
    const file = new File(["SKU,Name\nATC-1,Tea"], "products.csv", { type: "text/csv" });
    fireEvent.change(fileInput, { target: { files: [file] } });
    rows.forEach(([source, target], index) => {
      if (index > 0) fireEvent.click(screen.getByRole("button", { name: "Add mapped column" }));
      fireEvent.change(screen.getByLabelText(`File column header ${index + 1}`), {
        target: { value: source },
      });
      fireEvent.change(screen.getByLabelText(`Product field ${index + 1}`), {
        target: { value: target },
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
    const affectedField = screen.getByLabelText(field);
    expect(affectedField.getAttribute("aria-invalid")).toBe("true");
    expect(
      document.getElementById(affectedField.getAttribute("aria-describedby")!)?.textContent,
    ).toBe(translate("en", key));
    expect(screen.getByRole("alert").textContent).toBe(translate("en", "importMappingInvalid"));
    expect(fileInput.files?.[0]?.name).toBe(file.name);
    expect(mocks.preview).not.toHaveBeenCalled();
  },
);

it("clears corrected mapping feedback and previews the retained choices", async () => {
  setup();
  const fileInput = screen.getByLabelText("CSV or Excel file") as HTMLInputElement;
  const file = new File(["SKU\nATC-1"], "products.csv", { type: "text/csv" });
  fireEvent.change(fileInput, { target: { files: [file] } });
  fireEvent.change(screen.getByLabelText("Product field 1"), { target: { value: "sku" } });
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  expect(await screen.findByText(translate("en", "importMappingSourceRequired"))).toBeTruthy();
  fireEvent.change(screen.getByLabelText("File column header 1"), { target: { value: "SKU" } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fileInput.files?.[0]?.name).toBe(file.name);
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
  expect(mocks.preview).toHaveBeenCalledOnce();
  expect(mocks.preview.mock.calls[0][1].mapping).toEqual({ SKU: "sku" });
});

it("renders imported cell values as text, never as markup", async () => {
  const unsafeText = '<img src=x onerror="alert(1)">';
  mocks.preview.mockResolvedValueOnce({
    ...plan,
    rows: [{ ...plan.rows[0], diff_json: { name: { before: "", after: unsafeText } } }],
  });
  const { container } = setup();
  await preview();
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toContain(unsafeText);
});

const previewErrors: [string, TranslationKey, number][] = [
  ["IMPORT_MAPPING_INVALID", "importPreviewMappingInvalid", 422],
  ["IMPORT_ENCODING_INVALID", "importEncodingInvalid", 422],
  ["IMPORT_FILE_INVALID", "importParseFileInvalid", 422],
  ["IMPORT_FORMAT_UNSUPPORTED", "importFormatUnsupported", 422],
  ["IMPORT_FORMULA_FORBIDDEN", "importFormulaForbidden", 422],
  ["IMPORT_HEADER_INVALID", "importHeaderInvalid", 422],
  ["IMPORT_LIMIT_EXCEEDED", "importLimitExceeded", 413],
  ["IMPORT_PARSER_UNAVAILABLE", "importParserUnavailable", 503],
  ["IMPORT_SHEET_REQUIRED", "importSheetRequired", 422],
  ["UNRECOGNIZED_PRIVATE_CODE", "importFailed", 422],
  ["__proto__", "importFailed", 422],
];

it.each(["en", "ta", "si"] as const)(
  "shows localized, safe preview errors for parser responses in %s",
  async (language) => {
    setup(language);
    chooseMapping(language);
    for (const [code, key, status] of previewErrors) {
      mocks.preview.mockRejectedValueOnce(
        new RequestError("PRIVATE_SERVER_MESSAGE", status, code, {
          row: "PRIVATE_ROW_VALUE",
          filename: "PRIVATE_FILENAME",
          errors: [{ field: "PRIVATE_FIELD", message: "PRIVATE_DETAIL" }],
        }),
      );
      fireEvent.click(screen.getByRole("button", { name: translate(language, "importPreview") }));
      await waitFor(() =>
        expect(screen.getByRole("alert").textContent).toBe(translate(language, key)),
      );
      expect(screen.getByRole("alert").textContent).not.toMatch(/PRIVATE_|IMPORT_/);
      expect(
        screen.queryByRole("heading", { name: translate(language, "importReview") }),
      ).toBeNull();
    }
  },
);

it("falls back safely for unexpected errors without exposing their message", async () => {
  setup();
  chooseMapping();
  mocks.preview.mockRejectedValueOnce(new Error("PRIVATE_UNEXPECTED_DETAIL"));
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  expect((await screen.findByRole("alert")).textContent).toBe(translate("en", "importFailed"));
});

it.each([401, 403])("closes the dialog rather than displaying a %s denial", async (status) => {
  setup();
  chooseMapping();
  mocks.preview.mockRejectedValueOnce(
    new RequestError("PRIVATE_DENIAL", status, "IMPORT_HEADER_INVALID"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.queryByText(/PRIVATE_DENIAL/)).toBeNull();
});

it.each(["normalized", "nested"])(
  "localizes a %s backend response through the real import transport",
  async (shape) => {
    const { previewCatalogImport } =
      await vi.importActual<typeof import("@/api/catalogImports")>("@/api/catalogImports");
    mocks.preview.mockImplementationOnce(previewCatalogImport);
    setAccessToken(`x.${btoa(JSON.stringify({ exp: Date.now() / 1000 + 3600 }))}.x`);
    const code = "IMPORT_FORMULA_FORBIDDEN";
    const response =
      shape === "normalized"
        ? { code, detail: code, message: "PRIVATE_BACKEND_MESSAGE", data: { row: "PRIVATE_ROW" } }
        : { detail: { code, message: "PRIVATE_BACKEND_MESSAGE", row: "PRIVATE_ROW" } };
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify(response), { status: 422 }));
    setup();
    chooseMapping();
    fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      translate("en", "importFormulaForbidden"),
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog").textContent).not.toMatch(/PRIVATE_|IMPORT_FORMULA_FORBIDDEN/);
  },
);

it("allows correcting the requested Excel sheet and previewing again", async () => {
  setup();
  chooseMapping();
  fireEvent.change(screen.getByLabelText("CSV or Excel file"), {
    target: { files: [new File(["workbook"], "test.xlsx")] },
  });
  mocks.preview.mockRejectedValueOnce(new RequestError("private", 422, "IMPORT_SHEET_REQUIRED"));
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByText(translate("en", "importSheetRequired"));
  fireEvent.change(screen.getByLabelText("Excel sheet name (when needed)"), {
    target: { value: "Products" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
  expect(mocks.preview.mock.calls[1][1].sheet).toBe("Products");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("maps only explicitly chosen fields before asking for the server preview", async () => {
  setup();
  await preview();
  expect(mocks.preview).toHaveBeenCalledTimes(1);
  const [, options] = mocks.preview.mock.calls[0];
  expect(options.mapping).toEqual({ SKU: "sku" });
  expect(options.blank_policy).toEqual({ sku: "keep" });
  expect(screen.getByText("Create 0 · Update 1 · Unchanged 0 · Errors 0")).toBeTruthy();
  expect(screen.getByText(/Old.*New/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirm and apply reviewed changes" })).toHaveProperty(
    "disabled",
    true,
  );
});

it("does not offer commit for an invalid or stale plan", async () => {
  mocks.preview.mockResolvedValueOnce({
    ...plan,
    error_count: 1,
    action_counts: { ...plan.action_counts, invalid: 1 },
    rows: [
      {
        ...plan.rows[0],
        action: "invalid",
        errors_json: [{ field: "stock", code: "USE_INVENTORY_ADJUSTMENT" }],
      },
    ],
  });
  setup();
  await preview();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
  expect(screen.getByText(/Use an inventory correction/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Prepare a new preview" }));
  fireEvent.click(screen.getByRole("button", { name: "Review preview" }));
  await screen.findByRole("heading", { name: "Review import" });
  mocks.commit.mockRejectedValueOnce(new RequestError("stale", 409, "PLAN_STALE"));
  confirmCommit();
  await screen.findByText(/The plan is stale or expired/);
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
});

it("shows actionable row errors across pages with full-plan counts and preview-only wording", async () => {
  const firstPage: ChangePlan = {
    ...plan,
    row_count: 27,
    error_count: 7,
    action_counts: { create: 22, update: 0, unchanged: 0, invalid: 5, inventory_proposal: 0 },
    limit: 25,
    rows: [
      {
        ...plan.rows[0],
        row_number: 2,
        action: "invalid",
        errors_json: [
          { field: "sku", code: "DUPLICATE_SKU_IN_BATCH" },
          { field: "price", code: "INVALID_MONEY" },
          { field: "unknown_field", code: "UNRECOGNIZED_PRIVATE_CODE" },
        ],
      },
      {
        ...plan.rows[0],
        row_number: 3,
        action: "invalid",
        errors_json: [{ field: "price_unit", code: "INVALID_PRICE_UNIT" }],
      },
      {
        ...plan.rows[0],
        row_number: 4,
        action: "invalid",
        errors_json: [{ field: "offer_price", code: "OFFER_FIELDS_INCOMPLETE" }],
      },
    ],
  };
  const secondPage: ChangePlan = {
    ...firstPage,
    page: 2,
    rows: [
      {
        ...plan.rows[0],
        row_number: 26,
        action: "invalid",
        errors_json: [{ field: "sku", code: "SKU_ALREADY_EXISTS" }],
      },
      {
        ...plan.rows[0],
        row_number: 27,
        action: "invalid",
        errors_json: [{ field: "category", code: "CATEGORY_INACTIVE" }],
      },
    ],
  };
  mocks.preview.mockResolvedValueOnce(firstPage);
  mocks.read.mockResolvedValueOnce(secondPage);
  setup();
  await preview();

  expect(screen.getByText("Create 22 · Update 0 · Unchanged 0 · Errors 7")).toBeTruthy();
  expect(screen.getByText(/Preview only: nothing has been applied/)).toBeTruthy();
  expect(screen.getByText("Source row 2 · Needs correction · ATC-1")).toBeTruthy();
  expect(screen.getByText(/This SKU occurs more than once in the file.*SKU/)).toBeTruthy();
  expect(screen.getByText(/Enter a non-negative amount.*Price \(Rs\.\)/)).toBeTruthy();
  expect(
    screen.getByText(/Check the selling unit, stock and active price rules/, { exact: false }),
  ).toBeTruthy();
  expect(screen.getByText(/This row needs correction: Price unit/, { exact: false })).toBeTruthy();
  expect(screen.getByText(/Enter a complete valid offer.*Offer price/)).toBeTruthy();
  expect(screen.queryByText(/UNRECOGNIZED_PRIVATE_CODE/)).toBeNull();
  expect(screen.getByText(/Check this field and prepare a new preview.*this field/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await screen.findByText("Source row 26 · Needs correction · ATC-1");
  expect(screen.getByText(/Choose a different SKU.*SKU/)).toBeTruthy();
  expect(
    screen.getByText(/Check the selected category and its active state.*Category/),
  ).toBeTruthy();
  expect(screen.getByText("Create 22 · Update 0 · Unchanged 0 · Errors 7")).toBeTruthy();
  expect(screen.getByText("Page 2 of 2")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
});

it("explains that an expired plan needs a fresh preview", async () => {
  setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("expired", 410, "PLAN_EXPIRED"));
  confirmCommit();
  await screen.findByText(/This preview expired before it was applied/);
  expect(screen.queryByText(/The plan is stale or expired/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
});

it.each([
  ["INVALID_INTEGER", "importErrorInteger", "minimum_order"],
  ["INVALID_BOOLEAN", "importErrorBoolean", "active"],
  ["INVALID_DATETIME", "importErrorDateTime", "offer_starts_at"],
  ["INVALID_JSON", "importErrorJson", "localized"],
  ["FIELD_NOT_NULLABLE", "importErrorCannotClear", "sku"],
  ["IMPORT_MODE_MISMATCH", "importErrorMode", "sku"],
  ["FIELD_INVALID", "importFieldError", "name"],
] as const)("maps safe row code %s to localized correction guidance", async (code, key, field) => {
  mocks.preview.mockResolvedValueOnce({
    ...plan,
    error_count: 1,
    action_counts: { ...plan.action_counts, invalid: 1 },
    rows: [
      {
        ...plan.rows[0],
        action: "invalid",
        errors_json: [{ field, code }],
      },
    ],
  });
  setup();
  await preview();
  expect(screen.getByText(translate("en", key), { exact: false })).toBeTruthy();
  expect(screen.queryByText(code)).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
});

it("recovers a lost response with the identical operation after closing and checking status", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  const first = mocks.commit.mock.calls[0][1];
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.getByText(/The result is not confirmed/)).toBeTruthy();
  expect(screen.getByRole("button", { name: "Retry the same operation" })).toHaveProperty(
    "disabled",
    true,
  );
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/still awaiting commit/);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same operation" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit).toHaveBeenCalledTimes(2);
  expect(mocks.commit.mock.calls[1][1]).toEqual(first);
  expect(first).toEqual({ operation_id: operation, plan_hash: plan.plan_hash });
  expect(done).toHaveBeenCalledTimes(1);
});

it("clears the reviewed plan when the principal changes", async () => {
  const { rerender, client, done } = setup();
  await preview();
  mocks.principal = "staff-B";
  rerender(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.getByLabelText("CSV or Excel file")).toBeTruthy();
  expect(screen.queryByText(/ATC-1/)).toBeNull();
  expect(client.getQueryCache().findAll({ queryKey: ["admin", "catalog-import"] })).toHaveLength(0);
});

it("removes sensitive previews when a field permission is revoked", async () => {
  const { rerender, client, done } = setup();
  await preview();
  mocks.permissions = ["catalog.read", "catalog.write"];
  rerender(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Open test dialog" }));
  expect(screen.queryByText(/ATC-1/)).toBeNull();
});

it("retains an uncertain operation across component unmount and remount", async () => {
  const { unmount, client, done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  const original = mocks.commit.mock.calls[0][1];
  unmount();
  render(
    <QueryClientProvider client={client}>
      <LanguageProvider fixedLanguage="en">
        <Harness done={done} />
      </LanguageProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByText(/The result is not confirmed/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/still awaiting commit/);
  fireEvent.click(screen.getByRole("button", { name: "Retry the same operation" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit.mock.calls[1][1]).toEqual(original);
});

it("uses the stored receipt when status confirms the uncertain commit", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  mocks.read.mockResolvedValueOnce({ ...plan, status: "committed", commit_result: receipt });
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText("The reviewed changes were recorded.");
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  expect(done).toHaveBeenCalledTimes(1);
});

it("does not send a second operation while a commit is pending", async () => {
  let finish: ((value: CommitReceipt) => void) | undefined;
  mocks.commit.mockImplementationOnce(
    () => new Promise<CommitReceipt>((resolve) => (finish = resolve)),
  );
  setup();
  await preview();
  confirmCommit();
  expect(screen.queryByRole("button", { name: "Confirm and apply reviewed changes" })).toBeNull();
  const button = screen.getByRole("button", { name: "Retry the same operation" });
  expect(button).toHaveProperty("disabled", true);
  fireEvent.click(button);
  expect(mocks.commit).toHaveBeenCalledTimes(1);
  finish?.(receipt);
  await screen.findByText("The reviewed changes were recorded.");
});

it("does not claim success when the stored receipt has a different operation ID", async () => {
  const { done } = setup();
  await preview();
  mocks.commit.mockRejectedValueOnce(new RequestError("offline"));
  confirmCommit();
  await screen.findByText(/The result is not confirmed/);
  mocks.read.mockResolvedValueOnce({
    ...plan,
    status: "committed",
    commit_result: { ...receipt, operation_id: "00000000-0000-0000-0000-000000000002" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Check plan status" }));
  await screen.findByText(/committed by a different operation/);
  expect(screen.queryByText("The reviewed changes were recorded.")).toBeNull();
  expect(done).not.toHaveBeenCalled();
  expect(mocks.commit).toHaveBeenCalledTimes(1);
});
