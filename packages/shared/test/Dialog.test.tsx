import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useRef, useState } from "react";
import Dialog from "../src/components/common/Dialog";

afterEach(cleanup);

describe("Dialog focus management", () => {
  it("restores the original focused element after its list is reordered", async () => {
    function ReorderedCategories({ categories }: { categories: string[] }) {
      const [open, setOpen] = useState(false);
      return (
        <>
          <ul aria-label="Categories">
            {categories.map((category) => (
              <li key={category}>
                <button type="button">{category}</button>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setOpen(true)}>
            Open privacy settings
          </button>
          {open && (
            <Dialog title="Privacy settings" closeLabel="Close" onClose={() => setOpen(false)}>
              Privacy controls
            </Dialog>
          )}
        </>
      );
    }

    const { rerender } = render(<ReorderedCategories categories={["Cleaning", "Toys"]} />);
    const original = screen.getByRole("button", { name: "Cleaning" });
    original.focus();
    fireEvent.click(screen.getByRole("button", { name: "Open privacy settings" }));
    const dialog = screen.getByRole("dialog", { name: "Privacy settings" });
    dialog.focus();

    rerender(<ReorderedCategories categories={["Toys", "Cleaning"]} />);
    expect(within(screen.getByRole("list", { name: "Categories" })).getAllByRole("button")[0]).toBe(
      screen.getByRole("button", { name: "Toys" }),
    );
    expect(original.isConnected).toBe(true);
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Privacy settings" })).toBeNull(),
    );
    expect(document.activeElement).toBe(original);
  });

  it("keeps the body locked until the last nested dialog closes", async () => {
    function NestedDialogs() {
      const [parentOpen, setParentOpen] = useState(false);
      const [childOpen, setChildOpen] = useState(false);

      return (
        <>
          <button type="button" onClick={() => setParentOpen(true)}>
            Open parent
          </button>
          {parentOpen && (
            <Dialog title="Parent" closeLabel="Close parent" onClose={() => setParentOpen(false)}>
              <button type="button" onClick={() => setChildOpen(true)}>
                Open child
              </button>
              {childOpen && (
                <Dialog title="Child" closeLabel="Close child" onClose={() => setChildOpen(false)}>
                  <button type="button">Child action</button>
                </Dialog>
              )}
            </Dialog>
          )}
        </>
      );
    }

    render(<NestedDialogs />);
    const parentTrigger = screen.getByRole("button", { name: "Open parent" });
    parentTrigger.focus();
    fireEvent.click(parentTrigger);
    const childTrigger = await screen.findByRole("button", { name: "Open child" });
    childTrigger.focus();
    fireEvent.click(childTrigger);

    const parent = screen.getByRole("dialog", { name: "Parent" });
    const child = screen.getByRole("dialog", { name: "Child" });
    const childOverlay = child.previousElementSibling as HTMLElement;
    expect(Number(childOverlay.style.zIndex)).toBeGreaterThan(Number(parent.style.zIndex));
    expect(Number(child.style.zIndex)).toBeGreaterThan(Number(childOverlay.style.zIndex));
    // Even a directly dispatched background event cannot dismiss a lower modal.
    fireEvent.mouseDown(parent.previousElementSibling!);
    expect(screen.getAllByRole("dialog")).toHaveLength(2);
    expect(document.body.style.overflow).toBe("hidden");
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Child" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Child" })).toBeNull());
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Open child" }));

    fireEvent.click(childTrigger);
    screen.getByRole("dialog", { name: "Child" }).focus();
    expect(
      fireEvent.mouseDown(screen.getByRole("dialog", { name: "Child" }).previousElementSibling!),
    ).toBe(false);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Child" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "Parent" })).toBeTruthy();
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(childTrigger);

    fireEvent.click(screen.getByRole("button", { name: "Close parent" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Parent" })).toBeNull());
    expect(document.body.style.overflow).toBe("");
    expect(document.activeElement).toBe(parentTrigger);
  });

  it("wraps keyboard focus and excludes disabled or hidden controls", () => {
    render(
      <Dialog title="Focus test" closeLabel="Close">
        <button type="button" disabled>
          Disabled
        </button>
        <button type="button" hidden>
          Hidden
        </button>
        <fieldset disabled>
          <button type="button">Disabled fieldset</button>
        </fieldset>
        <button type="button">First action</button>
        <button type="button">Last action</button>
      </Dialog>,
    );

    const dialog = screen.getByRole("dialog", { name: "Focus test" });
    const closeButton = screen.getByRole("button", { name: "Close" });
    const last = screen.getByRole("button", { name: "Last action" });
    dialog.focus();
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(closeButton);
    document.body.tabIndex = -1;
    document.body.focus();
    fireEvent.keyDown(document.body, { key: "Tab" });
    expect(document.activeElement).toBe(closeButton);
    document.body.removeAttribute("tabindex");
    expect((screen.getByRole("button", { name: "Disabled" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("does not restore focus when dismissal already moved it to an outside destination", async () => {
    function DismissibleDialog() {
      const [open, setOpen] = useState(false);
      const destinationRef = useRef<HTMLButtonElement>(null);

      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open dialog
          </button>
          <button ref={destinationRef} type="button">
            Destination
          </button>
          {open && (
            <Dialog
              title="Dismissible"
              closeLabel="Close"
              onClose={() => {
                destinationRef.current?.focus();
                setOpen(false);
              }}
            >
              <button type="button">Dialog action</button>
            </Dialog>
          )}
        </>
      );
    }

    render(<DismissibleDialog />);
    fireEvent.click(screen.getByRole("button", { name: "Open dialog" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Dismissible" })).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Destination" }));
  });

  it("falls back to the first parent control when nested dialog focus came from outside", async () => {
    function NestedDialogs() {
      const [parentOpen, setParentOpen] = useState(false);
      const [childOpen, setChildOpen] = useState(false);

      return (
        <>
          <button type="button" onClick={() => setParentOpen(true)}>
            Open parent
          </button>
          <button type="button" onClick={() => setChildOpen(true)}>
            Open child externally
          </button>
          {parentOpen && (
            <Dialog title="Parent" closeLabel="Close parent" onClose={() => setParentOpen(false)}>
              <button type="button">Parent action</button>
              {childOpen && (
                <Dialog title="Child" closeLabel="Close child" onClose={() => setChildOpen(false)}>
                  <button type="button">Child action</button>
                </Dialog>
              )}
            </Dialog>
          )}
        </>
      );
    }

    render(<NestedDialogs />);
    fireEvent.click(screen.getByRole("button", { name: "Open parent" }));
    const externalTrigger = screen.getByRole("button", { name: "Open child externally" });
    externalTrigger.focus();
    fireEvent.click(externalTrigger);
    const childDialog = screen.getByRole("dialog", { name: "Child" });
    childDialog.focus();
    fireEvent.keyDown(childDialog, { key: "Escape" });

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Child" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "Parent" }).contains(document.activeElement)).toBe(
      true,
    );
  });
});
