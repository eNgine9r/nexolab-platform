import { createRef } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RefrigerationSensor } from "@/data/refrigeration";
import { formatMarkerValue } from "@/features/refrigeration/compact-sensor-label";

import { CameraScopedImageCanvas } from "./camera-scoped-image-canvas";

vi.mock("next/image", () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));

/**
 * #2276 (Smart Layout SL-04): density acceptance of the scheme. A scheme holds at most 48 sensors (server and editor
 * limit); 60 and 120 are a stress run of the canvas beyond it, for a later wider scheme.
 */
function sensors(count: number, step = 0): RefrigerationSensor[] {
  const columns = Math.ceil(Math.sqrt(count));
  return Array.from({ length: count }, (_, index) => ({
    id: `${200 + Math.floor(index / 6)}-0${(index % 6) + 1}`,
    label: `DIX-${115 + Math.floor(index / 6)}-T0${(index % 6) + 1}`,
    name: `temperature · ${index}`,
    side: index % 2 ? "rear" : "front",
    shelf: 1 + (index % 4),
    position: 1 + Math.floor(index / 4),
    x: 0.04 + (0.92 * (index % columns)) / Math.max(1, columns - 1),
    y: 0.04 + (0.92 * Math.floor(index / columns)) / Math.max(1, columns - 1),
    temperatureC: Math.round((2 + (index % 7) * 0.5 + step) * 10) / 10,
    status: step && index === 0 ? "alarm" : "normal",
    updatedAt: new Date(Date.UTC(2026, 11, 11, 10, 0, step)).toISOString(),
    trend: [],
  }));
}

function canvas(list: RefrigerationSensor[], selectedId: string | null = null) {
  return (
    <CameraScopedImageCanvas
      equipmentId="showcase-density"
      equipmentName="Showcase density"
      image={null}
      visibleSensors={list}
      placementBySensorId={
        new Map(list.map((item) => [item.id, { sensorId: item.id, x: item.x, y: item.y }]))
      }
      selectedId={selectedId}
      mode="view"
      snapMode="none"
      stageRef={createRef<HTMLDivElement>()}
      onSelect={() => undefined}
      onEditSensor={() => undefined}
      onMarkerKeyDown={() => undefined}
      onMarkerPointerDown={() => undefined}
      onMarkerPointerMove={() => undefined}
      onMarkerPointerUp={() => undefined}
      pendingPlacement={null}
      suggestedPlacement={null}
      onPlaceAtPoint={() => undefined}
      onImageDimensions={() => undefined}
      onOpenChart={() => undefined}
    />
  );
}

// attribute lookups, not role queries: computing 120 accessible names per query would dominate the run time
function markerOf(label: string): HTMLButtonElement {
  const marker = document.querySelector<HTMLButtonElement>(
    `button[aria-label="Вибрати датчик ${label} на схемі"]`,
  );
  if (!marker) throw new Error(`no marker ${label}`);
  return marker;
}

const markerCount = () => document.querySelectorAll('button[aria-label^="Вибрати датчик "]').length;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CameraScopedImageCanvas density (#2276, SL-04)", () => {
  it.each([6, 24, 48, 60, 120])(
    "draws all %i markers with a compact name and a value, without a request",
    (count) => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const list = sensors(count);
      render(canvas(list));
      for (const item of list) {
        const marker = markerOf(item.label);
        // the compact name of DIX-115-T01 is 115-1; the full name stays in the accessible name
        expect(marker).toHaveTextContent(item.label.replace(/^DIX-(\d+)-T0?(\d+)$/, "$1-$2"));
        expect(marker).toHaveTextContent(formatMarkerValue(item.temperatureC));
      }
      expect(markerCount()).toBe(count);
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("updates 120 live values in place: same markers, same points, details stay open", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const before = sensors(120);
    const { rerender } = render(canvas(before, before[59].id));
    const pinned = markerOf(before[59].label);
    const first = markerOf(before[0].label);
    const point = { x: pinned.getAttribute("data-x"), y: pinned.getAttribute("data-y") };
    fireEvent.click(pinned);
    expect(screen.getByTestId("sensor-marker-details")).toHaveAttribute("data-sensor-id", before[59].id);

    const after = sensors(120, 1);
    rerender(canvas(after, before[59].id));

    // the same DOM nodes: no re-mount, so no lost focus, zoom or drag
    expect(markerOf(before[59].label)).toBe(pinned);
    expect(markerOf(before[0].label)).toBe(first);
    expect(pinned).toHaveAttribute("data-x", point.x!);
    expect(pinned).toHaveAttribute("data-y", point.y!);
    expect(pinned).toHaveTextContent(formatMarkerValue(after[59].temperatureC));
    // a state change reaches the marker's description (and its icon), not only its colour
    expect(first).toHaveAttribute("title", expect.stringContaining("тривога"));

    const details = screen.getByTestId("sensor-marker-details");
    expect(details).toHaveAttribute("data-sensor-id", before[59].id);
    // DIX-124-T06: the controller and input the designation names
    expect(within(details).getByTestId("sensor-marker-details-controller")).toHaveTextContent("124 · вхід 6");
    expect(within(details).getByTestId("sensor-marker-details-value")).toHaveTextContent(
      formatMarkerValue(after[59].temperatureC),
    );
    expect(details).toHaveTextContent("11.12 12:00:01");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("closes the details of a sensor that leaves the scheme", () => {
    const before = sensors(48);
    const { rerender } = render(canvas(before));
    fireEvent.click(markerOf(before[47].label));
    expect(screen.getByTestId("sensor-marker-details")).toBeInTheDocument();
    rerender(canvas(before.slice(0, 47)));
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
    expect(markerCount()).toBe(47);
  });
});
