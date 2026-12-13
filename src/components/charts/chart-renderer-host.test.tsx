import { act, fireEvent, render } from "@testing-library/react";
import { notifySettingsPreferencesChanged } from "@/features/display-time/store";
import {
  createDefaultSettingsPreferences,
  SETTINGS_PREFERENCES_STORAGE_KEY,
} from "@/features/settings/preferences";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createBenchmarkScene } from "@/features/charts/fixtures";
import { chartInspectionTimestamps } from "@/features/charts/inspection";
import type { ChartRendererAdapter } from "@/features/charts/renderer-adapter";

import { ChartRendererHost } from "./chart-renderer-host";

const observerState = { callbacks: [] as ResizeObserverCallback[], disconnects: 0 };

class ResizeObserverMock {
  constructor(callback: ResizeObserverCallback) {
    observerState.callbacks.push(callback);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    observerState.disconnects += 1;
  }
}

function fakeAdapter(): ChartRendererAdapter & {
  initialize: ReturnType<typeof vi.fn<ChartRendererAdapter["initialize"]>>;
  setScene: ReturnType<typeof vi.fn<ChartRendererAdapter["setScene"]>>;
  setSharedCursor: ReturnType<typeof vi.fn<ChartRendererAdapter["setSharedCursor"]>>;
  resize: ReturnType<typeof vi.fn<ChartRendererAdapter["resize"]>>;
  dispose: ReturnType<typeof vi.fn<ChartRendererAdapter["dispose"]>>;
} {
  let disposed = true;
  return {
    initialize: vi.fn<ChartRendererAdapter["initialize"]>(() => {
      disposed = false;
    }),
    setScene: vi.fn<ChartRendererAdapter["setScene"]>(),
    appendLiveTail: vi.fn<ChartRendererAdapter["appendLiveTail"]>(),
    setSharedCursor: vi.fn<ChartRendererAdapter["setSharedCursor"]>(),
    setSharedXDomain: vi.fn<ChartRendererAdapter["setSharedXDomain"]>(),
    resize: vi.fn<ChartRendererAdapter["resize"]>(),
    resetZoom: vi.fn<ChartRendererAdapter["resetZoom"]>(),
    dispose: vi.fn<ChartRendererAdapter["dispose"]>(() => {
      disposed = true;
    }),
    isDisposed: () => disposed,
  };
}

describe("ChartRendererHost", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      SETTINGS_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ ...createDefaultSettingsPreferences(), timeDisplay: "utc" }),
    );
    observerState.callbacks = [];
    observerState.disconnects = 0;
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  });

  it("keeps one renderer instance through scene updates and disposes on true unmount", () => {
    const adapter = fakeAdapter();
    const firstScene = createBenchmarkScene(1);
    const secondScene = createBenchmarkScene(8);
    const view = render(
      <ChartRendererHost adapter={adapter} scene={firstScene} onCursor={vi.fn()} onXDomainChange={vi.fn()} />,
    );
    view.rerender(
      <ChartRendererHost
        adapter={adapter}
        scene={secondScene}
        interactionDomain={firstScene.xDomain}
        onCursor={vi.fn()}
        onXDomainChange={vi.fn()}
      />,
    );

    expect(adapter.initialize).toHaveBeenCalledTimes(1);
    expect(adapter.setScene).toHaveBeenLastCalledWith({
      ...secondScene,
      interactionDomain: firstScene.xDomain,
      displayTimeZone: "UTC",
    });
    const host = view.getByRole("application", { name: "Інтерактивний графік вимірювань" });
    expect(host).toHaveAttribute("data-chart-x-domain-from-ms", String(secondScene.xDomain.fromMs));
    expect(host).toHaveAttribute("data-chart-x-domain-to-ms", String(secondScene.xDomain.toMs));
    expect(observerState.callbacks).toHaveLength(1);
    observerState.callbacks[0]([], {} as ResizeObserver);
    expect(adapter.resize).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(observerState.disconnects).toBe(1);
    expect(adapter.dispose).toHaveBeenCalledTimes(1);
  });
  it("updates timezone without replacing the renderer, data, domain or selected cursor", () => {
    const adapter = fakeAdapter();
    const scene = createBenchmarkScene(1);
    const onCursor = vi.fn();
    const selectedCursor = scene.series[0].segments[0].points[0].timestampMs;
    const view = render(
      <ChartRendererHost
        adapter={adapter}
        scene={scene}
        sharedCursorMs={selectedCursor}
        onCursor={onCursor}
        onXDomainChange={vi.fn()}
      />,
    );
    fireEvent.keyDown(view.getByRole("application"), { key: "Home" });
    const cursor = adapter.setSharedCursor.mock.calls.at(-1)?.[0];
    const actual = new Intl.DateTimeFormat().resolvedOptions();
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      ...actual,
      timeZone: "Europe/Kyiv",
    });
    localStorage.setItem(
      SETTINGS_PREFERENCES_STORAGE_KEY,
      JSON.stringify(createDefaultSettingsPreferences()),
    );
    act(() => notifySettingsPreferencesChanged());
    expect(adapter.setScene).toHaveBeenLastCalledWith({
      ...scene,
      interactionDomain: scene.xDomain,
      displayTimeZone: "Europe/Kyiv",
    });
    expect(adapter.initialize).toHaveBeenCalledTimes(1);
    expect(adapter.setSharedCursor.mock.calls.at(-1)?.[0]).toBe(cursor);
    expect(onCursor).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
    view.unmount();
    localStorage.clear();
  });
  it("supports deterministic keyboard inspection over real visible chart points", () => {
    const adapter = fakeAdapter();
    const scene = createBenchmarkScene(2);
    const onCursor = vi.fn();
    const view = render(
      <ChartRendererHost adapter={adapter} scene={scene} onCursor={onCursor} onXDomainChange={vi.fn()} />,
    );
    const host = view.getByRole("application", { name: "Інтерактивний графік вимірювань" });
    const firstTimestamp = scene.series[0].segments[0].points[0].timestampMs;
    const lastTimestamp = scene.series.at(-1)!.segments.at(-1)!.points.at(-1)!.timestampMs;
    fireEvent.keyDown(host, { key: "Home" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(firstTimestamp, { explicit: true });
    expect(onCursor.mock.calls.at(-1)?.[0]).toMatchObject({ timestampMs: firstTimestamp });
    fireEvent.keyDown(host, { key: "End" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(lastTimestamp, { explicit: true });
    expect(onCursor.mock.calls.at(-1)?.[0]).toMatchObject({ timestampMs: lastTimestamp });
    fireEvent.keyDown(host, { key: "Escape" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(null, { explicit: true });
    expect(onCursor).toHaveBeenLastCalledWith(null);
  });

  it("#2188 steps the cursor to the neighbouring point with the arrow keys", () => {
    const adapter = fakeAdapter();
    const scene = createBenchmarkScene(2);
    const timestamps = chartInspectionTimestamps(scene);
    expect(timestamps.length).toBeGreaterThan(2);
    const onCursor = vi.fn();
    const props = { adapter, scene, onCursor, onXDomainChange: vi.fn() };
    const view = render(<ChartRendererHost {...props} />);
    const host = view.getByRole("application", { name: "Інтерактивний графік вимірювань" });

    // without a cursor the first arrow starts at the nearer end
    fireEvent.keyDown(host, { key: "ArrowRight" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps[0], { explicit: true });
    fireEvent.keyDown(host, { key: "ArrowLeft" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps.at(-1), { explicit: true });

    // with a cursor each arrow moves exactly one point, and stops at the ends
    view.rerender(<ChartRendererHost {...props} sharedCursorMs={timestamps[0]} />);
    fireEvent.keyDown(host, { key: "ArrowRight" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps[1], { explicit: true });
    expect(onCursor.mock.calls.at(-1)?.[0]).toMatchObject({ timestampMs: timestamps[1] });
    fireEvent.keyDown(host, { key: "ArrowLeft" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps[0], { explicit: true });
    view.rerender(<ChartRendererHost {...props} sharedCursorMs={timestamps[1]} />);
    fireEvent.keyDown(host, { key: "ArrowLeft" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps[0], { explicit: true });
    view.rerender(<ChartRendererHost {...props} sharedCursorMs={timestamps.at(-1)} />);
    fireEvent.keyDown(host, { key: "ArrowRight" });
    expect(adapter.setSharedCursor).toHaveBeenLastCalledWith(timestamps.at(-1), { explicit: true });
  });

  it("#2188 zooms in, out and back to the whole period from the keyboard", () => {
    const adapter = fakeAdapter();
    const scene = createBenchmarkScene(2);
    const full = scene.xDomain;
    const span = full.toMs - full.fromMs;
    const onXDomainChange = vi.fn();
    const props = { adapter, scene, onCursor: vi.fn(), onXDomainChange };
    const view = render(<ChartRendererHost {...props} />);
    const host = view.getByRole("application", { name: "Інтерактивний графік вимірювань" });
    expect(host).toHaveAccessibleDescription(/плюс і мінус — наблизити й віддалити; нуль — увесь період/);

    fireEvent.keyDown(host, { key: "+" });
    const half = {
      fromMs: Math.round(full.fromMs + span / 4),
      toMs: Math.round(full.fromMs + (span * 3) / 4),
    };
    expect(onXDomainChange).toHaveBeenLastCalledWith(half);

    // the page shows the zoomed interval; the loaded period stays the limit
    view.rerender(
      <ChartRendererHost {...props} scene={{ ...scene, xDomain: half }} interactionDomain={full} />,
    );
    fireEvent.keyDown(host, { key: "-" });
    expect(onXDomainChange).toHaveBeenLastCalledWith(full);
    fireEvent.keyDown(host, { key: "0" });
    expect(onXDomainChange).toHaveBeenLastCalledWith(full);
    expect(onXDomainChange).toHaveBeenCalledTimes(3);

    // the whole period is already shown: «−» and «0» change nothing; Ctrl with «+» stays the browser's page zoom
    view.rerender(<ChartRendererHost {...props} />);
    fireEvent.keyDown(host, { key: "-" });
    fireEvent.keyDown(host, { key: "0" });
    fireEvent.keyDown(host, { key: "+", ctrlKey: true });
    expect(onXDomainChange).toHaveBeenCalledTimes(3);
  });

  it("#2188 keeps the focus and the chosen point when a new measurement arrives", () => {
    const adapter = fakeAdapter();
    const scene = createBenchmarkScene(2);
    const timestamps = chartInspectionTimestamps(scene);
    const props = { adapter, onCursor: vi.fn(), onXDomainChange: vi.fn() };
    const view = render(<ChartRendererHost {...props} scene={scene} sharedCursorMs={timestamps[1]} />);
    const host = view.getByRole("application", { name: "Інтерактивний графік вимірювань" });
    host.focus();
    expect(document.activeElement).toBe(host);
    const cursorCalls = adapter.setSharedCursor.mock.calls.length;
    const sceneCalls = adapter.setScene.mock.calls.length;

    // one more point at the end of the first series, as a live reading would add it
    const first = scene.series[0];
    const lastSegment = first.segments.at(-1)!;
    const lastPoint = lastSegment.points.at(-1)!;
    const next = {
      ...scene,
      series: [
        {
          ...first,
          segments: [
            ...first.segments.slice(0, -1),
            {
              ...lastSegment,
              points: [
                ...lastSegment.points,
                { ...lastPoint, id: `${lastPoint.id}-next`, timestampMs: lastPoint.timestampMs + 1_000 },
              ],
            },
          ],
        },
        ...scene.series.slice(1),
      ],
    };
    view.rerender(<ChartRendererHost {...props} scene={next} sharedCursorMs={timestamps[1]} />);

    expect(adapter.setScene.mock.calls.length).toBe(sceneCalls + 1);
    // the same renderer, the same focused plot, and the cursor is not moved by the new reading
    expect(adapter.initialize).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(host);
    expect(adapter.setSharedCursor.mock.calls.length).toBe(cursorCalls);
  });
});
