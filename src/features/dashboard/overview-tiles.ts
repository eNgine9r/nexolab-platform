import { isLiveSampleFresh, resolveLiveFreshness } from "@/features/live/freshness";
import { isSeriesReporting } from "@/features/telemetry/series-activity";
import type { TelemetrySample } from "@/lib/telemetry/types";
import { isTemperatureProbeSample } from "@/lib/telemetry/temperature-channel";

/**
 * #2017 (#1963): temperature channels for the Overview grid. A channel of equipment that is still acquired keeps its
 * tile, including current failures (which sort first); a channel without any record for a day belongs to replaced or
 * removed equipment and leaves the working list. Its history stays available in Live Data.
 */
/** #2023: plain operator wording for a tile's measurement quality (never the raw protocol code). */
export function overviewQualityLabel(quality: TelemetrySample["quality"]): string {
  if (quality === "valid") return "Норма";
  if (quality === "sensor_error") return "Помилка датчика";
  if (quality === "communication_error") return "Немає зв’язку";
  return "Якість невідома";
}

export function overviewTileSamples(samples: readonly TelemetrySample[], now: number): TelemetrySample[] {
  return samples
    .filter(isTemperatureProbeSample)
    .filter((sample) => isSeriesReporting(sample, now))
    .filter(
      (sample) =>
        sample.quality === "valid" ||
        sample.quality === "sensor_error" ||
        sample.quality === "communication_error" ||
        sample.alarm !== null,
    );
}

export type OverviewTileState = {
  /** The value may be shown as current only when it is valid and fresh. */
  current: boolean;
  problem: boolean;
  stale: boolean;
  label: string;
};

function ageLabel(ageMs: number): string {
  const minutes = Math.max(1, Math.round(ageMs / 60_000));
  if (minutes < 60) return `${minutes} хв тому`;
  const hours = Math.round(minutes / 60);
  return `${hours} год тому`;
}

/**
 * #2097: a tile never presents an outdated or invalid reading as current. A valid reading older than the live
 * freshness threshold (server contract or default) is «Застаріло · N хв тому» and is shown dimmed.
 */
export function overviewTileState(sample: TelemetrySample, now: number): OverviewTileState {
  if (sample.quality !== "valid") {
    return { current: false, problem: true, stale: false, label: overviewQualityLabel(sample.quality) };
  }
  if (!isLiveSampleFresh(sample, now, resolveLiveFreshness(sample))) {
    const capturedAt = Date.parse(sample.captured_at);
    const age = Number.isFinite(capturedAt) ? ` · ${ageLabel(now - capturedAt)}` : "";
    // #2098 review: an outage does not clear the last reported alarm; freshness and alarm stay visible together
    return { current: false, problem: sample.alarm !== null, stale: true, label: `Застаріло${age}` };
  }
  const alarm = sample.alarm !== null;
  return { current: true, problem: alarm, stale: false, label: overviewQualityLabel(sample.quality) };
}
