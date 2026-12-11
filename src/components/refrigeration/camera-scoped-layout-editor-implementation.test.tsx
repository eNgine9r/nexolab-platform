import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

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
  CameraScopedImageCanvas: ({
    visibleSensors,
    placementBySensorId,
    mode,
    onMarkerKeyDown,
    markerSize,
  }: {
    visibleSensors: readonly { id: string; label: string }[];
    placementBySensorId: ReadonlyMap<string, { x: number; y: number }>;
    mode: "view" | "edit";
    onMarkerKeyDown: (event: unknown, sensorId: string) => void;
    markerSize?: { scope: string; percent: number; onChange: (percent: number) => void };
  }) => (
    <div
      data-testid="mock-camera-canvas"
      data-mode={mode}
      data-marker-size={markerSize?.percent}
      data-marker-scope={markerSize?.scope}
      data-labels={visibleSensors.map((sensor) => sensor.label).join("|")}
      data-x={visibleSensors.map((sensor) => placementBySensorId.get(sensor.id)?.x ?? "").join("|")}
    >
      <button
        type="button"
        onClick={() =>
          onMarkerKeyDown(
            { key: "ArrowRight", shiftKey: true, preventDefault: () => undefined },
            visibleSensors[0]?.id ?? "",
          )
        }
      >
        nudge first marker
      </button>
      <button type="button" onClick={() => markerSize?.onChange(markerSize.percent + 5)}>
        bigger markers
      </button>
    </div>
  ),
}));

vi.mock("@/components/refrigeration/sensor-placement-manager", () => ({
  SensorPlacementManager: ({
    configuration,
    onConfigurationChange,
    onEditingSensorIdChange,
    totalSlots,
  }: {
    configuration: readonly StagedSensorConfiguration[];
    onConfigurationChange: (next: StagedSensorConfiguration[]) => void;
    onEditingSensorIdChange?: (sensorId: string | null) => void;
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
        <button type="button" onClick={() => onEditingSensorIdChange?.(sensor?.id ?? null)}>
          edit first sensor
        </button>
        <button type="button" onClick={() => onConfigurationChange([])}>
          remove all sensors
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

describe("CameraScopedLayoutEditor current version after a conflict (#2173)", () => {
  afterEach(() => vi.restoreAllMocks());

  const baseDraft = createLayoutDraft({
    id: "draft-showcase-kk2",
    equipmentId: equipment.id,
    placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
    createdAt: "2026-09-10T16:00:00.000Z",
  });
  // what the colleague saved meanwhile: another label and another place for the same sensor
  const colleagueDraft = { ...baseDraft, version: 5, placements: [{ sensorId: "106-03", x: 0.4, y: 0.3 }] };
  const colleagueBindings: SensorBinding[] = [{ ...binding, label: "Colleague label", version: 2 }];

  function conflictError(
    code: "equipment_version_conflict" | "layout_version_conflict",
    actualVersion: number,
  ) {
    return Object.assign(new Error("version conflict"), { code, actualVersion });
  }

  async function refusedSave(
    options: {
      replace?: Mock<EquipmentLifecycleRepository["replaceSensorConfiguration"]>;
      listBindings?: Mock<EquipmentLifecycleRepository["listBindings"]>;
    } = {},
  ) {
    const replace =
      options.replace ??
      vi
        .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
        .mockRejectedValue(conflictError("equipment_version_conflict", 7));
    const listBindings =
      options.listBindings ??
      vi.fn<EquipmentLifecycleRepository["listBindings"]>().mockResolvedValue(colleagueBindings);
    // the editor loads the scheme once; every later read returns what the colleague saved
    const getDraft = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, value: baseDraft })
      .mockResolvedValue({ ok: true, value: colleagueDraft });
    // a repository with reads only: any write to the scheme would fail the test
    const repository = { getDraft } as unknown as InMemoryRefrigerationLayoutRepository;
    const callbacks = {
      onModeChange: vi.fn(),
      onSelect: vi.fn(),
      onEquipmentChange: vi.fn(),
      onDraftChange: vi.fn(),
      onCurrentVersionAccepted: vi.fn(),
    };
    const props = {
      ...editorProps([initialChannel]),
      ...callbacks,
      repository,
      lifecycleRepository: {
        replaceSensorConfiguration: replace,
        listBindings,
      } as unknown as EquipmentLifecycleRepository,
    };
    const view = render(<CameraScopedLayoutEditor {...props} />);
    const manager = await screen.findByTestId("mock-placement-manager");
    fireEvent.click(screen.getByRole("button", { name: "stage edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));
    await screen.findByTestId("layout-version-conflict");
    return { manager, callbacks, props, view, replace, listBindings, getDraft };
  }

  it("shows the saved version read-only and returns to the kept work", async () => {
    const { manager, callbacks, replace, listBindings, getDraft } = await refusedSave();
    const canvas = screen.getByTestId("mock-camera-canvas");
    expect(canvas).toHaveAttribute("data-labels", "Staged label");
    // the old advice to reload the page (and lose the work) is gone
    expect(screen.getByTestId("layout-version-conflict")).not.toHaveTextContent("оновіть сторінку");

    fireEvent.click(screen.getByRole("button", { name: "Переглянути актуальну схему" }));
    const current = await screen.findByTestId("layout-current-version");
    expect(current).toHaveTextContent("На фото зараз збережена схема · версія 5 · датчиків: 1.");
    expect(current).toHaveTextContent("ваші зміни не втрачено");
    expect(screen.getByTestId("layout-current-version-differences")).toHaveTextContent(
      "«Colleague label»: у вас підпис «Staged label», у вас інше місце на фото",
    );
    // the photo shows the colleague's label and place, and takes no editing
    expect(canvas).toHaveAttribute("data-mode", "view");
    expect(canvas).toHaveAttribute("data-labels", "Colleague label");
    expect(canvas).toHaveAttribute("data-x", "0.4");
    fireEvent.click(screen.getByRole("button", { name: "nudge first marker" }));
    expect(canvas).toHaveAttribute("data-x", "0.4");
    // the staged work is out of sight, not gone; nothing can be saved or cancelled from the look
    expect(screen.getByTestId("layout-own-changes")).not.toBeVisible();
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(manager).toHaveAttribute("data-x", "0.77");
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Скасувати редагування" })).toBeDisabled();
    // the look read the scheme and the sensors of this cabinet and wrote nothing
    expect(getDraft).toHaveBeenCalledTimes(2);
    // both reads ask for the server's current state, past the client caches
    expect(getDraft).toHaveBeenLastCalledWith(equipment.id, { fresh: true });
    expect(listBindings).toHaveBeenCalledTimes(1);
    expect(listBindings).toHaveBeenCalledWith(equipment.id, false, { fresh: true });
    expect(replace).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Повернутися до моїх змін" }));
    expect(screen.queryByTestId("layout-current-version")).not.toBeInTheDocument();
    expect(canvas).toHaveAttribute("data-mode", "edit");
    expect(canvas).toHaveAttribute("data-labels", "Staged label");
    expect(canvas).toHaveAttribute("data-x", "0.77");
    expect(screen.getByTestId("layout-own-changes")).toBeVisible();
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeEnabled();
    expect(screen.getByTestId("layout-version-conflict")).toBeInTheDocument();
    // opening and closing the look changed nothing outside the editor
    expect(replace).toHaveBeenCalledTimes(1);
    expect(callbacks.onCurrentVersionAccepted).not.toHaveBeenCalled();
    expect(callbacks.onEquipmentChange).not.toHaveBeenCalled();
    expect(callbacks.onDraftChange).not.toHaveBeenCalled();
    expect(callbacks.onModeChange).not.toHaveBeenCalled();
  });

  it("says that the read failed inside the conflict and reads again on retry", async () => {
    const listBindings = vi
      .fn<EquipmentLifecycleRepository["listBindings"]>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue(colleagueBindings);
    const { manager } = await refusedSave({ listBindings });

    fireEvent.click(screen.getByRole("button", { name: "Переглянути актуальну схему" }));
    const failure = await screen.findByTestId("layout-current-version-error");
    expect(failure).toHaveTextContent("Не вдалося завантажити актуальну схему. Ваші зміни не втрачено");
    expect(screen.getByTestId("layout-version-conflict")).toContainElement(failure);
    expect(screen.queryByTestId("layout-current-version")).not.toBeInTheDocument();
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(screen.getByTestId("mock-camera-canvas")).toHaveAttribute("data-labels", "Staged label");

    fireEvent.click(screen.getByRole("button", { name: "Повторити завантаження" }));
    expect(await screen.findByTestId("layout-current-version")).toHaveTextContent("версія 5");
    expect(screen.queryByTestId("layout-current-version-error")).not.toBeInTheDocument();
    expect(listBindings).toHaveBeenCalledTimes(2);
  });

  it("keeps the work when the operator declines the current version, then takes it without writing", async () => {
    const { manager, callbacks, props, view, replace } = await refusedSave();
    fireEvent.click(screen.getByRole("button", { name: "Переглянути актуальну схему" }));
    await screen.findByTestId("layout-current-version");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Працювати з актуальною версією" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toContain("Ваші незбережені зміни датчиків цієї схеми буде відкинуто");
    // declined: the look stays open and the staged work is intact
    expect(screen.getByTestId("layout-current-version")).toBeInTheDocument();
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(manager).toHaveAttribute("data-x", "0.77");
    expect(callbacks.onCurrentVersionAccepted).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Працювати з актуальною версією" }));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("layout-version-conflict")).not.toBeInTheDocument();
    // the editor now works on what the colleague saved; the sensor list starts afresh on it
    const taken = screen.getByTestId("mock-placement-manager");
    expect(taken).toHaveAttribute("data-label", "Colleague label");
    expect(taken).toHaveAttribute("data-x", "0.4");
    expect(screen.getByTestId("layout-own-changes")).toBeVisible();
    expect(screen.getByText("Чернетка v5")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Відкрито актуальну версію схеми v5. Ваші незбережені зміни відкинуто, на сервер нічого не записано.",
    );
    // taking the version wrote nothing; the page learns the equipment version the refusal reported
    expect(replace).toHaveBeenCalledTimes(1);
    expect(callbacks.onCurrentVersionAccepted).toHaveBeenCalledTimes(1);
    expect(callbacks.onCurrentVersionAccepted).toHaveBeenCalledWith({ ...equipment, version: 7 });
    expect(callbacks.onEquipmentChange).not.toHaveBeenCalled();
    expect(callbacks.onDraftChange).not.toHaveBeenCalled();
    expect(callbacks.onModeChange).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();

    // the next save of a new change goes out with the versions the editor has just taken
    view.rerender(<CameraScopedLayoutEditor {...props} equipment={{ ...equipment, version: 7 }} />);
    fireEvent.click(screen.getByRole("button", { name: "stage edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(2));
    expect(replace.mock.calls[1].slice(0, 3)).toEqual([equipment.id, 7, 5]);
  });

  it("closes the look at a version that a repeated refusal has made outdated", async () => {
    const replace = vi
      .fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>()
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 7))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 8))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 9))
      .mockRejectedValueOnce(conflictError("equipment_version_conflict", 10));
    const { manager } = await refusedSave({ replace });
    fireEvent.click(screen.getByRole("button", { name: "Переглянути актуальну схему" }));
    await screen.findByTestId("layout-current-version");

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Зберегти мої зміни поверх" }));
    expect(confirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(4));

    expect(await screen.findByTestId("layout-version-conflict")).toHaveTextContent("актуальна версія 10");
    await waitFor(() => expect(screen.queryByTestId("layout-current-version")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Переглянути актуальну схему" })).toBeInTheDocument();
    expect(manager).toHaveAttribute("data-label", "Staged label");
    expect(screen.getByTestId("mock-camera-canvas")).toHaveAttribute("data-labels", "Staged label");
  });

  it("does not show a late answer on the cabinet the operator moved to", async () => {
    const answer: { resolve?: (value: SensorBinding[]) => void } = {};
    const listBindings = vi.fn<EquipmentLifecycleRepository["listBindings"]>().mockImplementation(
      () =>
        new Promise<SensorBinding[]>((resolve) => {
          answer.resolve = resolve;
        }),
    );
    const { props, view } = await refusedSave({ listBindings });
    fireEvent.click(screen.getByRole("button", { name: "Переглянути актуальну схему" }));
    await waitFor(() => expect(answer.resolve).toBeDefined());
    expect(screen.getByRole("button", { name: "Завантаження актуальної схеми…" })).toBeInTheDocument();

    view.rerender(
      <CameraScopedLayoutEditor {...props} equipment={{ ...equipment, id: "showcase-kk3", name: "KK3" }} />,
    );
    await act(async () => {
      answer.resolve?.(colleagueBindings);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByRole("button", { name: "Переглянути актуальну схему" })).toBeInTheDocument();
    expect(screen.queryByTestId("layout-current-version")).not.toBeInTheDocument();
    expect(screen.getByTestId("mock-camera-canvas")).toHaveAttribute("data-labels", "Staged label");
  });
});

describe("CameraScopedLayoutEditor marker size (#2274, SL-02)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function setup(options: { display?: boolean; mode?: "view" | "edit" } = {}) {
    const base = createLayoutDraft({
      id: "draft-showcase-kk2",
      equipmentId: equipment.id,
      placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
      createdAt: "2026-09-10T16:00:00.000Z",
    });
    const draft =
      options.display === false
        ? base
        : {
            ...base,
            display: { markerMode: "compact" as const, markerSizePercent: 75, markerSizeOverrides: {} },
          };
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    const replace = vi.fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>(async () => ({
      equipment: { ...equipment, version: equipment.version + 1 },
      draft: {
        ...draft,
        version: draft.version + 1,
        display: { markerMode: "compact" as const, markerSizePercent: 80, markerSizeOverrides: {} },
      },
      bindings,
    }));
    render(
      <CameraScopedLayoutEditor
        {...editorProps([initialChannel])}
        mode={options.mode ?? "edit"}
        onModeChange={vi.fn()}
        onSelect={vi.fn()}
        onEquipmentChange={vi.fn()}
        onDraftChange={vi.fn()}
        repository={repository}
        lifecycleRepository={
          { replaceSensorConfiguration: replace } as unknown as EquipmentLifecycleRepository
        }
      />,
    );
    return { replace };
  }

  it("changes the scheme's size in the draft and saves it with the scheme", async () => {
    const { replace } = setup();
    const canvas = await screen.findByTestId("mock-camera-canvas");
    await waitFor(() => expect(canvas).toHaveAttribute("data-marker-size", "75"));
    expect(canvas).toHaveAttribute("data-marker-scope", "scheme");
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "bigger markers" }));
    expect(canvas).toHaveAttribute("data-marker-size", "80");
    // a size change alone is unsaved work
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));

    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace.mock.calls[0][4]).toMatchObject({ markerSizePercent: 80 });
    // nothing is kept in the browser for an editor's change: the scheme carries it
    expect(window.localStorage.length).toBe(0);
  });

  it("returns to the saved size when the editor cancels", async () => {
    setup();
    const canvas = await screen.findByTestId("mock-camera-canvas");
    await waitFor(() => expect(canvas).toHaveAttribute("data-marker-size", "75"));
    fireEvent.click(screen.getByRole("button", { name: "bigger markers" }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Скасувати редагування" }));
    await waitFor(() => expect(canvas).toHaveAttribute("data-marker-size", "75"));
  });

  it("lets a viewer change only their own size, kept in the browser and never sent", async () => {
    const { replace } = setup({ mode: "view" });
    const canvas = await screen.findByTestId("mock-camera-canvas");
    await waitFor(() => expect(canvas).toHaveAttribute("data-marker-size", "75"));
    expect(canvas).toHaveAttribute("data-marker-scope", "view");
    fireEvent.click(screen.getByRole("button", { name: "bigger markers" }));
    expect(canvas).toHaveAttribute("data-marker-size", "80");
    expect(window.localStorage.getItem(`nexolab:scheme-marker-size:${equipment.id}`)).toBe("80");
    expect(replace).not.toHaveBeenCalled();
  });

  it("with a Telemetry Service that does not keep the size, changes only the own size", async () => {
    const { replace } = setup({ display: false });
    const canvas = await screen.findByTestId("mock-camera-canvas");
    await waitFor(() => expect(canvas).toHaveAttribute("data-marker-size", "100"));
    expect(canvas).toHaveAttribute("data-marker-scope", "view");
    fireEvent.click(screen.getByRole("button", { name: "bigger markers" }));
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("CameraScopedLayoutEditor individual marker size (#2275, SL-03)", () => {
  afterEach(() => vi.restoreAllMocks());

  function setup(overrides: Record<string, number> = {}) {
    const draft = {
      ...createLayoutDraft({
        id: "draft-showcase-kk2",
        equipmentId: equipment.id,
        placements: [{ sensorId: "106-03", x: 0.2, y: 0.3 }],
        createdAt: "2026-09-10T16:00:00.000Z",
      }),
      display: { markerMode: "compact" as const, markerSizePercent: 90, markerSizeOverrides: overrides },
    };
    const repository = new InMemoryRefrigerationLayoutRepository({ drafts: [draft] });
    const replace = vi.fn<EquipmentLifecycleRepository["replaceSensorConfiguration"]>(async () => ({
      equipment: { ...equipment, version: equipment.version + 1 },
      draft: { ...draft, version: draft.version + 1 },
      bindings,
    }));
    render(
      <CameraScopedLayoutEditor
        {...editorProps([initialChannel])}
        onModeChange={vi.fn()}
        onSelect={vi.fn()}
        onEquipmentChange={vi.fn()}
        onDraftChange={vi.fn()}
        repository={repository}
        lifecycleRepository={
          { replaceSensorConfiguration: replace } as unknown as EquipmentLifecycleRepository
        }
      />,
    );
    return { replace };
  }

  it("gives the selected marker its own size, which replaces the scheme size and is saved with the scheme", async () => {
    const { replace } = setup();
    await screen.findByTestId("mock-placement-manager");
    expect(screen.queryByTestId("marker-size-override")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "edit first sensor" }));

    const panel = await screen.findByTestId("marker-size-override");
    expect(panel).toHaveTextContent("Як у схемі (90%)");
    const slider = screen.getByRole("slider", { name: /Власний розмір маркера/ });
    expect(slider).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Власний" }));
    expect(slider).toBeEnabled();
    fireEvent.change(slider, { target: { value: "125" } });
    expect(panel).toHaveTextContent("125%");

    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace.mock.calls[0][4]).toMatchObject({
      markerSizePercent: 90,
      markerSizeOverrides: { "106-03": 125 },
    });
  });

  it("drops a removed marker's saved own size even when no size control was touched", async () => {
    const { replace } = setup({ "106-03": 130 });
    await screen.findByTestId("mock-placement-manager");
    fireEvent.click(screen.getByRole("button", { name: "remove all sensors" }));
    fireEvent.click(screen.getByRole("button", { name: "Зберегти всі зміни" }));
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace.mock.calls[0][4]).toMatchObject({ markerSizePercent: 90, markerSizeOverrides: {} });
  });

  it("returns a marker to the scheme size", async () => {
    setup();
    await screen.findByTestId("mock-placement-manager");
    fireEvent.click(screen.getByRole("button", { name: "edit first sensor" }));
    fireEvent.click(await screen.findByRole("radio", { name: "Власний" }));
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /Повернути маркер .* до розміру схеми/ }));
    expect(screen.getByRole("radio", { name: "Як у схемі (90%)" })).toBeChecked();
    // nothing differs from the saved scheme any more
    expect(screen.getByRole("button", { name: "Зберегти всі зміни" })).toBeDisabled();
  });
});
