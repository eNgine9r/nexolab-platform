"use client";

import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Grid3X3, LoaderCircle, Pencil, Save, X } from "lucide-react";

import { CameraScopedImageCanvas } from "@/components/refrigeration/camera-scoped-image-canvas";
import { MarkerSizeOverride } from "@/components/refrigeration/marker-size-override";
import {
  compareLayoutVersions,
  layoutVersionDifferenceText,
} from "@/components/refrigeration/layout-version-comparison";
import { RefrigerationIconButton } from "@/components/refrigeration/refrigeration-icon-button";
import { SensorPlacementManager } from "@/components/refrigeration/sensor-placement-manager";
import type { RefrigerationEquipment, RefrigerationSensor } from "@/data/refrigeration";
import type {
  AvailableSensor,
  EquipmentLifecycleRepository,
  SensorBinding,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import {
  applySnap,
  type LayoutPlacement,
  type NormalizedPoint,
  type SnapMode,
} from "@/features/refrigeration/layout-editor";
import type {
  RefrigerationLayoutDraft,
  RefrigerationLayoutRepository,
} from "@/features/refrigeration/layout-repository";
import {
  addChannelToConfiguration,
  availableSensorSnapPoints,
  buildStagedSensorConfiguration,
  configurationPayload,
  configurationsEqual,
  moveConfiguredSensor,
  refreshStagedSensorChannelMetadata,
  MAX_SENSOR_SLOT_CAPACITY,
  type StagedSensorConfiguration,
} from "@/features/refrigeration/sensor-configuration";
import {
  DEFAULT_LAYOUT_DISPLAY,
  clampMarkerSize,
  layoutDisplayEqual,
  pruneMarkerSizeOverrides,
  withMarkerSizeOverride,
  type LayoutDisplaySettings,
} from "@/features/refrigeration/marker-size";
import { compactSensorLabel } from "@/features/refrigeration/compact-sensor-label";
import { useViewerMarkerSize } from "@/features/refrigeration/use-viewer-marker-size";
import { isLeaveConfirmed, useUnsavedChanges } from "@/features/navigation/unsaved-changes";

export type CameraScopedLayoutEditorProps = {
  equipment: RefrigerationEquipment;
  organizationId: string | null;
  visibleSensors: RefrigerationSensor[];
  selectedId: string | null;
  mode: "view" | "edit";
  onModeChange: (mode: "view" | "edit") => void;
  onSelect: (sensorId: string) => void;
  repository: RefrigerationLayoutRepository;
  lifecycleRepository: EquipmentLifecycleRepository;
  channels: readonly AvailableSensor[];
  bindings: readonly SensorBinding[];
  onEquipmentChange: (equipment: RefrigerationEquipment) => void;
  onDraftChange: (draft: RefrigerationLayoutDraft) => void;
  /**
   * #2173: the operator chose to work with the version another operator saved. Nothing was written; the owner
   * of the equipment record takes the version the server reported and reloads what it shows around the editor.
   */
  onCurrentVersionAccepted?: (equipment: RefrigerationEquipment) => void;
  onRefreshChannels?: () => void | Promise<void>;
  /** #2276: opens a sensor's chart from its marker details. */
  onOpenChart?: (sensorId: string) => void;
};

/** #2173: the scheme another operator saved, read for a look; the operator's own staged work is untouched. */
type CurrentVersionView = { equipmentId: string } & (
  | { state: "loading" }
  | { state: "failed" }
  | { state: "open"; draft: RefrigerationLayoutDraft; configuration: StagedSensorConfiguration[] }
);

type DragState = {
  sensorId: string;
  pointerId: number;
  offset: NormalizedPoint;
};

export function CameraScopedLayoutEditor({
  equipment,
  organizationId,
  visibleSensors,
  selectedId,
  mode,
  onModeChange,
  onSelect,
  repository,
  lifecycleRepository,
  channels,
  bindings,
  onEquipmentChange,
  onDraftChange,
  onCurrentVersionAccepted,
  onRefreshChannels,
  onOpenChart,
}: CameraScopedLayoutEditorProps) {
  const [draft, setDraft] = useState<RefrigerationLayoutDraft | null>(null);
  const [persisted, setPersisted] = useState<StagedSensorConfiguration[]>([]);
  // #2274 (SL-02): the scheme's marker size, edited with the draft, and the viewer's own size (browser only)
  const [display, setDisplay] = useState<LayoutDisplaySettings>(DEFAULT_LAYOUT_DISPLAY);
  const [ownViewerSize, setOwnViewerSize] = useViewerMarkerSize(equipment.id);
  const [configuration, setConfiguration] = useState<StagedSensorConfiguration[]>([]);
  const [editingSensorId, setEditingSensorId] = useState<string | null>(null);
  const [pendingChannelId, setPendingChannelId] = useState<string | null>(null);
  const [snapMode, setSnapMode] = useState<SnapMode>("none");
  const [state, setState] = useState<"loading" | "ready" | "saving">("loading");
  const [error, setError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  // #2170: a refused save (another operator saved first) with the current versions the server reported
  const [conflict, setConflict] = useState<{
    equipmentVersion: number;
    draftVersion: number;
    reportedVersion: number | null;
  } | null>(null);
  const [storedCurrentView, setCurrentView] = useState<CurrentVersionView | null>(null);
  // a look read for one cabinet is never shown on another
  const currentView = storedCurrentView?.equipmentId === equipment.id ? storedCurrentView : null;
  const currentViewRequestRef = useRef(0);
  // the sensor list keeps its own unfinished input (a rename, an undo); taking another version starts it afresh
  const [ownWorkEpoch, setOwnWorkEpoch] = useState(0);
  const equipmentIdRef = useRef(equipment.id);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const channelsRef = useRef(channels);
  const bindingsRef = useRef(bindings);
  const hydratedBindingKeyRef = useRef<string | null>(null);

  const persistedDisplay = draft?.display ?? DEFAULT_LAYOUT_DISPLAY;
  // an older Telemetry Service does not keep the size; then the control changes only the viewer's own size
  const schemeMarkerSizeSupported = draft?.display !== undefined;
  // #2275: own sizes of markers no longer on the scheme are dropped, also when only the markers changed
  const displayToSave = pruneMarkerSizeOverrides(
    display,
    configuration.map((sensor) => sensor.id),
  );
  const displayDirty = schemeMarkerSizeSupported && !layoutDisplayEqual(displayToSave, persistedDisplay);
  const dirty = !configurationsEqual(configuration, persisted) || displayDirty;
  const bindingHydrationKey = useMemo(() => sensorBindingHydrationKey(bindings), [bindings]);

  useEffect(() => {
    channelsRef.current = channels;
    bindingsRef.current = bindings;
  }, [bindings, channels]);

  useEffect(() => {
    equipmentIdRef.current = equipment.id;
  }, [equipment.id]);

  useEffect(() => {
    if (dirty || hydratedBindingKeyRef.current === bindingHydrationKey) return;
    let cancelled = false;
    const failed = () => {
      if (cancelled) return;
      setError("Не вдалося завантажити чернетку схеми.");
      setState("ready");
    };
    void repository
      .getDraft(equipment.id)
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          failed();
          return;
        }
        const next = buildStagedSensorConfiguration(
          bindingsRef.current,
          channelsRef.current,
          result.value.placements,
        );
        hydratedBindingKeyRef.current = bindingHydrationKey;
        setDraft(result.value);
        setDisplay(result.value.display ?? DEFAULT_LAYOUT_DISPLAY);
        setPersisted(next);
        setConfiguration(next);
        setState("ready");
      })
      .catch(failed);
    return () => {
      cancelled = true;
    };
  }, [bindingHydrationKey, dirty, equipment.id, loadAttempt, repository]);

  const visibleConfiguration = useMemo(
    () => refreshStagedSensorChannelMetadata(configuration, channels),
    [channels, configuration],
  );
  const editingSensor = visibleConfiguration.find((sensor) => sensor.id === editingSensorId) ?? null;
  const placementBySensorId = useMemo<ReadonlyMap<string, LayoutPlacement>>(
    () =>
      new Map(
        visibleConfiguration.map((sensor) => [sensor.id, { sensorId: sensor.id, x: sensor.x, y: sensor.y }]),
      ),
    [visibleConfiguration],
  );
  const snapSlots = useMemo(() => visibleConfiguration.map(({ x, y }) => ({ x, y })), [visibleConfiguration]);
  const placementSnapSlots = useMemo(
    () => availableSensorSnapPoints(visibleConfiguration, MAX_SENSOR_SLOT_CAPACITY),
    [visibleConfiguration],
  );
  const viewSensorIds = useMemo(() => new Set(visibleSensors.map((sensor) => sensor.id)), [visibleSensors]);
  const canvasSensors = useMemo(
    () =>
      mode === "edit"
        ? visibleConfiguration
        : visibleConfiguration.filter((sensor) => viewSensorIds.has(sensor.id)),
    [mode, viewSensorIds, visibleConfiguration],
  );

  // #2173: while the saved version is on the screen the canvas shows it read-only; the staged work is kept aside
  const currentConfiguration = useMemo(
    () =>
      currentView?.state === "open"
        ? refreshStagedSensorChannelMetadata(currentView.configuration, channels)
        : null,
    [channels, currentView],
  );
  const currentPlacementBySensorId = useMemo<ReadonlyMap<string, LayoutPlacement>>(
    () =>
      new Map(
        (currentConfiguration ?? []).map((sensor) => [
          sensor.id,
          { sensorId: sensor.id, x: sensor.x, y: sensor.y },
        ]),
      ),
    [currentConfiguration],
  );
  const currentDifferences = useMemo(
    () => (currentConfiguration ? compareLayoutVersions(visibleConfiguration, currentConfiguration) : []),
    [currentConfiguration, visibleConfiguration],
  );
  const shownCurrent =
    currentView?.state === "open" && currentConfiguration
      ? { draft: currentView.draft, sensors: currentConfiguration }
      : null;
  const viewingCurrent = shownCurrent !== null;

  const editsSchemeMarkerSize = mode === "edit" && !viewingCurrent && schemeMarkerSizeSupported;
  const shownDisplay = shownCurrent
    ? (shownCurrent.draft.display ?? DEFAULT_LAYOUT_DISPLAY)
    : editsSchemeMarkerSize
      ? display
      : persistedDisplay;
  const markerSize = {
    scope: editsSchemeMarkerSize ? ("scheme" as const) : ("view" as const),
    percent: editsSchemeMarkerSize
      ? display.markerSizePercent
      : (ownViewerSize ?? shownDisplay.markerSizePercent),
    schemePercent: shownDisplay.markerSizePercent,
    overrides: shownDisplay.markerSizeOverrides,
    onChange: (percent: number) => {
      const size = clampMarkerSize(percent);
      if (editsSchemeMarkerSize) {
        setDisplay((current) => ({ ...current, markerSizePercent: size }));
        return;
      }
      // the viewer's own size; the scheme's size itself means «follow the scheme»
      setOwnViewerSize(size === shownDisplay.markerSizePercent ? null : size);
    },
  };

  // #1918: in-app navigation (back link, tabs, sidebar) asks before discarding these edits
  useUnsavedChanges(dirty);

  useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // #2208: the question was already answered on Back
      if (isLeaveConfirmed()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  const updateConfiguration = (next: StagedSensorConfiguration[]) => {
    setConfiguration(next);
    setError(null);
    setNotice(null);
    if (editingSensorId && !next.some((sensor) => sensor.id === editingSensorId)) {
      setEditingSensorId(null);
    }
  };

  const closeCurrentView = () => {
    currentViewRequestRef.current += 1;
    setCurrentView(null);
  };

  /** Reads the saved scheme and its sensors for a look. Read-only: the staged work is not touched. */
  const viewCurrentVersion = async () => {
    if (currentView?.state === "loading") return;
    const requestedFor = equipment.id;
    const request = (currentViewRequestRef.current += 1);
    const stillWanted = () =>
      currentViewRequestRef.current === request && equipmentIdRef.current === requestedFor;
    setCurrentView({ equipmentId: requestedFor, state: "loading" });
    try {
      const [draftResult, currentBindings] = await Promise.all([
        // past the client caches: after a refusal they still hold what this operator opened
        repository.getDraft(requestedFor, { fresh: true }),
        lifecycleRepository.listBindings(requestedFor, false, { fresh: true }),
      ]);
      if (!stillWanted()) return;
      if (!draftResult.ok) {
        setCurrentView({ equipmentId: requestedFor, state: "failed" });
        return;
      }
      setCurrentView({
        equipmentId: requestedFor,
        state: "open",
        draft: draftResult.value,
        configuration: buildStagedSensorConfiguration(
          currentBindings,
          channelsRef.current,
          draftResult.value.placements,
        ),
      });
    } catch {
      if (stillWanted()) setCurrentView({ equipmentId: requestedFor, state: "failed" });
    }
  };

  /** Takes the saved version as the scheme to work on. Writes nothing to the server. */
  const acceptCurrentVersion = () => {
    if (currentView?.state !== "open" || state === "saving") return;
    const discardsOwnWork =
      dirty &&
      (!configurationsEqual(configuration, currentView.configuration) ||
        (displayDirty && !layoutDisplayEqual(display, currentView.draft.display ?? DEFAULT_LAYOUT_DISPLAY)));
    if (
      discardsOwnWork &&
      !window.confirm(
        "Перейти до актуальної версії схеми? Ваші незбережені зміни датчиків цієї схеми буде відкинуто.",
      )
    ) {
      return;
    }
    const next = currentView.configuration.map((sensor) => ({ ...sensor, trend: [...sensor.trend] }));
    const acceptedDraft = currentView.draft;
    const equipmentVersion = conflict?.equipmentVersion ?? equipment.version;
    setDraft(acceptedDraft);
    setDisplay(acceptedDraft.display ?? DEFAULT_LAYOUT_DISPLAY);
    setPersisted(next);
    setConfiguration(next);
    setEditingSensorId(null);
    setPendingChannelId(null);
    setError(null);
    setConflict(null);
    closeCurrentView();
    setOwnWorkEpoch((epoch) => epoch + 1);
    setNotice(
      discardsOwnWork
        ? `Відкрито актуальну версію схеми v${acceptedDraft.version}. Ваші незбережені зміни відкинуто, на сервер нічого не записано.`
        : `Відкрито актуальну версію схеми v${acceptedDraft.version}. На сервер нічого не записано.`,
    );
    onCurrentVersionAccepted?.({ ...equipment, version: equipmentVersion });
  };

  const save = async (overwrite = false) => {
    if (!draft || state === "saving") return;
    if (visibleConfiguration.some((sensor) => !sensor.label.trim())) {
      setError("Кожен датчик повинен мати непорожній підпис маркера.");
      return;
    }
    setState("saving");
    setError(null);
    setNotice(null);
    // #2170: saving over another operator's change uses the versions the server reported in its refusals. One
    // refusal names one current version (the equipment's, then the scheme's), so that save may take three tries.
    let expected = {
      equipment: (overwrite ? conflict?.equipmentVersion : undefined) ?? equipment.version,
      draft: (overwrite ? conflict?.draftVersion : undefined) ?? draft.version,
    };
    const attempts = overwrite ? 3 : 1;
    try {
      for (let attempt = 1; ; attempt += 1) {
        try {
          const result = await lifecycleRepository.replaceSensorConfiguration(
            equipment.id,
            expected.equipment,
            expected.draft,
            configurationPayload(visibleConfiguration),
            displayDirty ? displayToSave : undefined,
          );
          const next = buildStagedSensorConfiguration(result.bindings, channels, result.draft.placements);
          setDraft(result.draft);
          setDisplay(result.draft.display ?? DEFAULT_LAYOUT_DISPLAY);
          setPersisted(next);
          setConfiguration(next);
          setEditingSensorId(null);
          setPendingChannelId(null);
          setConflict(null);
          closeCurrentView();
          onEquipmentChange(result.equipment);
          onDraftChange(result.draft);
          onModeChange("view");
          setNotice(`Конфігурацію ${next.length} датчиків збережено.`);
          return;
        } catch (cause) {
          const typed = cause as Error & { code?: string; actualVersion?: number };
          if (typed.code !== "equipment_version_conflict" && typed.code !== "layout_version_conflict") {
            throw cause;
          }
          const actual = typeof typed.actualVersion === "number" ? typed.actualVersion : null;
          if (actual !== null) {
            expected =
              typed.code === "equipment_version_conflict"
                ? { ...expected, equipment: actual }
                : { ...expected, draft: actual };
          }
          if (actual === null || attempt >= attempts) {
            // nothing was written; the staged work stays on the screen until the operator chooses.
            // A version read before this refusal is no longer the current one, so its look is closed.
            closeCurrentView();
            setConflict({
              equipmentVersion: expected.equipment,
              draftVersion: expected.draft,
              reportedVersion: actual,
            });
            return;
          }
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Конфігурацію датчиків не збережено.");
    } finally {
      setState("ready");
    }
  };

  const saveOverOtherChange = () => {
    if (
      !window.confirm(
        "Зберегти ваші зміни поверх змін іншого оператора? Його зміни датчиків цієї схеми буде замінено вашою конфігурацією.",
      )
    ) {
      return;
    }
    void save(true);
  };

  const cancel = () => {
    // #1918: never discard unsaved work without asking
    if (
      dirty &&
      !window.confirm("Скасувати незбережені зміни схеми? Датчики повернуться до збереженої чернетки.")
    ) {
      return;
    }
    setConfiguration(persisted.map((sensor) => ({ ...sensor, trend: [...sensor.trend] })));
    setDisplay(persistedDisplay);
    setEditingSensorId(null);
    setPendingChannelId(null);
    setError(null);
    setNotice(null);
    setConflict(null);
    closeCurrentView();
    onModeChange("view");
  };

  const editSensor = (sensorId: string) => {
    onSelect(sensorId);
    setEditingSensorId(sensorId);
  };

  const applyMovement = (sensorId: string, point: NormalizedPoint) => {
    const snapped = applySnap(point, snapMode, {
      gridDivisions: 40,
      slots: snapSlots,
    });
    updateConfiguration(moveConfiguredSensor(configuration, sensorId, snapped.x, snapped.y));
  };

  const placePendingChannel = (point: NormalizedPoint) => {
    if (!pendingChannelId) return;
    const channel = channels.find((candidate) => candidate.channelId === pendingChannelId);
    if (!channel || channel.selectable === false) {
      setPendingChannelId(null);
      setError("Вибраний канал більше недоступний для розміщення.");
      return;
    }
    try {
      const added = addChannelToConfiguration(configuration, channel, MAX_SENSOR_SLOT_CAPACITY, equipment.id);
      const snapped = applySnap(point, snapMode, {
        gridDivisions: 40,
        slots: placementSnapSlots,
      });
      const placed = moveConfiguredSensor(added, channel.channelId, snapped.x, snapped.y);
      updateConfiguration(placed);
      onSelect(channel.channelId);
      setPendingChannelId(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не вдалося розмістити датчик.");
    }
  };

  const markerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, sensorId: string) => {
    if (mode !== "edit") return;
    const sensor = configuration.find((candidate) => candidate.id === sensorId);
    if (!sensor) return;
    const step = event.shiftKey ? 0.02 : 0.005;
    const delta = arrowDelta(event.key, step);
    if (!delta) return;
    event.preventDefault();
    applyMovement(sensorId, {
      x: sensor.x + delta.x,
      y: sensor.y + delta.y,
    });
  };

  const markerPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, sensorId: string) => {
    onSelect(sensorId);
    if (mode !== "edit") return;
    const sensor = configuration.find((candidate) => candidate.id === sensorId);
    const point = pointFromPointer(event.clientX, event.clientY, stageRef.current);
    if (!sensor || !point) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      sensorId,
      pointerId: event.pointerId,
      offset: { x: point.x - sensor.x, y: point.y - sensor.y },
    };
  };

  const markerPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || mode !== "edit") return;
    const point = pointFromPointer(event.clientX, event.clientY, stageRef.current);
    if (!point) return;
    event.preventDefault();
    applyMovement(drag.sensorId, {
      x: point.x - drag.offset.x,
      y: point.y - drag.offset.y,
    });
  };

  const markerPointerUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    dragRef.current = null;
  };

  if (state !== "loading" && !draft) {
    // #1918: a failed load used to leave an endless spinner; say so and offer a retry
    return (
      <div
        className="rounded-2xl border border-amber-400/25 bg-amber-500/10 p-6 text-sm text-amber-100"
        role="alert"
        data-testid="layout-editor-load-error"
      >
        <AlertTriangle className="mr-2 inline h-4 w-4" />
        {error ?? "Не вдалося завантажити чернетку схеми."}
        <button
          type="button"
          className="secondary-button mt-3 block"
          onClick={() => {
            setError(null);
            setState("loading");
            hydratedBindingKeyRef.current = null;
            setLoadAttempt((attempt) => attempt + 1);
          }}
        >
          Повторити
        </button>
      </div>
    );
  }

  if (state === "loading" || !draft) {
    return (
      <div className="rounded-2xl border border-cyan-400/15 bg-[#08182e]/90 p-6 text-sm text-cyan-200">
        <LoaderCircle className="mr-2 inline h-4 w-4 animate-spin" />
        Завантаження схеми…
      </div>
    );
  }

  return (
    <div id="layout-editor">
      <div className="rounded-2xl border border-white/[0.08] bg-[#08182e]/90 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-xs font-semibold text-white sm:text-sm">Фото та схема розміщення</h2>
            <span className="rounded-full border border-cyan-400/20 bg-cyan-500/10 px-2 py-0.5 text-[8px] text-cyan-200">
              Чернетка v{draft.version}
            </span>
            {dirty ? (
              <span
                className="h-2 w-2 rounded-full bg-amber-400"
                title="Незбережені зміни"
                role="status"
                aria-label="Незбережені зміни"
              >
                <span className="sr-only">Незбережені зміни</span>
              </span>
            ) : null}
          </div>

          {mode === "view" ? (
            <RefrigerationIconButton
              label="Редагувати схему та датчики"
              onClick={() => onModeChange("edit")}
              tone="info"
              size="lg"
            >
              <Pencil className="h-4 w-4" />
            </RefrigerationIconButton>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <label className="flex h-9 items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-2 text-slate-400">
                <Grid3X3 className="h-3.5 w-3.5" />
                <span className="sr-only">Режим прив’язки</span>
                <select
                  aria-label="Режим прив’язки"
                  value={snapMode}
                  onChange={(event) => setSnapMode(event.target.value as SnapMode)}
                  disabled={viewingCurrent}
                  className="max-w-32 bg-transparent text-[10px] text-slate-300 outline-none"
                >
                  <option value="none">Вільне розміщення</option>
                  <option value="grid">Сітка 40 × 40</option>
                  <option value="slots">Позиції датчиків</option>
                </select>
              </label>
              <RefrigerationIconButton
                label="Зберегти всі зміни"
                onClick={() => void save()}
                disabled={!dirty || state === "saving" || viewingCurrent}
                tone="success"
                size="lg"
              >
                {state === "saving" ? (
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
              </RefrigerationIconButton>
              <RefrigerationIconButton
                label="Скасувати редагування"
                onClick={cancel}
                disabled={viewingCurrent}
                size="lg"
              >
                <X className="h-4 w-4" />
              </RefrigerationIconButton>
            </div>
          )}
        </div>

        {mode === "edit" ? (
          // #2173: kept mounted but out of sight during the look, so an unfinished rename is not lost either
          <div hidden={viewingCurrent} data-testid="layout-own-changes">
            <SensorPlacementManager
              key={ownWorkEpoch}
              equipment={equipment}
              organizationId={organizationId}
              totalSlots={MAX_SENSOR_SLOT_CAPACITY}
              channels={channels}
              configuration={visibleConfiguration}
              editingSensorId={editingSensorId}
              pendingChannelId={pendingChannelId}
              onEditingSensorIdChange={setEditingSensorId}
              onPendingChannelChange={setPendingChannelId}
              onConfigurationChange={updateConfiguration}
              onSelect={onSelect}
              onRefreshChannels={onRefreshChannels}
            />
            {editingSensor && schemeMarkerSizeSupported ? (
              <MarkerSizeOverride
                sensorLabel={compactSensorLabel(editingSensor.label)}
                schemePercent={display.markerSizePercent}
                override={display.markerSizeOverrides[editingSensor.id] ?? null}
                onChange={(size) =>
                  setDisplay((current) => withMarkerSizeOverride(current, editingSensor.id, size))
                }
              />
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mb-2 flex items-start gap-2 rounded-xl border border-rose-400/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        ) : null}

        {conflict ? (
          <div
            role="alert"
            data-testid="layout-version-conflict"
            className="mb-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-100"
          >
            <p className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Конфігурацію змінив інший оператор
                {conflict.reportedVersion !== null ? ` · актуальна версія ${conflict.reportedVersion}` : ""}.
                Ваші зміни залишилися на екрані й ще не збережені.
              </span>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <button
                type="button"
                className="secondary-button"
                disabled={state === "saving"}
                onClick={saveOverOtherChange}
              >
                Зберегти мої зміни поверх
              </button>
              {/* one button for the whole look, so keyboard focus stays on it through loading, a failure and back */}
              <button
                type="button"
                className="secondary-button"
                data-testid="layout-current-version-toggle"
                aria-disabled={currentView?.state === "loading" || state === "saving"}
                onClick={() => {
                  if (currentView?.state === "loading" || state === "saving") return;
                  if (currentView?.state === "open") closeCurrentView();
                  else void viewCurrentVersion();
                }}
              >
                {currentView?.state === "open"
                  ? "Повернутися до моїх змін"
                  : currentView?.state === "loading"
                    ? "Завантаження актуальної схеми…"
                    : currentView?.state === "failed"
                      ? "Повторити завантаження"
                      : "Переглянути актуальну схему"}
              </button>
              {currentView?.state === "open" ? (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={state === "saving"}
                  onClick={acceptCurrentVersion}
                >
                  Працювати з актуальною версією
                </button>
              ) : null}
            </div>
            {currentView?.state === "failed" ? (
              <p className="mt-2 text-[11px] leading-4" data-testid="layout-current-version-error">
                Не вдалося завантажити актуальну схему. Ваші зміни не втрачено — спробуйте ще раз.
              </p>
            ) : null}
            {shownCurrent ? (
              <div className="mt-2 text-[11px] leading-4" data-testid="layout-current-version">
                <p>
                  На фото зараз збережена схема · версія {shownCurrent.draft.version} · датчиків:{" "}
                  {shownCurrent.sensors.length}. Це лише перегляд: ваші зміни не втрачено й повернуться після
                  закриття.
                </p>
                {currentDifferences.length ? (
                  <>
                    <p className="mt-1 font-semibold">Чим вона відрізняється від ваших змін:</p>
                    <ul className="mt-0.5 list-disc pl-4" data-testid="layout-current-version-differences">
                      {currentDifferences.map((difference) => (
                        <li key={`${difference.kind}-${difference.sensorId}`}>
                          {layoutVersionDifferenceText(difference)}
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="mt-1">Від ваших змін вона не відрізняється.</p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {notice ? (
          <p
            role="status"
            className="mb-2 flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
          >
            <Check className="h-4 w-4" />
            {notice}
          </p>
        ) : null}

        {/* #2173: during the look the photo shows the saved version read-only — no marker there can be
            moved, renamed or placed; the same canvas returns to the operator's own work afterwards */}
        <CameraScopedImageCanvas
          equipmentId={equipment.id}
          equipmentName={equipment.name}
          image={(shownCurrent ? shownCurrent.draft.image : draft.image) ?? equipment.image}
          visibleSensors={shownCurrent ? shownCurrent.sensors : canvasSensors}
          placementBySensorId={shownCurrent ? currentPlacementBySensorId : placementBySensorId}
          selectedId={selectedId}
          mode={shownCurrent ? "view" : mode}
          snapMode={shownCurrent ? "none" : snapMode}
          stageRef={stageRef}
          onSelect={onSelect}
          onEditSensor={shownCurrent ? ignore : editSensor}
          onMarkerKeyDown={shownCurrent ? ignore : markerKeyDown}
          onMarkerPointerDown={shownCurrent ? ignore : markerPointerDown}
          onMarkerPointerMove={shownCurrent ? ignore : markerPointerMove}
          onMarkerPointerUp={shownCurrent ? ignore : markerPointerUp}
          pendingPlacement={
            pendingChannelId && !shownCurrent
              ? (channels.find((channel) => channel.channelId === pendingChannelId) ?? null)
              : null
          }
          suggestedPlacement={shownCurrent ? null : (placementSnapSlots[0] ?? null)}
          onPlaceAtPoint={shownCurrent ? ignore : placePendingChannel}
          onImageDimensions={() => undefined}
          markerSize={markerSize}
          onOpenChart={onOpenChart}
        />
      </div>
    </div>
  );
}

function ignore(): void {
  // the look at the saved version takes no editing input
}

function sensorBindingHydrationKey(bindings: readonly SensorBinding[]): string {
  return [...bindings]
    .sort((first, second) => first.id.localeCompare(second.id))
    .map((binding) =>
      [
        binding.id,
        binding.equipmentId,
        binding.nodeId,
        binding.channelId,
        binding.slotKey,
        binding.label,
        binding.side,
        binding.shelf,
        binding.position,
        binding.version,
        binding.boundBy,
        binding.boundAt,
        binding.unboundBy ?? "",
        binding.unboundAt ?? "",
      ].join("\u001f"),
    )
    .join("\u001e");
}

function pointFromPointer(
  clientX: number,
  clientY: number,
  stage: HTMLDivElement | null,
): NormalizedPoint | null {
  if (!stage) return null;
  const rect = stage.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: (clientX - rect.left) / rect.width,
    y: (clientY - rect.top) / rect.height,
  };
}

function arrowDelta(key: string, step: number): NormalizedPoint | null {
  if (key === "ArrowLeft") return { x: -step, y: 0 };
  if (key === "ArrowRight") return { x: step, y: 0 };
  if (key === "ArrowUp") return { x: 0, y: -step };
  if (key === "ArrowDown") return { x: 0, y: step };
  return null;
}
