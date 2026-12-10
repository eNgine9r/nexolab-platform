import { describe, expect, it } from "vitest";

import {
  addOverviewModule,
  canMoveOverviewModule,
  defaultOverviewLayout,
  moveOverviewModule,
  normalizeOverviewModules,
  OVERVIEW_MODULE_CATALOG,
  OVERVIEW_MODULE_TYPES,
  overviewBands,
  overviewColumnsReadingOrder,
  overviewLayoutsEqual,
  parseOverviewLayoutRecord,
  placeOverviewModule,
  removeOverviewModule,
  resizeOverviewModule,
  serializeOverviewLayoutRecord,
  setOverviewModuleSettings,
  visibleOverviewModules,
  type OverviewLayout,
  type OverviewModuleType,
} from "./overview-layout";

const types = (layout: OverviewLayout) => layout.modules.map((entry) => entry.type);
const sizeOf = (layout: OverviewLayout, type: OverviewModuleType) =>
  layout.modules.find((entry) => entry.type === type)?.size;

describe("overview layout (#2224)", () => {
  it("default layout: every type once, the stream state first for the phone", () => {
    const layout = defaultOverviewLayout();
    expect([...types(layout)].sort()).toEqual([...OVERVIEW_MODULE_TYPES].sort());
    expect(types(layout).slice(0, 3)).toEqual(["telemetry", "sensors", "history"]);
    for (const entry of layout.modules) {
      expect(OVERVIEW_MODULE_CATALOG[entry.type].sizes.includes(entry.size)).toBe(true);
    }
  });

  it("default layout on a wide screen: list and chart in the main column, state and deviations beside them", () => {
    const bands = overviewBands(defaultOverviewLayout().modules);
    expect(bands.map((band) => band.kind)).toEqual(["split", "full", "row"]);
    const first = bands[0]!;
    expect(first.kind === "split" ? first.main.map((entry) => entry.type) : null).toEqual([
      "sensors",
      "history",
    ]);
    expect(first.kind === "split" ? first.side.map((entry) => entry.type) : null).toEqual([
      "telemetry",
      "attention",
      "infrastructure",
    ]);
    expect(bands[1]!.kind === "full" ? bands[1]!.modules[0].type : null).toBe("summary");
    expect(bands[2]!.kind === "row" ? bands[2]!.modules.map((entry) => entry.type) : null).toEqual([
      "sessions",
      "layouts",
      "cameras",
    ]);
  });

  it("bands: only two-thirds modules take the whole width; nothing overlaps or is lost", () => {
    const layout: OverviewLayout = {
      modules: [
        { type: "sensors", size: "two_thirds", settings: {} },
        { type: "history", size: "two_thirds", settings: {} },
        { type: "summary", size: "full", settings: {} },
        { type: "telemetry", size: "third", settings: {} },
      ],
    };
    const bands = overviewBands(layout.modules);
    expect(bands.map((band) => band.kind)).toEqual(["stack", "full", "row"]);
    expect(overviewColumnsReadingOrder(layout.modules)).toEqual([
      "sensors",
      "history",
      "summary",
      "telemetry",
    ]);
    expect(overviewBands([])).toEqual([]);
  });

  it("the chart moves independently of the list", () => {
    const layout = defaultOverviewLayout();
    const up = moveOverviewModule(layout, "history", "up", "columns");
    const bands = overviewBands(up.modules);
    expect(bands[0]!.kind === "split" ? bands[0]!.main.map((entry) => entry.type) : null).toEqual([
      "history",
      "sensors",
    ]);
    // the side column is untouched
    expect(bands[0]!.kind === "split" ? bands[0]!.side.map((entry) => entry.type) : null).toEqual([
      "telemetry",
      "attention",
      "infrastructure",
    ]);
    expect(types(up).length).toBe(types(layout).length);
  });

  it("«Вище» / «Нижче» stay inside the column and then cross the band border", () => {
    const layout = defaultOverviewLayout();
    // the first card of the main column has nothing above it in its column and no band above
    expect(canMoveOverviewModule(layout, "sensors", "up", "columns")).toBe(false);
    // the last card of the main column goes below the whole-row «Зведення»
    const down = moveOverviewModule(layout, "history", "down", "columns");
    expect(types(down).indexOf("history")).toBeGreaterThan(types(down).indexOf("summary"));
    const bands = overviewBands(down.modules);
    expect(bands.map((band) => band.kind)).toEqual(["split", "full", "split"]);
    // and back
    const back = moveOverviewModule(down, "history", "up", "columns");
    expect(overviewColumnsReadingOrder(back.modules).indexOf("history")).toBeLessThan(
      overviewColumnsReadingOrder(back.modules).indexOf("summary"),
    );
  });

  it("a whole-row module jumps over the band next to it", () => {
    const layout = defaultOverviewLayout();
    const up = moveOverviewModule(layout, "summary", "up", "columns");
    expect(types(up)[0]).toBe("summary");
    expect(canMoveOverviewModule(up, "summary", "up", "columns")).toBe(false);
    const down = moveOverviewModule(layout, "summary", "down", "columns");
    expect(types(down)[types(down).length - 1]).toBe("summary");
    expect(canMoveOverviewModule(down, "summary", "down", "columns")).toBe(false);
  });

  it("on a phone the move is one position of the list", () => {
    const layout = defaultOverviewLayout();
    expect(canMoveOverviewModule(layout, "telemetry", "up", "list")).toBe(false);
    const down = moveOverviewModule(layout, "telemetry", "down", "list");
    expect(types(down).slice(0, 2)).toEqual(["sensors", "telemetry"]);
    expect(types(moveOverviewModule(down, "telemetry", "up", "list"))).toEqual(types(layout));
  });

  it("every move keeps every module exactly once", () => {
    let layout = defaultOverviewLayout();
    for (const type of OVERVIEW_MODULE_TYPES) {
      for (const direction of ["up", "down", "down", "up"] as const) {
        for (const projection of ["columns", "list"] as const) {
          layout = moveOverviewModule(layout, type, direction, projection);
          expect([...types(layout)].sort()).toEqual([...OVERVIEW_MODULE_TYPES].sort());
        }
      }
    }
  });

  it("resize: only the sizes the type allows", () => {
    const layout = defaultOverviewLayout();
    expect(sizeOf(resizeOverviewModule(layout, "history", "full"), "history")).toBe("full");
    // the list needs width: a third is refused and the same object comes back
    expect(resizeOverviewModule(layout, "sensors", "third")).toBe(layout);
    expect(resizeOverviewModule(layout, "history", "two_thirds")).toBe(layout);
  });

  it("remove and add again: one instance, default size, no other module touched", () => {
    const layout = defaultOverviewLayout();
    const removed = removeOverviewModule(layout, "sensors");
    expect(types(removed)).not.toContain("sensors");
    expect(types(removed).length).toBe(types(layout).length - 1);
    const added = addOverviewModule(removed, "sensors");
    expect(types(added).filter((type) => type === "sensors")).toHaveLength(1);
    expect(types(added)[types(added).length - 1]).toBe("sensors");
    expect(addOverviewModule(added, "sensors")).toBe(added);
    expect(removeOverviewModule(removed, "sensors")).toBe(removed);
  });

  it("a drop takes the target's column when the type allows it", () => {
    const layout = defaultOverviewLayout();
    const placed = placeOverviewModule(layout, "sessions", "sensors", "before");
    expect(sizeOf(placed, "sessions")).toBe("two_thirds");
    expect(types(placed).indexOf("sessions")).toBe(types(placed).indexOf("sensors") - 1);
    // the list cannot be a third: it keeps its size and still lands next to the target in the list
    const list = placeOverviewModule(layout, "sensors", "attention", "after");
    expect(sizeOf(list, "sensors")).toBe("two_thirds");
    expect(types(list).indexOf("sensors")).toBe(types(list).indexOf("attention") + 1);
    // next to a whole-row module the size is kept
    expect(sizeOf(placeOverviewModule(layout, "telemetry", "summary", "after"), "telemetry")).toBe("third");
    expect(placeOverviewModule(layout, "sensors", "sensors", "before")).toBe(layout);
  });

  it("settings: only the keys and values the type supports", () => {
    const layout = defaultOverviewLayout();
    const history = setOverviewModuleSettings(layout, "history", { defaultRange: "6h", deviationLimit: 8 });
    expect(history.modules.find((entry) => entry.type === "history")?.settings).toEqual({
      defaultRange: "6h",
    });
    const attention = setOverviewModuleSettings(layout, "attention", { deviationLimit: 6 });
    expect(attention.modules.find((entry) => entry.type === "attention")?.settings).toEqual({
      deviationLimit: 6,
    });
    const wrong = setOverviewModuleSettings(layout, "attention", { deviationLimit: 500 });
    expect(wrong.modules.find((entry) => entry.type === "attention")?.settings).toEqual({});
  });

  it("normalisation: unknown type, duplicate, forbidden size and foreign settings", () => {
    const { modules, repaired } = normalizeOverviewModules([
      { type: "history", size: "third", settings: { defaultRange: "7d", secret: "x" } },
      { type: "history", size: "full" },
      { type: "admin-console", size: "full" },
      "sensors",
      { type: "attention", size: "third", settings: { deviationLimit: 2 } },
    ]);
    expect(repaired).toBe(true);
    expect(modules).toEqual([
      { type: "history", size: "two_thirds", settings: { defaultRange: "7d" } },
      { type: "attention", size: "third", settings: { deviationLimit: 2 } },
    ]);
    expect(normalizeOverviewModules(defaultOverviewLayout().modules).repaired).toBe(false);
  });

  it("stored record: round trip, an explicitly saved empty layout, broken and foreign records", () => {
    const layout = resizeOverviewModule(defaultOverviewLayout(), "history", "full");
    const raw = serializeOverviewLayoutRecord(layout, 3, "2026-12-10T10:00:00.000Z");
    const parsed = parseOverviewLayoutRecord(raw);
    expect(parsed.status).toBe("ok");
    expect(parsed.revision).toBe(3);
    expect(parsed.savedAt).toBe("2026-12-10T10:00:00.000Z");
    expect(overviewLayoutsEqual(parsed.layout, layout)).toBe(true);

    const empty = parseOverviewLayoutRecord(serializeOverviewLayoutRecord({ modules: [] }, 1, "t"));
    expect(empty.status).toBe("ok");
    expect(empty.layout.modules).toEqual([]);

    expect(parseOverviewLayoutRecord(null).status).toBe("missing");
    for (const broken of ["{", "null", "[]", '"text"', '{"version":1}', '{"version":1,"modules":"all"}']) {
      const result = parseOverviewLayoutRecord(broken);
      expect(result.status).toBe("unusable");
      expect(overviewLayoutsEqual(result.layout, defaultOverviewLayout())).toBe(true);
      expect(result.revision).toBe(0);
    }
    // entries were listed and none is usable: not «an empty layout the user saved»
    expect(
      parseOverviewLayoutRecord('{"version":1,"revision":2,"modules":[{"type":"gone","size":"full"}]}')
        .status,
    ).toBe("unusable");
  });

  it("stored record: an old version and a partly valid record keep what is valid", () => {
    const old = parseOverviewLayoutRecord(
      JSON.stringify({
        version: 0,
        revision: 4,
        modules: [
          { type: "sensors", size: "full", settings: {} },
          { type: "retired-module", size: "third" },
          { type: "telemetry", size: "huge" },
        ],
      }),
    );
    expect(old.status).toBe("repaired");
    expect(old.revision).toBe(4);
    expect(old.layout.modules).toEqual([
      { type: "sensors", size: "full", settings: {} },
      { type: "telemetry", size: "third", settings: {} },
    ]);
  });

  it("a type written by hand does not show a module the user may not see", () => {
    const layout = defaultOverviewLayout();
    const available = new Set<OverviewModuleType>(["sensors", "history", "telemetry", "summary"]);
    expect(visibleOverviewModules(layout, available).map((entry) => entry.type)).toEqual([
      "telemetry",
      "sensors",
      "history",
      "summary",
    ]);
    const forged = { modules: [...layout.modules, { type: "admin", size: "full", settings: {} }] };
    expect(
      visibleOverviewModules(forged as unknown as OverviewLayout, available).map((entry) => entry.type),
    ).toEqual(["telemetry", "sensors", "history", "summary"]);
  });
});
