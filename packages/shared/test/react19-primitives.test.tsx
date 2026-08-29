import { createRef } from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import IconButton from "../src/components/common/IconButton";
import { Button } from "../src/components/ui/Button";
import { Select } from "../src/components/ui/Select";
import { TextInput } from "../src/components/ui/TextInput";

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
});
