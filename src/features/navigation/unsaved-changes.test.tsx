import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { BACK_GUARD_BASE_KEY, BACK_GUARD_STATE_KEY } from "./back-button-guard";
import {
  confirmLeaveIfUnsaved,
  hasUnsavedChanges,
  isLeaveConfirmed,
  UNSAVED_CHANGES_MESSAGE,
  useUnsavedChanges,
} from "./unsaved-changes";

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

describe("the browser's Back button with unsaved work (#2208)", () => {
  /** What the browser does on Back from the extra entry: the same page, the state of the page entry below. */
  const pressBack = () => {
    const pair = (window.history.state as Record<string, unknown> | null)?.[BACK_GUARD_STATE_KEY];
    window.dispatchEvent(new PopStateEvent("popstate", { state: { [BACK_GUARD_BASE_KEY]: pair } }));
  };

  it("adds nothing to the history while nothing is unsaved", () => {
    const before = window.history.length;
    const view = render(<Editor dirty={false} />);
    expect(window.history.length).toBe(before);
    view.unmount();
  });

  it("asks on Back while an editor is dirty and stays on the page after a refusal", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const address = window.location.href;
    const view = render(<Editor dirty />);
    expect(window.history.state).toEqual({ [BACK_GUARD_STATE_KEY]: expect.any(String) });
    expect(window.location.href).toBe(address);

    pressBack();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_MESSAGE);
    expect(back).not.toHaveBeenCalled();
    expect(isLeaveConfirmed()).toBe(false);
    // armed again: the extra entry is back on top
    expect(window.history.state).toEqual({ [BACK_GUARD_STATE_KEY]: expect.any(String) });
    view.unmount();
  });

  it("goes back for the user after an agreement and lets the browser leave without a second question", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const view = render(<Editor dirty />);
    pressBack();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
    expect(isLeaveConfirmed()).toBe(true);
    // the page is shown again (the browser's page cache): the old answer does not count
    window.dispatchEvent(new Event("pageshow"));
    expect(isLeaveConfirmed()).toBe(false);
    view.unmount();
  });

  it("passes Back on without a question once the work is saved", () => {
    const confirm = vi.spyOn(window, "confirm");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => undefined);
    const view = render(<Editor dirty />);
    view.rerender(<Editor dirty={false} />);
    pressBack();
    expect(confirm).not.toHaveBeenCalled();
    expect(back).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});
