"use client";

import { useLayoutEffect, useRef } from "react";
import { LineChart, X } from "lucide-react";

import type { RefrigerationSensor } from "@/data/refrigeration";
import {
  compactSensorLabel,
  dixellReference,
  formatMarkerValue,
} from "@/features/refrigeration/compact-sensor-label";

import { sensorMarkerState } from "./sensor-marker-content";

const SIDE_TEXT: Record<RefrigerationSensor["side"], string> = { front: "фронт", rear: "тил" };

/** «11.12 13:59:55» in the installation's time zone; «—» for a missing or broken time. */
export function markerTime(iso: string | null | undefined, timeZone = "Europe/Kyiv"): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "—";
  return new Intl.DateTimeFormat("uk-UA", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  })
    .format(date)
    .replace(",", "");
}

/**
 * #2276 (Smart Layout SL-04): the details of one scheme marker, from the data the scheme already has — no request of
 * its own and no extra polling. Shown next to the marker on hover, click, touch or keyboard focus; the value and the
 * state follow the live data without re-mounting the marker.
 */
export function SensorMarkerDetails({
  sensor,
  x,
  y,
  onClose,
  onOpenChart,
  timeZone,
  onPointerEnter,
  onPointerLeave,
}: {
  sensor: RefrigerationSensor;
  /** The marker's normalised position on the photo. */
  x: number;
  y: number;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onClose: () => void;
  onOpenChart?: (sensorId: string) => void;
  timeZone?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // #2276 review: placed against the space the photo really has — beside the marker when it fits, otherwise on the
  // other side, and always clamped inside the photo so a phone shows the whole card and its buttons
  useLayoutEffect(() => {
    const card = ref.current;
    const area = card?.offsetParent as HTMLElement | null;
    if (!card || !area) return;
    const margin = 8;
    const gap = 18;
    const width = area.clientWidth;
    const height = area.clientHeight;
    card.style.maxWidth = `${Math.max(0, width - 2 * margin)}px`;
    const cardWidth = card.offsetWidth;
    const cardHeight = card.offsetHeight;
    const markerX = x * width;
    const markerY = y * height;
    let left = markerX + gap;
    if (left + cardWidth > width - margin) left = markerX - gap - cardWidth;
    left = Math.max(margin, Math.min(left, width - cardWidth - margin));
    let top = markerY - 12;
    if (top + cardHeight > height - margin) top = markerY + 12 - cardHeight;
    top = Math.max(margin, Math.min(top, height - cardHeight - margin));
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  });
  const state = sensorMarkerState(sensor);
  const fullName = sensor.label.trim() || sensor.id;
  const compact = compactSensorLabel(fullName);
  // the controller and its input as the confirmed designation names them; nothing is guessed for other names
  const controller = dixellReference(fullName);
  const value = formatMarkerValue(sensor.temperatureC, sensor.unit);
  return (
    <div
      role="group"
      aria-label={`Деталі датчика ${fullName}`}
      data-testid="sensor-marker-details"
      data-sensor-id={sensor.id}
      ref={ref}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      className="pointer-events-auto absolute z-50 w-64 max-w-[calc(100vw-2rem)] rounded-xl border border-white/15 bg-[#06142a]/95 p-3 text-xs text-slate-200 shadow-2xl backdrop-blur-md"
      onPointerDown={(event) => event.stopPropagation()}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      // #2276 review: focus inside the card (its close and chart buttons) keeps the preview open
      onFocus={onPointerEnter}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onPointerLeave?.();
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-base leading-tight font-semibold text-white">{compact}</p>
          {compact !== fullName ? <p className="truncate text-[11px] text-slate-400">{fullName}</p> : null}
        </div>
        <button
          type="button"
          aria-label={`Закрити деталі датчика ${fullName}`}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-white/[0.08] text-slate-400 hover:bg-white/[0.06] hover:text-white focus:ring-2 focus:ring-cyan-200 focus:outline-none"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className="text-slate-500">Значення</dt>
        <dd className="font-semibold text-white tabular-nums" data-testid="sensor-marker-details-value">
          {value === "—" ? "немає значення" : value}
        </dd>
        <dt className="text-slate-500">Стан</dt>
        <dd data-testid="sensor-marker-details-state">{state.label}</dd>
        <dt className="text-slate-500">Виміряно</dt>
        <dd className="tabular-nums">{markerTime(sensor.updatedAt, timeZone)}</dd>
        {controller ? (
          <>
            <dt className="text-slate-500">Контролер</dt>
            <dd data-testid="sensor-marker-details-controller">
              {controller.controller} · вхід {controller.input}
            </dd>
          </>
        ) : null}
        <dt className="text-slate-500">Канал</dt>
        <dd className="truncate font-mono text-[11px]" title={sensor.id}>
          {sensor.id}
        </dd>
        {sensor.name && sensor.name !== fullName ? (
          <>
            <dt className="text-slate-500">Опис</dt>
            <dd className="truncate" title={sensor.name}>
              {sensor.name}
            </dd>
          </>
        ) : null}
        <dt className="text-slate-500">Місце</dt>
        <dd>
          {SIDE_TEXT[sensor.side]} · полиця {sensor.shelf} · позиція {sensor.position}
        </dd>
      </dl>
      {onOpenChart ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenChart(sensor.id);
          }}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-cyan-300/20 bg-cyan-400/10 px-2 py-1.5 text-cyan-100 hover:bg-cyan-400/20 focus:ring-2 focus:ring-cyan-200 focus:outline-none"
        >
          <LineChart className="h-3.5 w-3.5" />
          Відкрити графік
        </button>
      ) : null}
    </div>
  );
}
