import { fireEvent, render, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  defaultOverviewLayout,
  type OverviewLayout,
  type OverviewModuleEntry,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";

import { useUnsavedChanges } from "@/features/navigation/unsaved-changes";

import { OverviewModuleGrid } from "./overview-module-grid";

const mounts = new Map<string, number>();

/** Stands for a module's content: counts how many times it was mounted and keeps a value typed into it. */
function Content({ type }: { type: OverviewModuleType }) {
  const [text, setText] = useState("");
  useEffect(() => {
    mounts.set(type, (mounts.get(type) ?? 0) + 1);
  }, [type]);
  return (
    <div data-testid={`content-${type}`}>
      <input aria-label={`note-${type}`} value={text} onChange={(event) => setText(event.target.value)} />
      {/* a hash link: the test environment does not implement leaving the page */}
      <a href={`#somewhere-${type}`}>link-{type}</a>
    </div>
  );
}

function Harness({
  initial = defaultOverviewLayout(),
  editing = true,
  wide = true,
  onRemove = () => undefined,
}: {
  initial?: OverviewLayout;
  editing?: boolean;
  wide?: boolean;
  onRemove?: (type: OverviewModuleType) => void;
}) {
  const [layout, setLayout] = useState(initial);
  return (
    <OverviewModuleGrid
      modules={layout.modules}
      editing={editing}
      wide={wide}
      renderModule={(entry: OverviewModuleEntry) => <Content type={entry.type} />}
      onChange={(update) => setLayout((current) => update(current))}
      onRemove={(type) => {
        onRemove(type);
        setLayout((current) => ({ modules: current.modules.filter((entry) => entry.type !== type) }));
      }}
    />
  );
}

/** Stands for an editor with unsaved work somewhere on the page. */
function Unsaved() {
  useUnsavedChanges(true);
  return null;
}

const order = () => screen.getAllByTestId("overview-module").map((slot) => slot.getAttribute("data-module"));
const slotOf = (type: OverviewModuleType) =>
  screen.getAllByTestId("overview-module").find((slot) => slot.getAttribute("data-module") === type)!;

describe("OverviewModuleGrid (#2224)", () => {
  it("wide screen: the list and the chart in the main column, state and deviations in the side column", () => {
    render(<Harness editing={false} />);
    const bands = screen.getAllByTestId("overview-band");
    expect(bands.map((band) => band.getAttribute("data-band"))).toEqual(["split", "full", "row"]);
    const main = within(bands[0]!).getByTestId("overview-main-column");
    const side = within(bands[0]!).getByTestId("overview-side-column");
    expect(
      within(main)
        .getAllByTestId("overview-module")
        .map((slot) => slot.getAttribute("data-module")),
    ).toEqual(["sensors", "history"]);
    expect(
      within(side)
        .getAllByTestId("overview-module")
        .map((slot) => slot.getAttribute("data-module")),
    ).toEqual(["telemetry", "attention", "infrastructure"]);
    // view mode: no editor controls on the cards
    expect(screen.queryAllByTestId("overview-module-editor")).toHaveLength(0);
    // each module's content sits inside its own place
    expect(within(slotOf("history")).getByTestId("content-history")).toBeInTheDocument();
  });

  it("phone: one column in list order, the same order the focus follows", () => {
    render(<Harness editing={false} wide={false} />);
    expect(screen.queryAllByTestId("overview-band")).toHaveLength(0);
    expect(order()).toEqual(defaultOverviewLayout().modules.map((entry) => entry.type));
  });

  it("moving the chart keeps the list where it is and does not mount anything again", () => {
    mounts.clear();
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("note-history"), { target: { value: "6 годин" } });
    fireEvent.click(screen.getByRole("button", { name: "Вище: «Історія температур»" }));
    const main = screen.getAllByTestId("overview-main-column")[0]!;
    expect(
      within(main)
        .getAllByTestId("overview-module")
        .map((slot) => slot.getAttribute("data-module")),
    ).toEqual(["history", "sensors"]);
    // across the band border, to another size and back: the content element is the same one
    fireEvent.click(screen.getByRole("button", { name: "Нижче: «Історія температур»" }));
    fireEvent.click(screen.getByRole("button", { name: "Нижче: «Історія температур»" }));
    fireEvent.change(screen.getByLabelText("Розмір модуля «Історія температур»"), {
      target: { value: "full" },
    });
    expect(slotOf("history").getAttribute("data-size")).toBe("full");
    expect(within(slotOf("history")).getByTestId("content-history")).toBeInTheDocument();
    expect(screen.getByLabelText("note-history")).toHaveValue("6 годин");
    for (const type of defaultOverviewLayout().modules.map((entry) => entry.type)) {
      expect(mounts.get(type)).toBe(1);
    }
  });

  it("the focus stays on the module that was moved, and the move is announced", () => {
    render(<Harness />);
    const down = screen.getByRole("button", { name: "Нижче: «Стан телеметрії»" });
    down.focus();
    fireEvent.click(down);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Нижче: «Стан телеметрії»" }));
    expect(screen.getByTestId("overview-layout-announcement")).toHaveTextContent(
      "«Стан телеметрії»: переміщено нижче.",
    );
    // at the end of its way the button is disabled: the focus goes to the handle of the same module
    fireEvent.click(screen.getByRole("button", { name: "Нижче: «Стан телеметрії»" }));
    fireEvent.click(screen.getByRole("button", { name: "Нижче: «Стан телеметрії»" }));
    const last = screen.getByRole("button", { name: "Нижче: «Стан телеметрії»" });
    if ((last as HTMLButtonElement).disabled) {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Перемістити модуль «Стан телеметрії»" }),
      );
    }
  });

  it("the handle moves with the arrow keys, without dragging", () => {
    render(<Harness wide={false} />);
    const handle = screen.getByRole("button", { name: "Перемістити модуль «Стан телеметрії»" });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(order().slice(0, 2)).toEqual(["sensors", "telemetry"]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Перемістити модуль «Стан телеметрії»" }), {
      key: "ArrowUp",
    });
    expect(order().slice(0, 2)).toEqual(["telemetry", "sensors"]);
    // the first card cannot go higher
    expect(screen.getByRole("button", { name: "Вище: «Стан телеметрії»" })).toBeDisabled();
  });

  it("size: only what the type allows; settings only where the type has them", () => {
    render(<Harness />);
    const listSizes = within(screen.getByLabelText("Розмір модуля «Вітрини й датчики»")).getAllByRole(
      "option",
    );
    expect(listSizes.map((option) => (option as HTMLOptionElement).value)).toEqual(["two_thirds", "full"]);
    expect(screen.queryByRole("button", { name: "Налаштування модуля «Вітрини й датчики»" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Налаштування модуля «Історія температур»" }));
    const settings = screen.getByTestId("overview-module-settings");
    fireEvent.change(within(settings).getByLabelText("Початковий період графіка"), {
      target: { value: "7d" },
    });
    expect(within(settings).getByLabelText("Початковий період графіка")).toHaveValue("7d");

    fireEvent.click(screen.getByRole("button", { name: "Налаштування модуля «Потребує уваги»" }));
    fireEvent.change(screen.getByLabelText("Карток відхилень до «Показати всі»"), { target: { value: "8" } });
    expect(screen.getByLabelText("Карток відхилень до «Показати всі»")).toHaveValue("8");
  });

  it("the keyboard focus inside a module survives the move of the module to another projection", () => {
    const { rerender } = render(<Harness editing={false} />);
    const note = screen.getByLabelText("note-sensors");
    note.focus();
    expect(document.activeElement).toBe(note);
    // the window becomes narrow: every module is moved into the one-column list
    rerender(<Harness editing={false} wide={false} />);
    expect(screen.getByLabelText("note-sensors")).toBe(note);
    expect(document.activeElement).toBe(note);
    rerender(<Harness editing={false} />);
    expect(document.activeElement).toBe(note);
  });

  it("the focus survives the move in a browser that blurs a control before taking it out of the page", () => {
    // Chromium blurs the focused control while it is still in the page, as if the operator had left it; the
    // memory of the focused control that the grid keeps is cleared by that blur.
    const removeChild = Reflect.get(Node.prototype, "removeChild") as (this: Node, child: Node) => Node;
    const likeChromium = vi.spyOn(Node.prototype, "removeChild").mockImplementation(function (
      this: Node,
      child: Node,
    ) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && child.contains(active)) active.blur();
      return removeChild.call(this, child);
    } as typeof Node.prototype.removeChild);
    try {
      const { rerender } = render(<Harness editing={false} />);
      const note = screen.getByLabelText("note-sensors");
      note.focus();
      rerender(<Harness editing={false} wide={false} />);
      expect(screen.getByLabelText("note-sensors")).toBe(note);
      expect(document.activeElement).toBe(note);
      rerender(<Harness editing={false} />);
      expect(document.activeElement).toBe(note);
    } finally {
      likeChromium.mockRestore();
    }
  });

  it("a control the operator left is not focused again by a later move", () => {
    const { rerender } = render(<Harness editing={false} />);
    const note = screen.getByLabelText("note-sensors");
    note.focus();
    note.blur();
    expect(document.activeElement).toBe(document.body);
    rerender(<Harness editing={false} wide={false} />);
    expect(document.activeElement).toBe(document.body);
  });

  it("a link inside a module asks before it leaves with unsaved work, and leaves freely without it", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { rerender } = render(<Harness />);
    // nothing unsaved: the click is not stopped and nothing is asked
    expect(fireEvent.click(screen.getByText("link-sensors"))).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    rerender(
      <>
        <Unsaved />
        <Harness />
      </>,
    );
    // unsaved work and the user refuses: the click does not navigate
    expect(fireEvent.click(screen.getByText("link-sensors"))).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    expect(fireEvent.click(screen.getByText("link-sensors"))).toBe(true);
    confirm.mockRestore();
  });

  it("leaving the edit state closes an open settings panel", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Налаштування модуля «Історія температур»" }));
    expect(screen.getByTestId("overview-module-settings")).toBeInTheDocument();
    rerender(<Harness editing={false} />);
    expect(screen.queryByTestId("overview-module-settings")).toBeNull();
    rerender(<Harness />);
    // the next edit starts clean: one press opens the settings again
    expect(screen.queryByTestId("overview-module-settings")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Налаштування модуля «Історія температур»" }));
    expect(screen.getByTestId("overview-module-settings")).toBeInTheDocument();
  });

  it("remove takes the card away and leaves the others", () => {
    const onRemove = vi.fn();
    render(<Harness onRemove={onRemove} />);
    fireEvent.click(screen.getByRole("button", { name: "Прибрати з Огляду: «Вітрини й датчики»" }));
    expect(onRemove).toHaveBeenCalledWith("sensors");
    expect(order()).not.toContain("sensors");
    expect(screen.queryByTestId("content-sensors")).toBeNull();
    expect(order()).toHaveLength(defaultOverviewLayout().modules.length - 1);
  });

  it("every control of the edit state has a name and a touch target of 44 px", () => {
    render(<Harness />);
    const editor = within(slotOf("history")).getByTestId("overview-module-editor");
    const buttons = within(editor).getAllByRole("button");
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    for (const button of buttons) {
      expect(button).toHaveAccessibleName();
      expect(button.className).toContain("h-11");
      expect(button.className).toContain("w-11");
    }
  });
});
