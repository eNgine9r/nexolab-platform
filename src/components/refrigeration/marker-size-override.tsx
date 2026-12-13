"use client";

import { useId } from "react";
import { RotateCcw } from "lucide-react";

import {
  MARKER_SIZE_MAX,
  MARKER_SIZE_MIN,
  MARKER_SIZE_STEP,
  clampMarkerSize,
} from "@/features/refrigeration/marker-size";

/**
 * #2275 (Smart Layout SL-03): the size of one selected marker. «Як у схемі» follows the scheme's size; «Власний»
 * sets this marker's own size (50–150 %), which replaces the scheme's size for it — sizes are never multiplied.
 */
export function MarkerSizeOverride({
  sensorLabel,
  schemePercent,
  override,
  onChange,
}: {
  sensorLabel: string;
  schemePercent: number;
  override: number | null;
  onChange: (override: number | null) => void;
}) {
  const sliderId = useId();
  const own = override !== null;
  const shown = override ?? schemePercent;
  return (
    <fieldset
      data-testid="marker-size-override"
      className="mt-2 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs text-slate-200"
    >
      <legend className="px-1 text-[11px] font-semibold text-slate-300">Розмір маркера {sensorLabel}</legend>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            name={`${sliderId}-mode`}
            checked={!own}
            onChange={() => onChange(null)}
            className="accent-emerald-400"
          />
          Як у схемі ({schemePercent}%)
        </label>
        <label className="flex items-center gap-1.5">
          <input
            type="radio"
            name={`${sliderId}-mode`}
            checked={own}
            onChange={() => onChange(clampMarkerSize(schemePercent))}
            className="accent-emerald-400"
          />
          Власний
        </label>
        <label htmlFor={sliderId} className="sr-only">
          Власний розмір маркера {sensorLabel}
        </label>
        <input
          id={sliderId}
          type="range"
          min={MARKER_SIZE_MIN}
          max={MARKER_SIZE_MAX}
          step={MARKER_SIZE_STEP}
          value={shown}
          disabled={!own}
          aria-valuetext={`${shown} відсотків`}
          onChange={(event) => onChange(clampMarkerSize(Number(event.target.value)))}
          className="h-1.5 w-28 cursor-pointer accent-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
        />
        <output htmlFor={sliderId} className="min-w-8 text-right font-semibold tabular-nums">
          {shown}%
        </output>
        <button
          type="button"
          disabled={!own}
          onClick={() => onChange(null)}
          aria-label={`Повернути маркер ${sensorLabel} до розміру схеми`}
          className="grid h-7 w-7 place-items-center rounded-lg border border-white/[0.08] text-slate-400 enabled:hover:bg-white/[0.06] enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>
    </fieldset>
  );
}
