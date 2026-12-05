import { useMemo, useRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getRefrigerationEquipment, type RefrigerationEquipment } from "@/data/refrigeration";
import {
  createLayoutDraft,
  InMemoryRefrigerationLayoutRepository,
  type RefrigerationLayoutRepository,
} from "@/features/refrigeration/layout-repository";

import { RefrigerationImageCanvas } from "./refrigeration-image-canvas";
import { RefrigerationLayoutEditor, type LayoutEditorMode } from "./refrigeration-layout-editor";

vi.mock("next/image", () => ({
  default: ({ alt, ...props }: React.ImgHTMLAttributes<HTMLImageElement>) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img alt={alt} {...props} />
  ),
}));

function referenceEquipment() {
  const equipment = getRefrigerationEquipment("showcase-106-01");

  if (!equipment) {
    throw new Error("Reference refrigeration equipment fixture is missing");
  }

  return equipment;
}

function createRepository(equipment: RefrigerationEquipment) {
  return new InMemoryRefrigerationLayoutRepository({
    drafts: [
      createLayoutDraft({
        id: `draft-${equipment.id}`,
        equipmentId: equipment.id,
        imageId: equipment.image?.id ?? null,
        placements: equipment.sensors.map(({ id, x, y }) => ({ sensorId: id, x, y })),
        createdAt: "2026-07-24T00:00:00.000Z",
      }),
    ],
    now: () => "2026-07-24T00:00:01.000Z",
  });
}

function EditorHarness({ repository }: { repository?: RefrigerationLayoutRepository }) {
  const equipment = referenceEquipment();
  const [mode, setMode] = useState<LayoutEditorMode>("view");
  const [selectedId, setSelectedId] = useState(equipment.sensors[0]?.id ?? null);

  return (
    <RefrigerationLayoutEditor
      equipment={equipment}
      visibleSensors={equipment.sensors}
      selectedId={selectedId}
      mode={mode}
      onModeChange={setMode}
      onSelect={setSelectedId}
      repository={repository}
    />
  );
}

function CanvasHarness({ equipmentId }: { equipmentId: string }) {
  const equipment = referenceEquipment();
  const stageRef = useRef<HTMLDivElement>(null);
  const placementBySensorId = useMemo(
    () => new Map(equipment.sensors.map(({ id, x, y }) => [id, { sensorId: id, x, y }] as const)),
    [equipment.sensors],
  );

  return (
    <RefrigerationImageCanvas
      equipmentId={equipmentId}
      equipmentName={equipment.name}
      image={equipment.image}
      visibleSensors={equipment.sensors}
      placementBySensorId={placementBySensorId}
      selectedId={equipment.sensors[0]?.id ?? null}
      mode="view"
      snapMode="none"
      stageRef={stageRef}
      onSelect={() => undefined}
      onMarkerKeyDown={() => undefined}
      onMarkerPointerDown={() => undefined}
      onMarkerPointerMove={() => undefined}
      onMarkerPointerUp={() => undefined}
      onImageDimensions={() => undefined}
    />
  );
}

function marker(label: string) {
  return screen.getByRole("button", { name: `Вибрати датчик ${label} на схемі` });
}

async function waitForRepositoryReady() {
  await waitFor(() => {
    expect(screen.queryByText("Завантаження чернетки схеми…")).not.toBeInTheDocument();
  });
}

describe("RefrigerationLayoutEditor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("supports keyboard movement, undo, redo and cancel", () => {
    render(<EditorHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    const sensorMarker = marker("01F");
    const originalX = sensorMarker.getAttribute("data-x");

    fireEvent.keyDown(sensorMarker, { key: "ArrowRight" });

    expect(marker("01F")).not.toHaveAttribute("data-x", originalX);
    expect(screen.getByText("Незбережені зміни")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Скасувати останню дію" }));
    expect(marker("01F")).toHaveAttribute("data-x", originalX);

    fireEvent.click(screen.getByRole("button", { name: "Повторити останню дію" }));
    expect(marker("01F")).not.toHaveAttribute("data-x", originalX);

    // #1918: discarding unsaved work asks first; declining keeps the edit
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(marker("01F")).not.toHaveAttribute("data-x", originalX);
    expect(screen.getByText("Незбережені зміни")).toBeInTheDocument();

    confirm.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Скасувати" }));
    expect(marker("01F")).toHaveAttribute("data-x", originalX);
    expect(screen.getByText("Режим перегляду")).toBeInTheDocument();
  });

  it("#1918 makes «Скинути позиції» an undoable step", () => {
    render(<EditorHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    const sensorMarker = marker("01F");
    const originalX = sensorMarker.getAttribute("data-x");
    fireEvent.keyDown(sensorMarker, { key: "ArrowRight" });
    const movedX = marker("01F").getAttribute("data-x");
    expect(movedX).not.toBe(originalX);

    fireEvent.click(screen.getByRole("button", { name: "Скинути позиції" }));
    expect(screen.getByText("Позиції скинуто до типових. Цю дію можна скасувати.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Скасувати останню дію" }));
    expect(marker("01F")).toHaveAttribute("data-x", movedX);
  });

  it("moves a marker with pointer drag using normalized image-canvas coordinates", () => {
    render(<EditorHarness />);

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    const stage = screen.getByTestId("equipment-image-stage");
    stage.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 1000,
        bottom: 600,
        width: 1000,
        height: 600,
        toJSON: () => undefined,
      }) as DOMRect;

    const sensorMarker = marker("01F");
    fireEvent.pointerDown(sensorMarker, {
      pointerId: 1,
      clientX: 138,
      clientY: 126,
    });
    fireEvent.pointerMove(sensorMarker, {
      pointerId: 1,
      clientX: 500,
      clientY: 300,
    });
    fireEvent.pointerUp(sensorMarker, {
      pointerId: 1,
      clientX: 500,
      clientY: 300,
    });

    expect(marker("01F")).toHaveAttribute("data-x", "0.5000");
    expect(marker("01F")).toHaveAttribute("data-y", "0.5000");
  });

  it("scales the photo canvas without changing sensor coordinates and keeps markers above media", () => {
    render(<EditorHarness />);

    const sensorMarker = marker("01F");
    const originalX = sensorMarker.getAttribute("data-x");
    const originalY = sensorMarker.getAttribute("data-y");
    const stage = screen.getByTestId("equipment-image-stage");

    expect(stage).toHaveStyle({ width: "100%" });
    expect(screen.getByTestId("equipment-image-media-layer")).toHaveClass("z-0");
    expect(screen.getByTestId("sensor-marker-layer")).toHaveClass("z-40");

    fireEvent.change(screen.getByRole("slider", { name: "Масштаб фото" }), {
      target: { value: "130" },
    });

    expect(stage).toHaveStyle({ width: "130%" });
    expect(stage).toHaveAttribute("data-scale-percent", "130");
    expect(marker("01F")).toHaveAttribute("data-x", originalX);
    expect(marker("01F")).toHaveAttribute("data-y", originalY);
    expect(window.localStorage.getItem("nexolab:refrigeration:image-scale:showcase-106-01")).toBe("130");
  });

  it("expands the canvas and falls back to expanded mode when Fullscreen API is unavailable", () => {
    render(<CanvasHarness equipmentId="fullscreen-equipment" />);
    const workspace = screen.getByTestId("equipment-image-workspace");
    const viewport = screen.getByTestId("equipment-image-viewport");
    workspace.scrollIntoView = vi.fn();

    fireEvent.click(screen.getByRole("button", { name: "Збільшити підкладку" }));
    expect(workspace).toHaveAttribute("data-expanded", "true");
    expect(viewport.className).toContain("84vh");

    fireEvent.click(screen.getByRole("button", { name: "Відкрити підкладку на повний екран" }));
    expect(workspace).toHaveAttribute("data-expanded", "true");
    expect(workspace.scrollIntoView).toHaveBeenCalled();
  });

  it("uses equipment-scoped scale snapshots when the active equipment changes", async () => {
    window.localStorage.setItem("nexolab:refrigeration:image-scale:showcase-106-01", "120");
    window.localStorage.setItem("nexolab:refrigeration:image-scale:showcase-115-01", "150");

    const { rerender } = render(<CanvasHarness equipmentId="showcase-106-01" />);
    await waitFor(() => {
      expect(screen.getByTestId("equipment-image-stage")).toHaveAttribute("data-scale-percent", "120");
    });

    rerender(<CanvasHarness equipmentId="showcase-115-01" />);
    await waitFor(() => {
      expect(screen.getByTestId("equipment-image-stage")).toHaveAttribute("data-scale-percent", "150");
    });
  });

  it("keeps scale controls operational when persistent storage rejects writes", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage quota exceeded", "QuotaExceededError");
    });

    render(<CanvasHarness equipmentId="blocked-storage-equipment" />);
    const stage = screen.getByTestId("equipment-image-stage");

    fireEvent.change(screen.getByRole("slider", { name: "Масштаб фото" }), {
      target: { value: "140" },
    });

    expect(setItem).toHaveBeenCalled();
    expect(stage).toHaveAttribute("data-scale-percent", "140");
    expect(stage).toHaveStyle({ width: "140%" });
  });

  it("previews a validated equipment photo without discarding placements", () => {
    const createObjectUrl = vi.fn(() => "blob:nexolab-equipment-photo");
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: createObjectUrl,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });

    render(<EditorHarness />);
    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));

    const sensorMarker = marker("01F");
    const originalX = sensorMarker.getAttribute("data-x");
    const file = new File(["photo"], "showcase.webp", { type: "image/webp" });

    fireEvent.change(screen.getByLabelText("Завантажити фото обладнання"), {
      target: { files: [file] },
    });

    expect(createObjectUrl).toHaveBeenCalledWith(file);
    expect(screen.getByText(/showcase\.webp/)).toBeInTheDocument();
    expect(marker("01F")).toHaveAttribute("data-x", originalX);
    expect(screen.getByText("Незбережені зміни")).toBeInTheDocument();
  });

  it("saves the current local draft through the repository and advances its version", async () => {
    const equipment = referenceEquipment();
    const repository = createRepository(equipment);
    render(<EditorHarness repository={repository} />);
    await waitForRepositoryReady();

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    fireEvent.keyDown(marker("01F"), { key: "ArrowRight" });

    const saveButton = screen.getByRole("button", { name: "Зберегти чернетку" });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    expect(await screen.findByText("Чернетку схеми збережено · версія 2")).toBeInTheDocument();
    expect(screen.getByText("Чернетка v2")).toBeInTheDocument();
    expect(screen.getByText("Режим перегляду")).toBeInTheDocument();
    expect(screen.queryByText("Незбережені зміни")).not.toBeInTheDocument();

    const stored = await repository.getDraft(equipment.id);
    expect(stored).toMatchObject({ ok: true, value: { version: 2 } });
  });

  it("#2145 names a failed connection, keeps the moved sensor and saves it on the next attempt", async () => {
    const equipment = referenceEquipment();
    const repository = createRepository(equipment);
    // the first save cannot reach the server; the next one goes through
    const saveDraft = vi.spyOn(repository, "saveDraft").mockResolvedValueOnce({
      ok: false,
      error: {
        code: "LAYOUT_VALIDATION_FAILED",
        equipmentId: equipment.id,
        issues: [{ code: "REQUEST_FAILED", message: "Не вдалося з’єднатися із сервером схем обладнання." }],
      },
    });
    render(<EditorHarness repository={repository} />);
    await waitForRepositoryReady();

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    fireEvent.keyDown(marker("01F"), { key: "ArrowRight", shiftKey: true });
    const movedX = marker("01F").getAttribute("data-x");
    const movedY = marker("01F").getAttribute("data-y");
    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));

    // the reason is the connection, not the operator's scheme; the work is still there
    const failure = await screen.findByText(/Схему не збережено\./);
    expect(failure).toHaveTextContent("Не вдалося з’єднатися із сервером схем обладнання.");
    expect(failure).toHaveTextContent("Ваші зміни залишилися на екрані — повторіть збереження.");
    expect(screen.queryByText(/не пройшла перевірку/)).not.toBeInTheDocument();
    expect(screen.getByText("Режим редагування")).toBeInTheDocument();
    expect(screen.getByText("Незбережені зміни")).toBeInTheDocument();
    expect(marker("01F")).toHaveAttribute("data-x", movedX);

    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));

    expect(await screen.findByText("Чернетку схеми збережено · версія 2")).toBeInTheDocument();
    expect(screen.queryByText(/Схему не збережено/)).not.toBeInTheDocument();
    expect(saveDraft).toHaveBeenCalledTimes(2);
    // reopening shows exactly the saved position
    const stored = await repository.getDraft(equipment.id);
    if (!stored.ok) throw new Error("the saved draft must be readable");
    const sensorId =
      equipment.sensors.find((sensor) => sensor.label === "01F")?.id ?? equipment.sensors[0].id;
    const saved = stored.value.placements.find((placement) => placement.sensorId === sensorId);
    expect(saved?.x).toBeCloseTo(Number(movedX), 3);
    expect(saved?.y).toBeCloseTo(Number(movedY), 3);
  });

  it("keeps the validation wording for a real validation failure", async () => {
    const equipment = referenceEquipment();
    const repository = createRepository(equipment);
    vi.spyOn(repository, "saveDraft").mockResolvedValueOnce({
      ok: false,
      error: {
        code: "LAYOUT_VALIDATION_FAILED",
        equipmentId: equipment.id,
        // the validator's own sentence stays in the data; the screen shows operator words (#2167)
        issues: [
          {
            code: "INVALID_COORDINATE",
            message: "Sensor 01F has coordinates outside the normalized range.",
            sensorId: "01F",
          },
          { code: "PLACEMENTS_REQUIRED", message: "A layout must contain at least one sensor placement." },
        ],
      },
    });
    render(<EditorHarness repository={repository} />);
    await waitForRepositoryReady();

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    fireEvent.keyDown(marker("01F"), { key: "ArrowRight" });
    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));

    expect(
      await screen.findByText(
        "Схема не пройшла перевірку: Датчик 01F поза межами фото. Розмістіть на схемі хоча б один датчик.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/outside the normalized range|must contain/)).not.toBeInTheDocument();
  });

  it("preserves local changes when a stale draft save returns a version conflict", async () => {
    const equipment = referenceEquipment();
    const repository = createRepository(equipment);
    render(<EditorHarness repository={repository} />);
    await waitForRepositoryReady();

    const externalSave = await repository.saveDraft({
      equipmentId: equipment.id,
      expectedVersion: 1,
      imageId: equipment.image?.id ?? null,
      placements: equipment.sensors.map(({ id, x, y }, index) => ({
        sensorId: id,
        x: index === 0 ? x + 0.01 : x,
        y,
      })),
    });
    expect(externalSave).toMatchObject({ ok: true, value: { version: 2 } });

    fireEvent.click(screen.getByRole("button", { name: "Редагувати схему" }));
    fireEvent.keyDown(marker("01F"), { key: "ArrowRight", shiftKey: true });
    const localX = marker("01F").getAttribute("data-x");

    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));

    expect(await screen.findByText("Конфлікт версій схеми")).toBeInTheDocument();
    expect(screen.getByText(/Локальні позиції та фото не втрачено/)).toBeInTheDocument();
    expect(screen.getByText("Режим редагування")).toBeInTheDocument();
    expect(screen.getByText("Незбережені зміни")).toBeInTheDocument();
    expect(marker("01F")).toHaveAttribute("data-x", localX);
  });
});
