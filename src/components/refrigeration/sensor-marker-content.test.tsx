import { createRef } from "react";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { RefrigerationSensor } from "@/data/refrigeration";

import { CameraScopedImageCanvas } from "./camera-scoped-image-canvas";
import { RefrigerationImageCanvas } from "./refrigeration-image-canvas";
import { SensorMarkerContent, sensorMarkerDescription, sensorMarkerState } from "./sensor-marker-content";

vi.mock("next/image", () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));

function sensor(overrides: Partial<RefrigerationSensor> = {}): RefrigerationSensor {
  return {
    id: "rs485-sdm120:1-S01",
    label: "DIX-115-T01",
    name: "Датчик 1",
    side: "front",
    shelf: 1,
    position: 1,
    x: 0.2,
    y: 0.3,
    temperatureC: 21.44,
    status: "normal",
    updatedAt: "2026-12-11T10:00:00.000Z",
    trend: [21.44],
    quality: "valid",
    unit: "degC",
    ...overrides,
  };
}

describe("scheme marker content (#2273)", () => {
  it("shows the compact name and the value, and keeps the full name for assistive technology", () => {
    render(
      <button type="button">
        <SensorMarkerContent sensor={sensor()} />
      </button>,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("115-1");
    expect(button).toHaveTextContent("21.4°");
    expect(button).not.toHaveTextContent("DIX-115-T01");
    expect(sensorMarkerDescription(sensor())).toBe("DIX-115-T01: 21.4°, актуально");
  });

  it("shows «—» and the state, never 0 °C, when there is no value", () => {
    const offline = sensor({ temperatureC: null, quality: "offline", status: "no-data" });
    render(
      <button type="button">
        <SensorMarkerContent sensor={offline} />
      </button>,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveTextContent("—");
    expect(button).not.toHaveTextContent("0.0");
    expect(sensorMarkerState(offline).label).toBe("Немає зв’язку");
    expect(sensorMarkerDescription(offline)).toBe("DIX-115-T01: немає значення, немає зв’язку");
  });

  it("names stale, fault and not-connected readings apart, and keeps the coarse status for older callers", () => {
    expect(sensorMarkerState(sensor({ temperatureC: null, quality: "stale" })).label).toBe("Дані застаріли");
    expect(sensorMarkerState(sensor({ temperatureC: null, quality: "sensor_open" })).label).toBe(
      "Помилка датчика",
    );
    expect(sensorMarkerState(sensor({ temperatureC: null, quality: "planned" })).label).toBe("Не підключено");
    // a value with an unrecognised quality (an out-of-range analog input) is never «Актуально»
    expect(sensorMarkerState(sensor({ temperatureC: 22.5, quality: "unknown" })).label).toBe(
      "Недостовірне значення",
    );
    expect(sensorMarkerState(sensor({ quality: undefined, status: "alarm" })).label).toBe("Тривога");
    expect(sensorMarkerState(sensor({ quality: undefined, status: "warning" })).label).toBe("Попередження");
  });

  it("keeps negative and three-digit values whole", () => {
    render(
      <>
        <button type="button">
          <SensorMarkerContent sensor={sensor({ id: "a", temperatureC: -18.36 })} />
        </button>
        <button type="button">
          <SensorMarkerContent sensor={sensor({ id: "b", temperatureC: 105.25 })} />
        </button>
      </>,
    );
    const [cold, hot] = screen.getAllByRole("button");
    expect(cold).toHaveTextContent("-18.4°");
    expect(hot).toHaveTextContent("105.3°");
  });
});

describe("both scheme canvases use the compact marker (#2273)", () => {
  const sensors = [
    sensor(),
    sensor({ id: "rs485-sdm120:7-S01", label: "К.120 · вхід 1", temperatureC: -2.04 }),
    sensor({ id: "other", label: "Камера продукту", temperatureC: null, quality: "stale" }),
  ];
  const placements = new Map(sensors.map((item) => [item.id, { sensorId: item.id, x: item.x, y: item.y }]));

  function expectMarkers() {
    const layer = screen.getByTestId("sensor-marker-layer");
    const first = within(layer).getByRole("button", { name: "Вибрати датчик DIX-115-T01 на схемі" });
    expect(first).toHaveTextContent("115-1");
    expect(first).toHaveAccessibleDescription("DIX-115-T01: 21.4°, актуально");
    // К.120 keeps its name after the move: the label comes from the name, not from address 7 in the channel id
    const moved = within(layer).getByRole("button", { name: "Вибрати датчик К.120 · вхід 1 на схемі" });
    expect(moved).toHaveTextContent("120-1");
    expect(moved).toHaveTextContent("-2.0°");
    const other = within(layer).getByRole("button", { name: "Вибрати датчик Камера продукту на схемі" });
    expect(other).toHaveTextContent("Камера продукту");
    expect(other).toHaveAccessibleDescription("Камера продукту: немає значення, дані застаріли");
  }

  it("production canvas", () => {
    render(
      <CameraScopedImageCanvas
        equipmentId="eq"
        equipmentName="Вітрина"
        image={null}
        visibleSensors={sensors}
        placementBySensorId={placements}
        selectedId={null}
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
      />,
    );
    expectMarkers();
  });

  it("legacy canvas", () => {
    render(
      <RefrigerationImageCanvas
        equipmentId="eq"
        equipmentName="Вітрина"
        image={null}
        visibleSensors={sensors}
        placementBySensorId={placements}
        selectedId={null}
        mode="view"
        snapMode="none"
        stageRef={createRef<HTMLDivElement>()}
        onSelect={() => undefined}
        onMarkerKeyDown={() => undefined}
        onMarkerPointerDown={() => undefined}
        onMarkerPointerMove={() => undefined}
        onMarkerPointerUp={() => undefined}
        onImageDimensions={() => undefined}
      />,
    );
    expectMarkers();
  });
});
