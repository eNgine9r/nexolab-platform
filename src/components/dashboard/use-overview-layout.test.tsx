import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  defaultOverviewLayout,
  moveOverviewModule,
  OVERVIEW_MODULE_TYPES,
  parseOverviewLayoutRecord,
  resizeOverviewModule,
  serializeOverviewLayoutRecord,
  setOverviewModuleSettings,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";
import {
  overviewLayoutStorageKey,
  type OverviewLayoutIdentity,
} from "@/features/dashboard/overview-layout-storage";

import { useOverviewLayout } from "./use-overview-layout";

const ALL = new Set<OverviewModuleType>(OVERVIEW_MODULE_TYPES);
const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "22222222-2222-2222-2222-222222222222";

const live = (organizationId: string | null, identityId: string | null): OverviewLayoutIdentity => ({
  mode: "live",
  organizationId,
  identityId,
});
const keyOf = (organizationId: string, identityId: string) =>
  overviewLayoutStorageKey(live(organizationId, identityId))!;
const types = (modules: readonly { type: OverviewModuleType }[]) => modules.map((entry) => entry.type);

function setup(
  identity: OverviewLayoutIdentity = live(ORG_A, "user-1"),
  available: ReadonlySet<OverviewModuleType> = ALL,
) {
  return renderHook(
    (props: { identity: OverviewLayoutIdentity; available: ReadonlySet<OverviewModuleType> }) =>
      useOverviewLayout(props),
    { initialProps: { identity, available } },
  );
}

describe("useOverviewLayout (#2224)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("first visit: the default layout in view mode, nothing written", () => {
    const { result } = setup();
    expect(result.current.ready).toBe(true);
    expect(result.current.editing).toBe(false);
    expect(result.current.recordStatus).toBe("missing");
    expect(types(result.current.modules)).toEqual(types(defaultOverviewLayout().modules));
    expect(window.localStorage.length).toBe(0);
  });

  it("live mode waits for the confirmed session and organisation", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem");
    const { result, rerender } = setup(live(null, null));
    expect(result.current.ready).toBe(false);
    expect(result.current.modules).toEqual([]);
    act(() => result.current.startEditing());
    expect(result.current.editing).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    rerender({ identity: live(ORG_A, "user-1"), available: ALL });
    expect(result.current.ready).toBe(true);
    expect(result.current.modules.length).toBe(OVERVIEW_MODULE_TYPES.length);
  });

  it("a draft is previewed, cancelled without a trace, then saved and kept after a reload", () => {
    const { result, unmount } = setup();
    act(() => result.current.startEditing());
    act(() => result.current.change((layout) => moveOverviewModule(layout, "history", "up", "columns")));
    act(() => result.current.change((layout) => resizeOverviewModule(layout, "history", "full")));
    expect(result.current.dirty).toBe(true);
    expect(result.current.modules.find((entry) => entry.type === "history")?.size).toBe("full");
    // settings that drive data come from the saved layout, never from the draft
    expect(result.current.savedModules.find((entry) => entry.type === "history")?.size).toBe("two_thirds");

    act(() => result.current.cancel());
    expect(result.current.editing).toBe(false);
    expect(types(result.current.modules)).toEqual(types(defaultOverviewLayout().modules));
    expect(window.localStorage.length).toBe(0);

    act(() => result.current.startEditing());
    act(() => result.current.change((layout) => resizeOverviewModule(layout, "history", "full")));
    act(() =>
      result.current.change((layout) => setOverviewModuleSettings(layout, "history", { defaultRange: "6h" })),
    );
    let saved = false;
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(true);
    expect(result.current.editing).toBe(false);
    expect(result.current.dirty).toBe(false);
    unmount();

    const again = setup();
    expect(again.result.current.recordStatus).toBe("ok");
    const history = again.result.current.modules.find((entry) => entry.type === "history");
    expect(history?.size).toBe("full");
    expect(history?.settings).toEqual({ defaultRange: "6h" });
  });

  it("two users and two organisations in one browser keep separate layouts", () => {
    const first = setup(live(ORG_A, "user-1"));
    act(() => first.result.current.startEditing());
    act(() => first.result.current.remove("sessions"));
    act(() => {
      first.result.current.save();
    });
    expect(types(first.result.current.modules)).not.toContain("sessions");

    expect(types(setup(live(ORG_A, "user-2")).result.current.modules)).toContain("sessions");
    expect(types(setup(live(ORG_B, "user-1")).result.current.modules)).toContain("sessions");
    expect(
      types(setup({ mode: "demo", organizationId: null, identityId: null }).result.current.modules),
    ).toContain("sessions");

    // the same hook follows a change of account: the other profile's layout, and no draft carried over
    act(() => first.result.current.startEditing());
    first.rerender({ identity: live(ORG_A, "user-2"), available: ALL });
    expect(first.result.current.editing).toBe(false);
    expect(types(first.result.current.modules)).toContain("sessions");
  });

  it("a draft dropped by a change of organisation does not come back with the organisation", () => {
    const { result, rerender } = setup(live(ORG_A, "user-1"));
    act(() => result.current.startEditing());
    act(() => result.current.remove("sessions"));
    expect(result.current.dirty).toBe(true);
    rerender({ identity: live(ORG_B, "user-1"), available: ALL });
    expect(result.current.editing).toBe(false);
    rerender({ identity: live(ORG_A, "user-1"), available: ALL });
    expect(result.current.editing).toBe(false);
    expect(result.current.dirty).toBe(false);
    expect(types(result.current.modules)).toContain("sessions");
  });

  it("a restricted role: closed modules are not shown, even when the record names them", () => {
    const restricted = new Set<OverviewModuleType>(["sensors", "history", "telemetry", "summary"]);
    window.localStorage.setItem(
      keyOf(ORG_A, "user-1"),
      JSON.stringify({
        version: 1,
        revision: 1,
        savedAt: "t",
        modules: [
          { type: "attention", size: "third", settings: {} },
          { type: "admin-console", size: "full", settings: {} },
          { type: "sensors", size: "full", settings: {} },
        ],
      }),
    );
    const { result } = setup(live(ORG_A, "user-1"), restricted);
    expect(types(result.current.modules)).toEqual(["sensors"]);
    // saving does not write the closed module back
    act(() => result.current.startEditing());
    act(() => result.current.change((layout) => resizeOverviewModule(layout, "sensors", "two_thirds")));
    act(() => {
      result.current.save();
    });
    const stored = parseOverviewLayoutRecord(window.localStorage.getItem(keyOf(ORG_A, "user-1")));
    expect(types(stored.layout.modules)).toEqual(["sensors"]);
  });

  it("remove, undo before saving, and an explicitly saved empty layout", () => {
    const { result } = setup();
    act(() => result.current.startEditing());
    act(() => result.current.remove("sensors"));
    expect(result.current.removed?.type).toBe("sensors");
    expect(types(result.current.modules)).not.toContain("sensors");
    act(() => result.current.undoRemove());
    expect(result.current.removed).toBeNull();
    expect(types(result.current.modules)).toEqual(types(defaultOverviewLayout().modules));

    for (const type of OVERVIEW_MODULE_TYPES) act(() => result.current.remove(type));
    expect(result.current.modules).toEqual([]);
    act(() => {
      result.current.save();
    });
    expect(result.current.modules).toEqual([]);
    expect(setup().result.current.modules).toEqual([]);
    expect(setup().result.current.recordStatus).toBe("ok");
  });

  it("the default layout is a draft until it is saved", () => {
    const first = setup();
    act(() => first.result.current.startEditing());
    act(() => first.result.current.remove("cameras"));
    act(() => {
      first.result.current.save();
    });

    act(() => first.result.current.restoreDefault());
    expect(first.result.current.editing).toBe(true);
    expect(first.result.current.defaultPreview).toBe(true);
    expect(types(first.result.current.modules)).toContain("cameras");
    // not applied yet
    expect(types(first.result.current.savedModules)).not.toContain("cameras");
    act(() => first.result.current.cancel());
    expect(types(first.result.current.modules)).not.toContain("cameras");

    act(() => first.result.current.restoreDefault());
    act(() => {
      first.result.current.save();
    });
    expect(types(first.result.current.modules)).toEqual(types(defaultOverviewLayout().modules));
  });

  it("a change saved in another tab is picked up in view mode", () => {
    const { result } = setup();
    const other = resizeOverviewModule(defaultOverviewLayout(), "history", "full");
    act(() => {
      window.localStorage.setItem(keyOf(ORG_A, "user-1"), serializeOverviewLayoutRecord(other, 1, "t"));
      window.dispatchEvent(new StorageEvent("storage", { key: keyOf(ORG_A, "user-1") }));
    });
    expect(result.current.modules.find((entry) => entry.type === "history")?.size).toBe("full");
  });

  it("a newer revision saved while editing: the draft is kept and nothing is overwritten without a choice", () => {
    const { result } = setup();
    act(() => result.current.startEditing());
    act(() => result.current.remove("sessions"));
    const other = resizeOverviewModule(defaultOverviewLayout(), "history", "full");
    act(() => {
      window.localStorage.setItem(keyOf(ORG_A, "user-1"), serializeOverviewLayoutRecord(other, 1, "t"));
      window.dispatchEvent(new StorageEvent("storage", { key: keyOf(ORG_A, "user-1") }));
    });
    expect(result.current.conflict).toBe(true);
    expect(types(result.current.modules)).not.toContain("sessions");
    let saved = true;
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(false);
    expect(result.current.editing).toBe(true);
    const untouched = parseOverviewLayoutRecord(window.localStorage.getItem(keyOf(ORG_A, "user-1")));
    expect(untouched.revision).toBe(1);
    expect(types(untouched.layout.modules)).toContain("sessions");

    act(() => {
      saved = result.current.save({ overwrite: true });
    });
    expect(saved).toBe(true);
    const replaced = parseOverviewLayoutRecord(window.localStorage.getItem(keyOf(ORG_A, "user-1")));
    expect(replaced.revision).toBe(2);
    expect(types(replaced.layout.modules)).not.toContain("sessions");
  });

  it("…or the draft is dropped for the newer layout", () => {
    const { result } = setup();
    act(() => result.current.startEditing());
    act(() => result.current.remove("sessions"));
    const other = resizeOverviewModule(defaultOverviewLayout(), "history", "full");
    act(() => {
      window.localStorage.setItem(keyOf(ORG_A, "user-1"), serializeOverviewLayoutRecord(other, 1, "t"));
      window.dispatchEvent(new StorageEvent("storage", { key: keyOf(ORG_A, "user-1") }));
    });
    act(() => result.current.takeSaved());
    expect(result.current.editing).toBe(false);
    expect(result.current.conflict).toBe(false);
    expect(types(result.current.modules)).toContain("sessions");
    expect(result.current.modules.find((entry) => entry.type === "history")?.size).toBe("full");
  });

  it("a broken record: the page works with the default layout and the next save repairs it", () => {
    window.localStorage.setItem(keyOf(ORG_A, "user-1"), "{broken");
    const { result } = setup();
    expect(result.current.recordStatus).toBe("unusable");
    expect(types(result.current.modules)).toEqual(types(defaultOverviewLayout().modules));
    act(() => result.current.startEditing());
    act(() => result.current.remove("cameras"));
    let saved = false;
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(true);
    expect(result.current.recordStatus).toBe("ok");
    expect(types(result.current.modules)).not.toContain("cameras");
  });

  it("the browser refuses the write: the error is reported and the draft stays for another attempt", () => {
    const { result } = setup();
    act(() => result.current.startEditing());
    act(() => result.current.remove("cameras"));
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    let saved = true;
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(false);
    expect(result.current.saveFailed).toBe(true);
    expect(result.current.editing).toBe(true);
    expect(types(result.current.modules)).not.toContain("cameras");

    setItem.mockRestore();
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(true);
    expect(result.current.saveFailed).toBe(false);
    expect(types(result.current.modules)).not.toContain("cameras");
  });

  it("unreadable storage: view mode still shows the default layout", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const { result } = setup();
    expect(result.current.ready).toBe(true);
    expect(result.current.storageAvailable).toBe(false);
    expect(types(result.current.modules)).toEqual(types(defaultOverviewLayout().modules));
    act(() => result.current.startEditing());
    act(() => result.current.remove("cameras"));
    let saved = true;
    act(() => {
      saved = result.current.save();
    });
    expect(saved).toBe(false);
    expect(result.current.saveFailed).toBe(true);
  });
});
