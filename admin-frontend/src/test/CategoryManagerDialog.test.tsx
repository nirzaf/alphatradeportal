import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import CategoryManagerDialog from "@/components/dashboard/CategoryManagerDialog";

describe("CategoryManagerDialog", () => {
  afterEach(cleanup);

  it("creates categories and toggles active and disabled rows", () => {
    const onNameChange = vi.fn();
    const onCreate = vi.fn((event) => event.preventDefault());
    const onToggle = vi.fn();
    render(
      <LanguageProvider>
        <CategoryManagerDialog
          categories={[
            { id: 1, name: "Beverages", sortOrder: 1, active: true },
            { id: 2, name: "Archived", sortOrder: 2, active: false },
          ]}
          loading={false}
          saving={false}
          actionId={null}
          newCategoryName="Dairy"
          onNameChange={onNameChange}
          onCreate={onCreate}
          onToggle={onToggle}
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );

    fireEvent.change(screen.getByLabelText("New category"), { target: { value: "Snacks" } });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    fireEvent.click(screen.getByRole("button", { name: "Disable" }));
    fireEvent.click(screen.getByRole("button", { name: "Reactivate" }));

    expect(onNameChange).toHaveBeenCalledWith("Snacks");
    expect(onCreate).toHaveBeenCalledOnce();
    expect(onToggle).toHaveBeenNthCalledWith(1, expect.objectContaining({ id: 1, active: true }));
    expect(onToggle).toHaveBeenNthCalledWith(2, expect.objectContaining({ id: 2, active: false }));
  });

  it("allows inline editing and renaming of category names", async () => {
    const onRename = vi.fn().mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <CategoryManagerDialog
          categories={[{ id: 1, name: "Beverages", sortOrder: 1, active: true }]}
          loading={false}
          saving={false}
          actionId={null}
          newCategoryName=""
          onNameChange={vi.fn()}
          onCreate={vi.fn()}
          onToggle={vi.fn()}
          onRename={onRename}
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );

    // Click edit pencil button
    fireEvent.click(screen.getByRole("button", { name: "Edit Beverages" }));

    // Input should be visible
    const input = screen.getByRole("textbox", { name: "Edit category" });
    expect(input).toBeTruthy();
    expect((input as HTMLInputElement).value).toBe("Beverages");

    // Change category name and submit
    fireEvent.change(input, { target: { value: "Cold Beverages" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith(
        expect.objectContaining({ id: 1, name: "Beverages" }),
        "Cold Beverages",
        {},
      );
    });
  });

  it("cancels inline editing when clicking cancel or pressing escape", () => {
    render(
      <LanguageProvider>
        <CategoryManagerDialog
          categories={[{ id: 1, name: "Beverages", sortOrder: 1, active: true }]}
          loading={false}
          saving={false}
          actionId={null}
          newCategoryName=""
          onNameChange={vi.fn()}
          onCreate={vi.fn()}
          onToggle={vi.fn()}
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Beverages" }));
    expect(screen.getByRole("textbox", { name: "Edit category" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox", { name: "Edit category" })).toBeNull();
  });

  it("announces loading and disables category actions during a mutation", () => {
    render(
      <LanguageProvider>
        <CategoryManagerDialog
          categories={[{ id: 1, name: "Beverages", sortOrder: 1, active: true }]}
          loading
          saving
          actionId={1}
          newCategoryName=""
          onNameChange={vi.fn()}
          onCreate={vi.fn()}
          onToggle={vi.fn()}
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );

    expect(screen.getByRole("status").textContent).toContain("Loading");
    const savingButtons = screen.getAllByRole("button", { name: "Saving…" });
    expect(savingButtons).toHaveLength(2);
    savingButtons.forEach((button) => expect((button as HTMLButtonElement).disabled).toBe(true));
  });
});
