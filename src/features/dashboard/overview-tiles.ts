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
