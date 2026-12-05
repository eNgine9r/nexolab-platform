import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { refrigerationEquipment } from "@/data/refrigeration";
import type {
  AvailableSensor,
  EquipmentLifecycleRepository,
  SensorBinding,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import {
  createLayoutDraft,
  InMemoryRefrigerationLayoutRepository,
} from "@/features/refrigeration/layout-repository";
import type { StagedSensorConfiguration } from "@/features/refrigeration/sensor-configuration";

import { CameraScopedLayoutEditor } from "./camera-scoped-layout-editor-implementation";
vi.mock("@/components/refrigeration/camera-scoped-image-canvas", () => ({
  CameraScopedImageCanvas: () => <div data-testid="mock-camera-canvas" />,
}));

vi.mock("@/components/refrigeration/sensor-placement-manager", () => ({
  SensorPlacementManager: ({
    configuration,
    onConfigurationChange,
    totalSlots,
  }: {
    configuration: readonly StagedSensorConfiguration[];
    onConfigurationChange: (next: StagedSensorConfiguration[]) => void;
    totalSlots: number;
  }) => {
    const sensor = configuration[0];
    return (
      <div
        data-testid="mock-placement-manager"
        data-label={sensor?.label ?? ""}
        data-x={sensor?.x ?? ""}
        data-temperature={sensor?.temperatureC ?? ""}
        data-slots={totalSlots}
      >
        <button
          type="button"
          onClick={() =>
            onConfigurationChange(
              configuration.map((item) =>
                item.id === sensor?.id ? { ...item, label: "Staged label", x: 0.77 } : item,
              ),
            )
          }
        >
          stage edit
        </button>
      </div>
    );
  },
}));
const equipmentFixture = refrigerationEquipment[0];
if (!equipmentFixture) throw new Error("Refrigeration equipment fixture is required");
const equipment = {
  ...equipmentFixture,
  id: "showcase-kk2",
  name: "Showcase KK2",
  totalSensors: 1,
};

const binding: SensorBinding = {
  id: "binding-106-03",
  equipmentId: equipment.id,
  nodeId: "edge-01",
  channelId: "106-03",
  slotKey: "front-01",
  label: "Persisted label",
  side: "front",
  shelf: 1,
  position: 1,
  version: 1,
  boundBy: "operator",
  boundAt: "2026-09-10T16:00:00.000Z",
  unboundBy: null,
  unboundAt: null,
};
const initialChannel: AvailableSensor = {
  channelId: "106-03",
  inventoryNumber: null,
  metric: "temperature",
  unit: "degC",
  latestValue: 4.2,
  quality: "valid",
  capturedAt: "2026-09-10T16:00:00.000Z",
  isBound: true,
  boundEquipmentId: equipment.id,
  boundSlotKey: "front-01",
};
const enrichedChannel: AvailableSensor = {
  ...initialChannel,
  inventoryNumber: "441",
  latestValue: 7.5,
  capturedAt: "2026-09-10T16:45:00.000Z",
};
const bindings = [binding];

function editorProps(
  channels: readonly AvailableSensor[],
  currentBindings: readonly SensorBinding[] = bindings,
) {
  return {
    equipment,
    organizationId: "org-equipment-map",
    visibleSensors: [],
    selectedId: null,
    mode: "edit" as const,
    channels,
    bindings: currentBindings,
  };
}
describe("CameraScopedLayoutEditor metadata refresh", () => {
  it("preserves staged layout edits when channel metadata changes", async () => {
    const draft = createLayoutDraft({
      id: "draft-showcase-kk2",
      equipmentId: equipment.id,
      placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
      createdAt: "2026-09-10T16:00:00.000Z",
    });
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    const getDraft = vi.spyOn(repository, "getDraft");
    const lifecycleRepository = {} as EquipmentLifecycleRepository;
    const callbacks = {
      onModeChange: vi.fn(),
      onSelect: vi.fn(),
      onEquipmentChange: vi.fn(),
      onDraftChange: vi.fn(),
    };

    const { rerender } = render(
      <CameraScopedLayoutEditor
        {...editorProps([initialChannel])}
        {...callbacks}
        repository={repository}
        lifecycleRepository={lifecycleRepository}
      />,
    );
    const manager = await screen.findByTestId("mock-placement-manager");
    expect(manager).toHaveAttribute("data-label", "Persisted label");
    expect(manager).toHaveAttribute("data-x", "0.2");
    expect(manager).toHaveAttribute("data-temperature", "4.2");
    expect(manager).toHaveAttribute("data-slots", "48");
    expect(getDraft).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "stage edit" }));
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(manager).toHaveAttribute("data-x", "0.77");

    rerender(
      <CameraScopedLayoutEditor
        {...editorProps([enrichedChannel], [{ ...binding }])}
        {...callbacks}
        repository={repository}
        lifecycleRepository={lifecycleRepository}
      />,
    );

    await waitFor(() => expect(manager).toHaveAttribute("data-temperature", "7.5"));
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(manager).toHaveAttribute("data-x", "0.77");
    expect(getDraft).toHaveBeenCalledTimes(1);
  });
});

describe("CameraScopedLayoutEditor load failure (#1918)", () => {
  it("shows the failure with a retry instead of an endless spinner, then loads on retry", async () => {
    const draft = createLayoutDraft({
      id: "draft-showcase-kk2",
      equipmentId: equipment.id,
      placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
      createdAt: "2026-09-10T16:00:00.000Z",
    });
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    vi.spyOn(repository, "getDraft").mockRejectedValueOnce(new Error("network down"));

    render(
      <CameraScopedLayoutEditor
        {...editorProps([initialChannel])}
        onModeChange={vi.fn()}
        onSelect={vi.fn()}
        onEquipmentChange={vi.fn()}
        onDraftChange={vi.fn()}
        repository={repository}
        lifecycleRepository={{} as EquipmentLifecycleRepository}
      />,
    );

    expect(await screen.findByTestId("layout-editor-load-error")).toHaveTextContent(
      "Не вдалося завантажити чернетку схеми.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    expect(await screen.findByTestId("mock-placement-manager")).toBeInTheDocument();
  });
});

describe("CameraScopedLayoutEditor version conflict (#2170)", () => {
  afterEach(() => vi.restoreAllMocks());

  function conflictError(
    code: "equipment_version_conflict" | "layout_version_conflict",
    actualVersion: number,
  ) {
    return Object.assign(new Error("version conflict"), { code, actualVersion });
  }

  async function stageAndSave(
    replaceSensorConfiguration: EquipmentLifecycleRepository["replaceSensorConfiguration"],
  ) {
    const draft = createLayoutDraft({
      id: "draft-showcase-kk2",
      equipmentId: equipment.id,
      placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
      createdAt: "2026-09-10T16:00:00.000Z",
    });
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    const callbacks = {
      onModeChange: vi.fn(),
      onSelect: vi.fn(),
      onEquipmentChange: vi.fn(),
      onDraftChange: vi.fn(),
    };
    render(
      <CameraScopedLayoutEditor
        {...editorProps([initialChannel])}
        {...callbacks}
        repository={repository}
        lifecycleRepository={{ replaceSensorConfiguration } as unknown as EquipmentLifecycleRepository}
      />,
    );
    const manager = await screen.findByTestId("mock-placement-manager");
    fireEvent.click(screen.getByRole("button", { name: "stage edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));
    return { draft, manager, callbacks };
  }

  it("keeps the staged work after a refused save and saves it over the other change when the operator confirms", async () => {
    const savedEquipment = { ...equipment, version: 8 };
    // the third answer needs the draft the editor loaded, so it is filled in after the first save
    const saved: { value?: Awaited<ReturnType<EquipmentLifecycleRepository["replaceSensorConfiguration"]>> } =
      {};
    const replace = vi
      .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 7))
      .mockRejectedValueOnce(conflictError("layout_version_conflict", 4))
      .mockImplementationOnce(async () => {
        if (!saved.value) throw new Error("the saved configuration was not prepared");
        return saved.value;
      });
    const { draft, manager, callbacks } = await stageAndSave(replace);
    const savedDraft = { ...draft, version: 5, placements: [{ sensorId: "106-03", x: 0.77, y: 0.3 }] };
    saved.value = {
      equipment: savedEquipment,
      draft: savedDraft,
      bindings: [{ ...binding, label: "Staged label", version: 2 }],
    };

    const alert = await screen.findByTestId("layout-version-conflict");
    expect(alert).toHaveTextContent("Конфігурацію змінив інший оператор · актуальна версія 7.");
    expect(alert).toHaveTextContent("Ваші зміни залишилися на екрані й ще не збережені.");
    // nothing is lost and nothing more is written until the operator chooses
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(manager).toHaveAttribute("data-x", "0.77");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace.mock.calls[0].slice(0, 3)).toEqual([equipment.id, equipment.version, draft.version]);
    expect(callbacks.onModeChange).not.toHaveBeenCalled();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Зберегти мої зміни поверх" }));
    expect(confirm).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(replace).toHaveBeenCalledTimes(3));
    // the equipment's current version from the first refusal, then the scheme's from the second
    expect(replace.mock.calls[1].slice(0, 3)).toEqual([equipment.id, 7, draft.version]);
    expect(replace.mock.calls[2].slice(0, 3)).toEqual([equipment.id, 7, 4]);
    // the same staged configuration was sent every time
    expect(replace.mock.calls[2][3]).toEqual(replace.mock.calls[0][3]);
    await waitFor(() => expect(screen.queryByTestId("layout-version-conflict")).not.toBeInTheDocument());
    expect(callbacks.onEquipmentChange).toHaveBeenLastCalledWith(savedEquipment);
    expect(callbacks.onDraftChange).toHaveBeenLastCalledWith(savedDraft);
    expect(callbacks.onModeChange).toHaveBeenLastCalledWith("view");
    expect(screen.getByRole("status")).toHaveTextContent("Конфігурацію 1 датчиків збережено.");
  });

  it("writes nothing when the operator refuses to save over the other change", async () => {
    const replace = vi
      .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
      .mockRejectedValue(conflictError("layout_version_conflict", 2));
    const { manager } = await stageAndSave(replace);

    await screen.findByTestId("layout-version-conflict");
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Зберегти мої зміни поверх" }));

    expect(replace).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("layout-version-conflict")).toBeInTheDocument();
    expect(manager).toHaveAttribute("data-label", "Staged label");
  });

  it("shows the conflict again, still with the work kept, when the server keeps refusing", async () => {
    const replace = vi
      .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 7))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 8))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 9))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 10));
    const { manager } = await stageAndSave(replace);

    await screen.findByTestId("layout-version-conflict");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Зберегти мої зміни поверх" }));

    // one confirmed save tries three times and stops; it does not chase a busy colleague forever
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(4));
    expect(await screen.findByTestId("layout-version-conflict")).toHaveTextContent("актуальна версія 10");
    expect(manager).toHaveAttribute("data-label", "Staged label");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Зберегти мої зміни поверх" })).toBeEnabled(),
    );
  });
});
