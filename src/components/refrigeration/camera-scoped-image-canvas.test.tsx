import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RefrigerationSensor } from "@/data/refrigeration";
import type { AvailableSensor } from "@/features/refrigeration/equipment-lifecycle-repository";

import { CameraScopedImageCanvas, type MarkerSizeControl } from "./camera-scoped-image-canvas";

vi.mock("next/image", () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));

const sensor: RefrigerationSensor = {
  id: "106-03",
  label: "441",
  name: "temperature · 106-03",
  side: "front",
  shelf: 1,
  position: 1,
  x: 0.2,
  y: 0.3,
  temperatureC: 4.2,
  status: "normal",
  updatedAt: "2026-09-10T07:00:00.000Z",
  trend: [4.2],
};
const pending: AvailableSensor = {
  channelId: "106-04",
  inventoryNumber: "442",
  metric: "temperature",
  unit: "degC",
  latestValue: null,
  quality: "no-data",
  capturedAt: "2026-09-10T07:00:00.000Z",
  isBound: false,
  boundEquipmentId: null,
  boundSlotKey: null,
};

function renderCanvas(
  options: {
    pendingPlacement?: AvailableSensor | null;
    markerSize?: MarkerSizeControl;
    mode?: "view" | "edit";
    selectedId?: string | null;
    onOpenChart?: (sensorId: string) => void;
  } = {},
) {
  const onPlaceAtPoint = vi.fn();
  const onSelect = vi.fn();
  const onEditSensor = vi.fn();
  const onMarkerPointerDown = vi.fn();
  const stageRef = createRef<HTMLDivElement>();

  render(
    <CameraScopedImageCanvas
      equipmentId="showcase-kk2"
      equipmentName="Showcase KK2"
      image={null}
      visibleSensors={[sensor]}
      placementBySensorId={new Map([[sensor.id, { sensorId: sensor.id, x: sensor.x, y: sensor.y }]])}
      selectedId={options.selectedId ?? null}
      mode={options.mode ?? "edit"}
      snapMode="none"
      stageRef={stageRef}
      onSelect={onSelect}
      onEditSensor={onEditSensor}
      onMarkerKeyDown={() => undefined}
      onMarkerPointerDown={onMarkerPointerDown}
      onMarkerPointerMove={() => undefined}
      onMarkerPointerUp={() => undefined}
      pendingPlacement={options.pendingPlacement === undefined ? pending : options.pendingPlacement}
      suggestedPlacement={{ x: 0.25, y: 0.35 }}
      onPlaceAtPoint={onPlaceAtPoint}
      onImageDimensions={() => undefined}
      markerSize={options.markerSize}
      onOpenChart={options.onOpenChart}
    />,
  );

  const stage = screen.getByTestId("equipment-image-stage");
  stage.getBoundingClientRect = () =>
    ({
      x: 100,
      y: 50,
      left: 100,
      top: 50,
      right: 900,
      bottom: 650,
      width: 800,
      height: 600,
      toJSON: () => undefined,
    }) as DOMRect;
  return { stage, onPlaceAtPoint, onSelect, onEditSensor, onMarkerPointerDown };
}
describe("CameraScopedImageCanvas placement mode", () => {
  it("places the pending channel only after a completed tap", () => {
    const { stage, onPlaceAtPoint } = renderCanvas();

    expect(stage).toHaveAttribute("data-placement-mode", "active");
    expect(screen.getByText(/№ 442 · натисніть на фото/)).toBeInTheDocument();
    const photoSurface = screen.getByText("Фото Showcase KK2 не завантажено");

    fireEvent.pointerDown(photoSurface, {
      pointerId: 3,
      button: 0,
      clientX: 500,
      clientY: 350,
    });
    expect(onPlaceAtPoint).not.toHaveBeenCalled();
    fireEvent.pointerUp(photoSurface, {
      pointerId: 3,
      button: 0,
      clientX: 500,
      clientY: 350,
    });

    expect(onPlaceAtPoint).toHaveBeenCalledTimes(1);
    expect(onPlaceAtPoint).toHaveBeenCalledWith({ x: 0.5, y: 0.5 });
  });

  it("does not place while a touch gesture moves as part of scrolling", () => {
    const { stage, onPlaceAtPoint } = renderCanvas();

    fireEvent.pointerDown(stage, { pointerId: 5, button: 0, clientX: 500, clientY: 350 });
    fireEvent.pointerMove(stage, { pointerId: 5, clientX: 500, clientY: 370 });
    fireEvent.pointerUp(stage, { pointerId: 5, button: 0, clientX: 500, clientY: 370 });

    expect(onPlaceAtPoint).not.toHaveBeenCalled();
  });

  it("provides a native keyboard-accessible default placement action", () => {
    const { onPlaceAtPoint } = renderCanvas();
    const suggested = screen.getByRole("button", {
      name: "Розмістити датчик 442 на рекомендованій позиції",
    });

    fireEvent.click(suggested);

    expect(onPlaceAtPoint).toHaveBeenCalledTimes(1);
    expect(onPlaceAtPoint).toHaveBeenCalledWith({ x: 0.25, y: 0.35 });
  });

  it("does not place a second sensor when the operator interacts with an existing marker", () => {
    const { onPlaceAtPoint, onMarkerPointerDown } = renderCanvas();
    const marker = screen.getByRole("button", { name: "Вибрати датчик 441 на схемі" });

    fireEvent.pointerDown(marker, {
      pointerId: 7,
      button: 0,
      clientX: 260,
      clientY: 230,
    });

    expect(onMarkerPointerDown).toHaveBeenCalledTimes(1);
    expect(onPlaceAtPoint).not.toHaveBeenCalled();
  });

  it("keeps ordinary canvas interaction idle when no channel is pending", () => {
    const { stage, onPlaceAtPoint } = renderCanvas({ pendingPlacement: null });

    expect(stage).toHaveAttribute("data-placement-mode", "idle");
    expect(screen.queryByText(/натисніть на фото/)).not.toBeInTheDocument();
    fireEvent.pointerDown(stage, {
      button: 0,
      clientX: 500,
      clientY: 350,
    });
    expect(onPlaceAtPoint).not.toHaveBeenCalled();
  });
});

describe("CameraScopedImageCanvas brings the photo into reach for placement (#2148)", () => {
  const originalScrollIntoView = Element.prototype.scrollIntoView;
  afterEach(() => {
    vi.restoreAllMocks();
    Element.prototype.scrollIntoView = originalScrollIntoView;
  });

  /** The photo frame at `top` with `height`; the jsdom window is 768 px tall. */
  function photoFrameAt(top: number, height: number) {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const frame = this.dataset.testid === "equipment-image-viewport";
      const y = frame ? top : 0;
      const h = frame ? height : 0;
      return { x: 0, y, left: 0, top: y, right: 300, bottom: y + h, width: 300, height: h } as DOMRect;
    });
    return scrollIntoView;
  }

  it("scrolls to the photo when a sensor is chosen and the photo is below the screen", () => {
    const scrollIntoView = photoFrameAt(900, 640);
    renderCanvas();
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "start", behavior: "smooth" });
    expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByTestId("equipment-image-viewport"));
  });

  it("scrolls when only a strip of the photo is on the screen", () => {
    const scrollIntoView = photoFrameAt(668, 640);
    renderCanvas();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("keeps the page where it is when enough of the photo is already on the screen", () => {
    const scrollIntoView = photoFrameAt(400, 640);
    renderCanvas();
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it("does not scroll while no sensor is waiting for a place", () => {
    const scrollIntoView = photoFrameAt(900, 640);
    renderCanvas({ pendingPlacement: null });
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});

describe("CameraScopedImageCanvas marker size (#2274, SL-02)", () => {
  const markerWrapper = () =>
    screen.getByRole("button", { name: "Вибрати датчик 441 на схемі" }).parentElement as HTMLElement;

  it("draws markers at 100 % when no size is given", () => {
    renderCanvas({ pendingPlacement: null });
    expect(markerWrapper().dataset.markerSize).toBe("100");
    expect(markerWrapper().style.scale).toBe("1");
  });

  it("scales the markers, not the photo, and keeps each marker on its point", () => {
    const onChange = vi.fn();
    renderCanvas({
      pendingPlacement: null,
      markerSize: { scope: "scheme", percent: 70, schemePercent: 70, overrides: {}, onChange },
    });
    const wrapper = markerWrapper();
    expect(wrapper.style.scale).toBe("0.7");
    expect(wrapper.style.getPropertyValue("--marker-scale")).toBe("0.7");
    expect(wrapper.style.left).toBe("20%");
    expect(wrapper.style.top).toBe("30%");
    // the photo keeps its own zoom
    expect(screen.getByTestId("equipment-image-stage").dataset.scalePercent).toBe("100");
    expect(screen.getByRole("slider", { name: "Масштаб фото" })).toHaveValue("100");
  });

  it("changes the size in steps of 5 % within 50–150 % and offers the reset", () => {
    const onChange = vi.fn();
    renderCanvas({
      pendingPlacement: null,
      markerSize: { scope: "scheme", percent: 50, schemePercent: 50, overrides: {}, onChange },
    });
    const group = screen.getByRole("group", { name: "Розмір маркерів" });
    expect(group.dataset.scope).toBe("scheme");
    expect(screen.getByRole("button", { name: "Зменшити маркери" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Збільшити маркери" }));
    expect(onChange).toHaveBeenLastCalledWith(55);
    const slider = screen.getByRole("slider", { name: "Розмір маркерів" });
    expect(slider).toHaveAttribute("min", "50");
    expect(slider).toHaveAttribute("max", "150");
    expect(slider).toHaveAttribute("step", "5");
    fireEvent.change(slider, { target: { value: "125" } });
    expect(onChange).toHaveBeenLastCalledWith(125);
    fireEvent.click(screen.getByRole("button", { name: "Стандартний розмір маркерів (100%)" }));
    expect(onChange).toHaveBeenLastCalledWith(100);
  });

  it("lets a viewer return to the scheme's size and honours a marker's own size", () => {
    const onChange = vi.fn();
    renderCanvas({
      pendingPlacement: null,
      markerSize: { scope: "view", percent: 150, schemePercent: 80, overrides: { "106-03": 120 }, onChange },
    });
    expect(screen.getByRole("group", { name: "Розмір маркерів" }).dataset.scope).toBe("view");
    expect(screen.getByRole("button", { name: "Збільшити маркери" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Розмір маркерів схеми (80%)" }));
    expect(onChange).toHaveBeenLastCalledWith(80);
    // SL-03: a marker with its own size keeps it whatever the shown size is
    expect(markerWrapper().dataset.markerSize).toBe("120");
  });
});

describe("CameraScopedImageCanvas marker details (#2276, SL-04)", () => {
  const marker = () => screen.getByRole("button", { name: "Вибрати датчик 441 на схемі" });

  it("pins the details of a marker the operator selects, from the data it already has, and closes them", () => {
    const onOpenChart = vi.fn();
    renderCanvas({ pendingPlacement: null, mode: "view", selectedId: sensor.id, onOpenChart });
    // the screen's default selection opens nothing by itself
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
    fireEvent.click(marker());
    const details = screen.getByTestId("sensor-marker-details");
    expect(details).toHaveAccessibleName("Деталі датчика 441");
    expect(screen.getByTestId("sensor-marker-details-value")).toHaveTextContent("4.2°");
    expect(screen.getByTestId("sensor-marker-details-state")).toHaveTextContent("Актуально");
    expect(details).toHaveTextContent("106-03");
    expect(details).toHaveTextContent("фронт · полиця 1 · позиція 1");
    expect(details).toHaveTextContent("10.09 10:00:00");

    fireEvent.click(screen.getByRole("button", { name: "Відкрити графік" }));
    expect(onOpenChart).toHaveBeenCalledWith("106-03");

    fireEvent.click(screen.getByRole("button", { name: "Закрити деталі датчика 441" }));
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
    // selecting the marker again brings them back
    fireEvent.click(marker());
    expect(screen.getByTestId("sensor-marker-details")).toBeInTheDocument();
  });

  it("previews on keyboard focus and closes with Escape", () => {
    renderCanvas({ pendingPlacement: null, mode: "view" });
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
    fireEvent.focus(marker());
    expect(screen.getByTestId("sensor-marker-details")).toBeInTheDocument();
    fireEvent.keyDown(marker(), { key: "Escape" });
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
  });

  it("keeps a focus preview open while the keyboard is inside the card (#2276 review)", () => {
    vi.useFakeTimers();
    try {
      renderCanvas({ pendingPlacement: null, mode: "view" });
      fireEvent.focus(marker());
      const close = screen.getByRole("button", { name: "Закрити деталі датчика 441" });
      fireEvent.blur(marker(), { relatedTarget: close });
      fireEvent.focus(close);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId("sensor-marker-details")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays out of the way while the scheme is edited", () => {
    renderCanvas({ pendingPlacement: null, mode: "edit", selectedId: sensor.id });
    fireEvent.focus(marker());
    expect(screen.queryByTestId("sensor-marker-details")).not.toBeInTheDocument();
  });
});
