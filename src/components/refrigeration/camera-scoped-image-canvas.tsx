"use client";

import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
  SyntheticEvent,
} from "react";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { clsx } from "clsx";
import {
  Expand,
  ImageIcon,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Scan,
  Shrink,
} from "lucide-react";

import type { EquipmentImageMetadata, RefrigerationSensor } from "@/data/refrigeration";
import type { AvailableSensor } from "@/features/refrigeration/equipment-lifecycle-repository";
import type { LayoutPlacement, NormalizedPoint, SnapMode } from "@/features/refrigeration/layout-editor";
import {
  MARKER_SIZE_DEFAULT,
  MARKER_SIZE_MAX,
  MARKER_SIZE_MIN,
  MARKER_SIZE_PRESETS,
  MARKER_SIZE_STEP,
  effectiveMarkerSize,
} from "@/features/refrigeration/marker-size";
import { useExternalAuthenticatedImage } from "@/features/refrigeration/use-external-authenticated-image";

import { SensorMarkerContent, sensorMarkerDescription } from "./sensor-marker-content";
import { SensorMarkerDetails, markerDetailsPosition } from "./sensor-marker-details";

/**
 * #2274 (Smart Layout SL-02): the marker size shown on the canvas. `scheme`: an editor changes the scheme's size in
 * the draft (saved with «Зберегти»). `view`: anybody changes only their own size, kept in their browser.
 */
export type MarkerSizeControl = {
  scope: "scheme" | "view";
  percent: number;
  schemePercent: number;
  overrides: Readonly<Record<string, number>>;
  onChange: (percent: number) => void;
};

const FIXED_MARKER_SIZE: MarkerSizeControl = {
  scope: "view",
  percent: MARKER_SIZE_DEFAULT,
  schemePercent: MARKER_SIZE_DEFAULT,
  overrides: {},
  onChange: () => undefined,
};

export function CameraScopedImageCanvas({
  equipmentId,
  equipmentName,
  image,
  visibleSensors,
  placementBySensorId,
  selectedId,
  mode,
  snapMode,
  stageRef,
  onSelect,
  onEditSensor,
  onMarkerKeyDown,
  onMarkerPointerDown,
  onMarkerPointerMove,
  onMarkerPointerUp,
  pendingPlacement,
  suggestedPlacement,
  onPlaceAtPoint,
  onImageDimensions,
  markerSize = FIXED_MARKER_SIZE,
  onOpenChart,
}: {
  equipmentId: string;
  equipmentName: string;
  image: EquipmentImageMetadata | null;
  visibleSensors: RefrigerationSensor[];
  placementBySensorId: ReadonlyMap<string, LayoutPlacement>;
  selectedId: string | null;
  mode: "view" | "edit";
  snapMode: SnapMode;
  stageRef: RefObject<HTMLDivElement | null>;
  onSelect: (sensorId: string) => void;
  onEditSensor: (sensorId: string) => void;
  onMarkerKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>, sensorId: string) => void;
  onMarkerPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, sensorId: string) => void;
  onMarkerPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onMarkerPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  pendingPlacement: AvailableSensor | null;
  suggestedPlacement: NormalizedPoint | null;
  onPlaceAtPoint: (point: NormalizedPoint) => void;
  onImageDimensions: (widthPx: number, heightPx: number) => void;
  markerSize?: MarkerSizeControl;
  /** #2276: opens the sensor's chart from its details card (view mode). */
  onOpenChart?: (sensorId: string) => void;
}) {
  const authenticatedImageUrl = useExternalAuthenticatedImage(equipmentId, image);
  const sliderId = useId();
  const markerSliderId = useId();
  const markerPresetsId = useId();
  const markerDescriptionPrefix = useId();
  const workspaceRef = useRef<HTMLDivElement>(null);
  const photoFrameRef = useRef<HTMLDivElement>(null);
  const placementGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const [scalePercent, setScalePercent] = useState(100);
  // #2276 (SL-04): marker details — a hover or focus preview, pinned by selecting the marker, closed by Escape
  const [previewId, setPreviewId] = useState<string | null>(null);
  // pinned only by the operator's own selection on the canvas, never by the screen's default selection
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showPreview = (sensorId: string) => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    setPreviewId(sensorId);
  };
  const hidePreviewSoon = () => {
    if (previewTimer.current) clearTimeout(previewTimer.current);
    // long enough to move the pointer from the marker onto its card
    previewTimer.current = setTimeout(() => setPreviewId(null), 150);
  };
  useEffect(
    () => () => {
      if (previewTimer.current) clearTimeout(previewTimer.current);
    },
    [],
  );
  const detailsId = mode === "view" ? (previewId ?? pinnedId) : null;
  const detailsSensor = detailsId ? (visibleSensors.find((sensor) => sensor.id === detailsId) ?? null) : null;
  const detailsPlacement = detailsSensor ? placementBySensorId.get(detailsSensor.id) : undefined;
  const [fitContour, setFitContour] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setFullscreen(document.fullscreenElement === workspaceRef.current);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!pendingPlacement) placementGestureRef.current = null;
  }, [pendingPlacement]);

  // #2148: on a phone the sensor list sits above the photo, so right after a sensor is chosen the photo can be
  // entirely below the screen while the page says «натисніть потрібну точку на фото». Bring the photo into reach.
  // A screen that already shows enough of it keeps its place.
  const pendingChannelId = mode === "edit" ? (pendingPlacement?.channelId ?? null) : null;
  useEffect(() => {
    const frame = photoFrameRef.current;
    if (!pendingChannelId || !frame) return;
    const rect = frame.getBoundingClientRect();
    const reachable = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
    if (reachable >= Math.min(MIN_REACHABLE_PHOTO_PX, rect.height)) return;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    frame.scrollIntoView?.({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
  }, [pendingChannelId]);

  const pendingPlacementLabel = pendingPlacement
    ? pendingPlacement.inventoryNumber?.trim() || pendingPlacement.channelId
    : null;

  const updateScale = (value: number) => {
    setFitContour(false);
    setScalePercent(Math.min(180, Math.max(60, value)));
  };

  const toggleFullscreen = async () => {
    const workspace = workspaceRef.current;
    if (!workspace) return;
    if (document.fullscreenElement === workspace) {
      await document.exitFullscreen?.();
      return;
    }
    try {
      await workspace.requestFullscreen?.();
    } catch {
      setExpanded(true);
      workspace.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const aspectRatio =
    image && image.widthPx > 0 && image.heightPx > 0 ? `${image.widthPx} / ${image.heightPx}` : "16 / 10";

  return (
    <div
      ref={workspaceRef}
      data-testid="equipment-image-workspace"
      data-expanded={expanded}
      data-fullscreen={fullscreen}
      data-fit-contour={fitContour}
      className={clsx("space-y-2", fullscreen && "h-screen overflow-hidden bg-[#06142a] p-3 text-slate-100")}
    >
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <MarkerSizeControls control={markerSize} sliderId={markerSliderId} presetsId={markerPresetsId} />
        <div
          className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.025] p-1"
          role="group"
          aria-label="Керування зображенням"
        >
          <button
            type="button"
            aria-label="Зменшити масштаб фото"
            title="Зменшити"
            disabled={!fitContour && scalePercent <= 60}
            onClick={() => updateScale(scalePercent - 10)}
            className={smallButtonClass}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <label htmlFor={sliderId} className="sr-only">
            Масштаб фото
          </label>
          <input
            id={sliderId}
            type="range"
            min={60}
            max={180}
            step={10}
            value={scalePercent}
            aria-label="Масштаб фото"
            aria-valuetext={`${scalePercent} відсотків`}
            onChange={(event) => updateScale(Number(event.target.value))}
            className="h-1.5 w-20 cursor-pointer accent-cyan-400 sm:w-28"
          />
          <output className="min-w-8 text-right text-[9px] font-semibold text-cyan-200 tabular-nums">
            {scalePercent}%
          </output>
          <button
            type="button"
            aria-label="Збільшити масштаб фото"
            title="Збільшити"
            disabled={!fitContour && scalePercent >= 180}
            onClick={() => updateScale(scalePercent + 10)}
            className={smallButtonClass}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Заповнити контур без прокручування"
            title="Заповнити контур"
            aria-pressed={fitContour}
            onClick={() => setFitContour((current) => !current)}
            className={clsx(
              smallButtonClass,
              fitContour && "border-cyan-300/25 bg-cyan-400/15 text-cyan-100",
            )}
          >
            <Scan className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          aria-label={expanded ? "Звичайний розмір підкладки" : "Збільшити підкладку"}
          title={expanded ? "Звичайний розмір" : "Розгорнути"}
          aria-pressed={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={toolbarButtonClass}
        >
          {expanded ? <Shrink className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
        </button>

        <button
          type="button"
          aria-label={fullscreen ? "Вийти з повноекранного режиму" : "Відкрити підкладку на повний екран"}
          title={fullscreen ? "Вийти з повного екрана" : "Повний екран"}
          onClick={() => void toggleFullscreen()}
          className={toolbarButtonClass}
        >
          {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>

      <div
        ref={photoFrameRef}
        data-testid="equipment-image-viewport"
        className={clsx(
          // scroll-mt: the photo stops below the sticky top bar (two lines tall on a phone)
          "relative scroll-mt-32 overscroll-contain rounded-xl border border-cyan-300/[0.1] bg-[radial-gradient(circle_at_50%_10%,rgba(34,211,238,.12),transparent_42%),linear-gradient(160deg,#0a1f37,#030b15)] transition-[height] duration-300",
          fitContour ? "overflow-hidden" : "overflow-auto",
          fullscreen
            ? "h-[calc(100vh-64px)]"
            : expanded
              ? "h-[clamp(760px,86vh,1180px)]"
              : "h-[clamp(640px,80vh,980px)]",
          mode === "edit" && "ring-1 ring-blue-400/30",
        )}
      >
        <div className={clsx("relative", fitContour ? "h-full w-full" : "min-h-full min-w-full p-3")}>
          <div
            ref={stageRef}
            data-testid="equipment-image-stage"
            data-scale-percent={scalePercent}
            data-fit-contour={fitContour}
            data-placement-mode={pendingPlacement ? "active" : "idle"}
            onPointerDown={(event) => {
              if (
                !pendingPlacement ||
                mode !== "edit" ||
                event.button !== 0 ||
                isInteractivePlacementTarget(event.target)
              )
                return;
              placementGestureRef.current = {
                pointerId: event.pointerId,
                startX: event.clientX,
                startY: event.clientY,
                moved: false,
              };
            }}
            onPointerMove={(event) => {
              const gesture = placementGestureRef.current;
              if (!gesture || gesture.pointerId !== event.pointerId) return;
              if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 8)
                gesture.moved = true;
            }}
            onPointerUp={(event) => {
              const gesture = placementGestureRef.current;
              if (!gesture || gesture.pointerId !== event.pointerId) return;
              placementGestureRef.current = null;
              if (
                gesture.moved ||
                !pendingPlacement ||
                mode !== "edit" ||
                isInteractivePlacementTarget(event.target)
              )
                return;
              const rect = event.currentTarget.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return;
              onPlaceAtPoint({
                x: (event.clientX - rect.left) / rect.width,
                y: (event.clientY - rect.top) / rect.height,
              });
            }}
            onPointerCancel={(event) => {
              if (placementGestureRef.current?.pointerId === event.pointerId)
                placementGestureRef.current = null;
            }}
            className={clsx(
              "relative isolate overflow-hidden rounded-lg border border-white/[0.06] bg-slate-950/60 shadow-[0_18px_48px_rgba(0,0,0,.28)]",
              pendingPlacement && mode === "edit" && "cursor-crosshair ring-2 ring-cyan-300/35",
            )}
            style={
              fitContour
                ? {
                    width: "100%",
                    height: "100%",
                    margin: 0,
                  }
                : {
                    width: `${scalePercent}%`,
                    aspectRatio,
                    marginInline: scalePercent <= 100 ? "auto" : "0",
                  }
            }
          >
            <div className="absolute inset-0 z-0 overflow-hidden rounded-lg">
              {authenticatedImageUrl ? (
                <Image
                  src={authenticatedImageUrl}
                  alt={image?.alt ?? `Фото ${equipmentName}`}
                  fill
                  unoptimized
                  draggable={false}
                  sizes="(min-width: 1536px) 1700px, 98vw"
                  className={clsx("select-none", fitContour ? "object-fill" : "object-contain")}
                  onLoad={(event: SyntheticEvent<HTMLImageElement>) =>
                    onImageDimensions(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
                  }
                />
              ) : (
                <PhotoPlaceholder equipmentName={equipmentName} />
              )}
            </div>

            <div className="pointer-events-none absolute inset-0 z-10 rounded-lg bg-[linear-gradient(180deg,rgba(2,8,23,.04),rgba(2,8,23,.18))]" />

            {mode === "edit" && snapMode === "grid" ? (
              <div className="pointer-events-none absolute inset-0 z-20 rounded-lg bg-[linear-gradient(rgba(56,189,248,.12)_1px,transparent_1px),linear-gradient(90deg,rgba(56,189,248,.12)_1px,transparent_1px)] bg-[size:2.5%_2.5%]" />
            ) : null}

            {pendingPlacement && mode === "edit" ? (
              <div className="pointer-events-none absolute top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-cyan-200/30 bg-[#06142a]/95 px-3 py-1.5 text-[10px] font-semibold text-cyan-100 shadow-xl">
                <span>
                  {pendingPlacement.inventoryNumber?.trim()
                    ? `№ ${pendingPlacement.inventoryNumber.trim()}`
                    : pendingPlacement.channelId}{" "}
                  · натисніть на фото
                </span>
                {suggestedPlacement ? (
                  <button
                    type="button"
                    aria-label={`Розмістити датчик ${pendingPlacementLabel} на рекомендованій позиції`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onPlaceAtPoint(suggestedPlacement);
                    }}
                    className="pointer-events-auto rounded-full border border-cyan-200/25 bg-cyan-400/10 px-2 py-1 text-[9px] text-cyan-50 hover:bg-cyan-400/20 focus:ring-2 focus:ring-cyan-200 focus:outline-none"
                  >
                    Рекомендована позиція
                  </button>
                ) : null}
              </div>
            ) : null}

            <div
              data-testid="sensor-marker-layer"
              data-marker-size={markerSize.percent}
              data-marker-size-scope={markerSize.scope}
              className="pointer-events-none absolute inset-0 z-40"
            >
              {visibleSensors.map((sensor, index) => {
                const placement = placementBySensorId.get(sensor.id);
                if (!placement) return null;
                const size = effectiveMarkerSize(sensor.id, markerSize.percent, markerSize.overrides);
                return (
                  <div
                    key={sensor.id}
                    className={clsx(
                      "pointer-events-none absolute z-0 -translate-x-1/2 -translate-y-1/2",
                      sensor.id === selectedId && "z-20",
                    )}
                    data-marker-size={size}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") showPreview(sensor.id);
                    }}
                    onPointerLeave={(event) => {
                      if (event.pointerType === "mouse") hidePreviewSoon();
                    }}
                    style={
                      {
                        left: `${placement.x * 100}%`,
                        top: `${placement.y * 100}%`,
                        // #2274: the marker's size, independent of the photo zoom; it stays centred on its point
                        scale: String(size / 100),
                        "--marker-scale": String(size / 100),
                      } as CSSProperties
                    }
                  >
                    {mode === "edit" ? (
                      <button
                        type="button"
                        aria-label={`Редагувати датчик ${sensor.label}`}
                        title={`Редагувати ${sensor.label}`}
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation();
                          onEditSensor(sensor.id);
                        }}
                        className="pointer-events-auto absolute -top-6 left-1/2 z-30 grid h-5 w-5 -translate-x-1/2 place-items-center rounded-full border border-blue-200/70 bg-blue-950/95 text-blue-100 shadow-lg transition hover:scale-110 hover:bg-blue-800 focus:ring-2 focus:ring-cyan-200 focus:outline-none"
                      >
                        <Pencil className="h-2.5 w-2.5" />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      aria-label={`Вибрати датчик ${sensor.label} на схемі`}
                      aria-describedby={`${markerDescriptionPrefix}-${index}`}
                      title={sensorMarkerDescription(sensor)}
                      aria-pressed={sensor.id === selectedId}
                      data-x={placement.x.toFixed(4)}
                      data-y={placement.y.toFixed(4)}
                      onClick={() => {
                        setPinnedId(sensor.id);
                        onSelect(sensor.id);
                      }}
                      onFocus={() => {
                        if (mode === "view") showPreview(sensor.id);
                      }}
                      onBlur={hidePreviewSoon}
                      onKeyDown={(event) => {
                        if (event.key === "Escape" && mode === "view") {
                          setPreviewId(null);
                          setPinnedId(null);
                        }
                        onMarkerKeyDown(event, sensor.id);
                      }}
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        onMarkerPointerDown(event, sensor.id);
                      }}
                      onPointerMove={onMarkerPointerMove}
                      onPointerUp={onMarkerPointerUp}
                      onPointerCancel={onMarkerPointerUp}
                      className={clsx(
                        "pointer-events-auto relative min-w-8 rounded-[5px] border px-1 py-0.5 text-center leading-tight backdrop-blur-md transition-[transform,box-shadow] focus:z-20 focus:ring-2 focus:ring-cyan-200 focus:outline-none",
                        // #2274: a small marker keeps a usable touch target (≈ 6 px around it at any size)
                        "after:absolute after:inset-[calc(-6px/var(--marker-scale,1))] after:content-['']",
                        markerTone[sensor.status],
                        sensor.id === selectedId && "scale-110 ring-2 ring-white/90",
                        mode === "edit"
                          ? "cursor-grab touch-none hover:scale-110 active:cursor-grabbing"
                          : "cursor-pointer hover:scale-110",
                      )}
                    >
                      <SensorMarkerContent sensor={sensor} />
                      <span id={`${markerDescriptionPrefix}-${index}`} className="sr-only">
                        {sensorMarkerDescription(sensor)}
                      </span>
                    </button>
                  </div>
                );
              })}
              {detailsSensor && detailsPlacement ? (
                <SensorMarkerDetails
                  sensor={detailsSensor}
                  style={markerDetailsPosition(detailsPlacement.x, detailsPlacement.y)}
                  onPointerEnter={() => showPreview(detailsSensor.id)}
                  onPointerLeave={hidePreviewSoon}
                  onClose={() => {
                    setPreviewId(null);
                    setPinnedId(null);
                  }}
                  onOpenChart={onOpenChart}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MarkerSizeControls({
  control,
  sliderId,
  presetsId,
}: {
  control: MarkerSizeControl;
  sliderId: string;
  presetsId: string;
}) {
  const { percent, scope, schemePercent, onChange } = control;
  const resetTo = scope === "scheme" ? MARKER_SIZE_DEFAULT : schemePercent;
  const scopeText =
    scope === "scheme"
      ? "Розмір маркерів цієї схеми: зберігається разом зі схемою"
      : "Ваш розмір маркерів: лише у цьому браузері, схема не змінюється";
  return (
    <div
      className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-white/[0.025] p-1"
      role="group"
      aria-label="Розмір маркерів"
      title={scopeText}
      data-testid="marker-size-controls"
      data-scope={scope}
    >
      <span className="px-1 text-[9px] font-semibold text-slate-400" aria-hidden="true">
        {scope === "scheme" ? "Маркери схеми" : "Маркери"}
      </span>
      <button
        type="button"
        aria-label="Зменшити маркери"
        title="Зменшити маркери"
        disabled={percent <= MARKER_SIZE_MIN}
        onClick={() => onChange(percent - MARKER_SIZE_STEP)}
        className={smallButtonClass}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <label htmlFor={sliderId} className="sr-only">
        Розмір маркерів
      </label>
      <input
        id={sliderId}
        type="range"
        min={MARKER_SIZE_MIN}
        max={MARKER_SIZE_MAX}
        step={MARKER_SIZE_STEP}
        list={presetsId}
        value={percent}
        aria-describedby={`${sliderId}-scope`}
        aria-valuetext={`${percent} відсотків`}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-20 cursor-pointer accent-emerald-400 sm:w-28"
      />
      <datalist id={presetsId}>
        {MARKER_SIZE_PRESETS.map((preset) => (
          <option key={preset} value={preset} label={`${preset}%`} />
        ))}
      </datalist>
      <span id={`${sliderId}-scope`} className="sr-only">
        {scopeText}
      </span>
      <output
        htmlFor={sliderId}
        className="min-w-8 text-right text-[9px] font-semibold text-emerald-200 tabular-nums"
      >
        {percent}%
      </output>
      <button
        type="button"
        aria-label="Збільшити маркери"
        title="Збільшити маркери"
        disabled={percent >= MARKER_SIZE_MAX}
        onClick={() => onChange(percent + MARKER_SIZE_STEP)}
        className={smallButtonClass}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label={
          scope === "scheme"
            ? `Стандартний розмір маркерів (${MARKER_SIZE_DEFAULT}%)`
            : `Розмір маркерів схеми (${schemePercent}%)`
        }
        title={scope === "scheme" ? "Скинути до 100%" : "Як у схемі"}
        disabled={percent === resetTo}
        onClick={() => onChange(resetTo)}
        className={smallButtonClass}
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function isInteractivePlacementTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("button") !== null;
}

function PhotoPlaceholder({ equipmentName }: { equipmentName: string }) {
  return (
    <div className="absolute inset-0 grid place-items-center p-8 text-center">
      <div>
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-cyan-300/15 bg-cyan-400/[0.06] text-cyan-300">
          <ImageIcon className="h-6 w-6" />
        </div>
        <p className="mt-3 text-xs font-medium text-slate-300">Фото {equipmentName} не завантажено</p>
      </div>
    </div>
  );
}

const markerTone = {
  normal:
    "border-emerald-200/90 bg-emerald-950/90 text-emerald-50 shadow-[0_2px_14px_rgba(2,6,23,.72),0_0_16px_rgba(16,185,129,.38)]",
  warning:
    "border-amber-200/90 bg-amber-950/90 text-amber-50 shadow-[0_2px_14px_rgba(2,6,23,.72),0_0_18px_rgba(245,158,11,.42)]",
  alarm:
    "border-rose-200/95 bg-rose-950/90 text-rose-50 shadow-[0_2px_14px_rgba(2,6,23,.72),0_0_20px_rgba(244,63,94,.48)]",
  "no-data": "border-slate-300/80 bg-slate-950/90 text-slate-100 shadow-[0_2px_14px_rgba(2,6,23,.72)]",
};

/** #2148: less of the photo than this on the screen is not enough to aim a sensor at it. */
const MIN_REACHABLE_PHOTO_PX = 240;

const smallButtonClass =
  "grid h-7 w-7 place-items-center rounded-lg border border-white/[0.08] text-slate-400 enabled:hover:bg-white/[0.06] enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-35";

const toolbarButtonClass =
  "grid h-9 w-9 place-items-center rounded-xl border border-cyan-400/20 bg-cyan-500/[0.08] text-cyan-200 hover:bg-cyan-500/15";
