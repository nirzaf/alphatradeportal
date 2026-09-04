import { createRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import IconButton from "../src/components/common/IconButton";
import { Button } from "../src/components/ui/Button";
import { Select } from "../src/components/ui/Select";
import { TextInput } from "../src/components/ui/TextInput";
import { formatTimeForLanguage } from "../src/i18n";

afterEach(cleanup);

describe("React 19 ref props", () => {
  it("passes refs through shared DOM primitives without forwardRef", () => {
    const buttonRef = createRef<HTMLButtonElement>();
    const inputRef = createRef<HTMLInputElement>();
    const selectRef = createRef<HTMLSelectElement>();
    const iconButtonRef = createRef<HTMLButtonElement>();

    render(
      <>
        <Button ref={buttonRef}>Save</Button>
        <TextInput ref={inputRef} label="Name" />
        <Select ref={selectRef} label="Category">
          <option value="general">General</option>
        </Select>
        <IconButton ref={iconButtonRef} label="Refresh" icon="↻" />
      </>,
    );

    expect(buttonRef.current?.tagName).toBe("BUTTON");
    expect(inputRef.current?.tagName).toBe("INPUT");
    expect(selectRef.current?.tagName).toBe("SELECT");
    expect(iconButtonRef.current?.tagName).toBe("BUTTON");
  });

  it("keeps caller descriptions while switching from helper text to the error", () => {
    const { rerender } = render(
      <TextInput
        id="profile-name"
        label="Name"
        helperText="Use your registered name"
        aria-describedby="profile-name-extra"
      />,
    );

    const input = screen.getByLabelText("Name");
    expect(input.getAttribute("id")).toBe("profile-name");
    expect(input.getAttribute("aria-describedby")).toBe("profile-name-extra profile-name-hint");

    rerender(
      <TextInput
        id="profile-name"
        label="Name"
        helperText="Use your registered name"
        error="Name is required"
        aria-describedby="profile-name-extra profile-name-error"
      />,
    );

    expect(screen.getByLabelText("Name").getAttribute("aria-describedby")).toBe(
      "profile-name-extra profile-name-error",
    );
    expect(screen.queryByText("Use your registered name")).toBeNull();
    expect(screen.getByText("Name is required")).toBeTruthy();
  });

  it("generates distinct stable IDs for unlabeled-by-id controls", () => {
    const { rerender } = render(
      <Select label="Category">
        <option value="general">General</option>
      </Select>,
    );
    const firstId = screen.getByLabelText("Category").getAttribute("id");
    expect(firstId).toMatch(/^select-/);

    rerender(
      <Select label="Category" helperText="Choose one">
        <option value="general">General</option>
      </Select>,
    );
    expect(screen.getByLabelText("Category").getAttribute("id")).toBe(firstId);
    expect(screen.getByLabelText("Category").getAttribute("aria-describedby")).toBe(
      `${firstId}-hint`,
    );
  });

  it("associates a select error with the control and preserves caller descriptions", () => {
    render(
      <Select
        id="media-format"
        label="Format"
        helperText="Choose a format"
        error="Format is required"
        aria-describedby="form-help media-format-error"
      >
        <option value="">Choose</option>
      </Select>,
    );

    const select = screen.getByLabelText("Format");
    expect(select.getAttribute("aria-describedby")).toBe("form-help media-format-error");
    expect(screen.getByText("Format is required").getAttribute("id")).toBe("media-format-error");
    expect(screen.queryByText("Choose a format")).toBeNull();
  });

  it("falls back to the original value for invalid localized times", () => {
    expect(formatTimeForLanguage("ta", "not-a-date")).toBe("not-a-date");
  });
});
