import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { confirmLeaveIfUnsaved, hasUnsavedChanges, useUnsavedChanges } from "./unsaved-changes";

function Editor({ dirty }: { dirty: boolean }) {
  useUnsavedChanges(dirty);
  return null;
}

afterEach(() => vi.restoreAllMocks());

describe("unsaved changes guard (#1918)", () => {
  it("lets navigation through without asking when nothing is unsaved", () => {
    const confirm = vi.spyOn(window, "confirm");
    render(<Editor dirty={false} />);
    expect(hasUnsavedChanges()).toBe(false);
    expect(confirmLeaveIfUnsaved()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks while an editor is dirty and forgets it after save or unmount", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const view = render(<Editor dirty />);
    expect(confirmLeaveIfUnsaved()).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    view.rerender(<Editor dirty={false} />);
    expect(confirmLeaveIfUnsaved()).toBe(true);
    view.rerender(<Editor dirty />);
    view.unmount();
    expect(hasUnsavedChanges()).toBe(false);
  });
});
