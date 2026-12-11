import { describe, expect, it } from "vitest";

import {
  DEFAULT_LAYOUT_DISPLAY,
  clampMarkerSize,
  effectiveMarkerSize,
  isValidMarkerSize,
  layoutDisplayEqual,
  layoutDisplayPayload,
  parseLayoutDisplay,
  pruneMarkerSizeOverrides,
  readViewerMarkerSize,
  subscribeViewerMarkerSize,
  withMarkerSizeOverride,
  writeViewerMarkerSize,
} from "./marker-size";

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  };
}

describe("marker size (#2274, SL-02)", () => {
  it("allows 50–150 % in steps of 5 %", () => {
    for (const size of [50, 55, 75, 100, 125, 145, 150]) expect(isValidMarkerSize(size)).toBe(true);
    for (const size of [45, 49, 51, 99, 151, 155, 100.5, Number.NaN])
      expect(isValidMarkerSize(size)).toBe(false);
    expect(isValidMarkerSize("100")).toBe(false);
  });

  it("brings any number to the nearest allowed size", () => {
    expect(clampMarkerSize(10)).toBe(50);
    expect(clampMarkerSize(500)).toBe(150);
    expect(clampMarkerSize(77)).toBe(75);
    expect(clampMarkerSize(78)).toBe(80);
    expect(clampMarkerSize(Number.NaN)).toBe(100);
  });

  it("reads an old scheme or a damaged value as the defaults", () => {
    expect(parseLayoutDisplay(undefined)).toEqual(DEFAULT_LAYOUT_DISPLAY);
    expect(parseLayoutDisplay(null)).toEqual(DEFAULT_LAYOUT_DISPLAY);
    expect(parseLayoutDisplay({ marker_size_percent: 7 }).markerSizePercent).toBe(100);
    expect(
      parseLayoutDisplay({
        marker_mode: "compact",
        marker_size_percent: 85,
        marker_size_overrides: { "sensor-1": 120, "sensor-2": 13, " ": 100 },
      }),
    ).toEqual({ markerMode: "compact", markerSizePercent: 85, markerSizeOverrides: { "sensor-1": 120 } });
  });

  it("writes the API shape and compares settings by value", () => {
    const settings = {
      markerMode: "compact" as const,
      markerSizePercent: 70,
      markerSizeOverrides: { a: 110 },
    };
    expect(layoutDisplayPayload(settings)).toEqual({
      marker_mode: "compact",
      marker_size_percent: 70,
      marker_size_overrides: { a: 110 },
    });
    expect(layoutDisplayEqual(settings, { ...settings, markerSizeOverrides: { a: 110 } })).toBe(true);
    expect(layoutDisplayEqual(settings, { ...settings, markerSizePercent: 75 })).toBe(false);
    expect(layoutDisplayEqual(settings, { ...settings, markerSizeOverrides: {} })).toBe(false);
  });

  it("draws a marker at its own size when it has one, otherwise at the shown size", () => {
    expect(effectiveMarkerSize("a", 80)).toBe(80);
    expect(effectiveMarkerSize("a", 80, { a: 120 })).toBe(120);
    expect(effectiveMarkerSize("b", 80, { a: 120 })).toBe(80);
  });

  it("keeps a viewer's own size per scheme in their browser only, and survives blocked storage", () => {
    const storage = memoryStorage();
    expect(readViewerMarkerSize("cab-1", storage)).toBeNull();
    writeViewerMarkerSize("cab-1", 130, storage);
    expect(readViewerMarkerSize("cab-1", storage)).toBe(130);
    expect(readViewerMarkerSize("cab-2", storage)).toBeNull();
    writeViewerMarkerSize("cab-1", null, storage);
    expect(readViewerMarkerSize("cab-1", storage)).toBeNull();
    storage.setItem("nexolab:scheme-marker-size:cab-3", "999");
    expect(readViewerMarkerSize("cab-3", storage)).toBeNull();

    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    } as unknown as Storage;
    expect(readViewerMarkerSize("cab-9", blocked)).toBeNull();
    // blocked storage: nothing throws, and the size is kept for this page only
    expect(() => writeViewerMarkerSize("cab-9", 120, blocked)).not.toThrow();
    expect(readViewerMarkerSize("cab-9", blocked)).toBe(120);
    expect(readViewerMarkerSize("cab-9", null)).toBe(120);
    writeViewerMarkerSize("cab-9", null, null);
    expect(readViewerMarkerSize("cab-9", null)).toBeNull();
  });

  it("keeps a size the storage refuses to write although it still reads (quota exhausted)", () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("QuotaExceededError");
      },
    } as unknown as Storage;
    writeViewerMarkerSize("cab-q", 130, full);
    expect(readViewerMarkerSize("cab-q", full)).toBe(130);
    // a reset is kept the same way
    writeViewerMarkerSize("cab-q", null, full);
    expect(readViewerMarkerSize("cab-q", full)).toBeNull();
    // once a write succeeds, the storage is the source again
    const working = memoryStorage();
    writeViewerMarkerSize("cab-q", 70, working);
    expect(readViewerMarkerSize("cab-q", working)).toBe(70);
  });

  it("tells subscribers about a change and stops after unsubscribing", () => {
    const storage = memoryStorage();
    let calls = 0;
    const unsubscribe = subscribeViewerMarkerSize(() => {
      calls += 1;
    });
    writeViewerMarkerSize("cab-1", 90, storage);
    expect(calls).toBe(1);
    unsubscribe();
    writeViewerMarkerSize("cab-1", 95, storage);
    expect(calls).toBe(1);
  });

  it("sets, clears and prunes a marker's own size without touching the scheme size (SL-03)", () => {
    const base = { ...DEFAULT_LAYOUT_DISPLAY, markerSizePercent: 80 };
    const own = withMarkerSizeOverride(base, "a", 133);
    expect(own).toEqual({ ...base, markerSizeOverrides: { a: 135 } });
    expect(base.markerSizeOverrides).toEqual({});
    const two = withMarkerSizeOverride(own, "b", 60);
    expect(withMarkerSizeOverride(two, "a", null).markerSizeOverrides).toEqual({ b: 60 });
    expect(pruneMarkerSizeOverrides(two, ["b", "c"]).markerSizeOverrides).toEqual({ b: 60 });
    expect(pruneMarkerSizeOverrides(two, ["a", "b"])).toBe(two);
  });
});
