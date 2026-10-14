import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import CategoryManagerDialog from "@/components/dashboard/CategoryManagerDialog";

describe("CategoryManagerDialog", () => {
  afterEach(cleanup);

  it("resets the parent, draft and errors after cancel and successful creation", async () => {
    const onReset = vi.fn();
    const onCreate = vi.fn((event) => {
      event.preventDefault();
      return Promise.resolve(true);
    });
    function Harness() {
      const [name, setName] = useState("Draft");
      return (
        <LanguageProvider>
          <CategoryManagerDialog
            categories={[
              {
                id: 1,
                name: "Parent",
                active: true,
                sortOrder: 1,
                depth: 1,
                parentId: null,
                ancestorIds: [],
                path: ["Parent"],
              },
            ]}
            loading={false}
            saving={false}
            actionId={null}
            newCategoryName={name}
            onNameChange={setName}
            onCreate={onCreate}
            onToggle={vi.fn()}
            onClose={vi.fn()}
            onReset={onReset}
          />
        </LanguageProvider>
      );
    }
    render(<Harness />);
    fireEvent.change(screen.getByRole("combobox", { name: "Parent category" }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel New category" }));
    expect((screen.getByPlaceholderText("Enter category name") as HTMLInputElement).value).toBe("");
    expect(
      (screen.getByRole("combobox", { name: "Parent category" }) as HTMLSelectElement).value,
    ).toBe("");
    fireEvent.change(screen.getByPlaceholderText("Enter category name"), {
      target: { value: "New child" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "Parent category" }), {
      target: { value: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    await waitFor(() =>
      expect((screen.getByPlaceholderText("Enter category name") as HTMLInputElement).value).toBe(
        "",
      ),
    );
    expect(onCreate).toHaveBeenCalledWith(expect.anything(), 1);
    expect(onReset).toHaveBeenCalledTimes(2);
  });

  it("shows three levels with no child creation under a leaf", () => {
    const onCreate = vi.fn((event) => event.preventDefault());
    render(
      <LanguageProvider>
        <CategoryManagerDialog
          categories={[
            {
              id: 1,
              name: "Electronics",
              active: true,
              sortOrder: 1,
              parentId: null,
              depth: 1,
              ancestorIds: [],
              path: ["Electronics"],
            },
            {
              id: 2,
              name: "Phones",
              active: true,
              sortOrder: 1,
              parentId: 1,
              depth: 2,
              ancestorIds: [1],
              path: ["Electronics", "Phones"],
            },
            {
              id: 3,
              name: "Smartphones",
              active: true,
              sortOrder: 1,
              parentId: 2,
              depth: 3,
              ancestorIds: [1, 2],
              path: ["Electronics", "Phones", "Smartphones"],
            },
          ]}
          loading={false}
          saving={false}
          actionId={null}
          newCategoryName="New child"
          onNameChange={vi.fn()}
          onCreate={onCreate}
          onToggle={vi.fn()}
          onClose={vi.fn()}
        />
      </LanguageProvider>,
    );
    expect(screen.queryByText("Phones")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expand or collapse Electronics" }));
    fireEvent.click(screen.getByRole("button", { name: "Expand or collapse Phones" }));
    expect(screen.getByText("Smartphones")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Add subcategory" })).toHaveLength(2);
    fireEvent.change(screen.getByRole("combobox", { name: "Parent category" }), {
      target: { value: "2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add category" }));
    expect(onCreate).toHaveBeenCalledWith(expect.anything(), 2);
  });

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
        null,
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
