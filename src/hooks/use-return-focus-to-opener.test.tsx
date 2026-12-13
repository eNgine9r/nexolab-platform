import { fireEvent, render, screen } from "@testing-library/react";
import { useCallback, useState } from "react";
import { describe, expect, it } from "vitest";

import { useReturnFocusToOpener } from "./use-return-focus-to-opener";

function Harness() {
  const [open, setOpen] = useState(false);
  const [moved, setMoved] = useState(false);
  const { openerRef, close } = useReturnFocusToOpener<HTMLButtonElement>(
    open,
    useCallback(() => setOpen(false), []),
  );
  // the opener is rendered in another place after a layout change: a new element, like a module that was moved
  const opener = (
    <button type="button" ref={openerRef} onClick={() => setOpen(true)}>
      Налаштувати
    </button>
  );
  return (
    <div>
      <a href="#top">Початок сторінки</a>
      {moved ? <section key="narrow">{opener}</section> : <div key="wide">{opener}</div>}
      <button type="button" onClick={() => setMoved(true)}>
        Змінити розкладку
      </button>
      <button type="button" onClick={() => setOpen(false)}>
        Закрити без повернення
      </button>
      {open ? (
        <div role="dialog" aria-label="Налаштування">
          <button type="button" onClick={close}>
            Закрити
          </button>
        </div>
      ) : null}
    </div>
  );
}

describe("useReturnFocusToOpener", () => {
  it("returns focus to the opener when the modal part is closed", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Налаштувати" });
    opener.focus();
    fireEvent.click(opener);
    screen.getByRole("button", { name: "Закрити" }).focus();

    fireEvent.click(screen.getByRole("button", { name: "Закрити" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("finds the opener again after a layout change replaced its element while the modal part was open", () => {
    render(<Harness />);
    const first = screen.getByRole("button", { name: "Налаштувати" });
    first.focus();
    fireEvent.click(first);
    // the layout changes: the element that opened the dialog is gone, focus is on the page body
    fireEvent.click(screen.getByRole("button", { name: "Змінити розкладку" }));
    const current = screen.getByRole("button", { name: "Налаштувати" });
    expect(current).not.toBe(first);
    expect(current).not.toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Закрити" }));

    expect(current).toHaveFocus();
  });

  it("does not take focus when the modal part disappears for another reason", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Налаштувати" });
    fireEvent.click(opener);
    const elsewhere = screen.getByRole("link", { name: "Початок сторінки" });
    elsewhere.focus();

    fireEvent.click(screen.getByRole("button", { name: "Закрити без повернення" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(elsewhere).toHaveFocus();
  });
});
