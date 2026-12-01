import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

import type { LiveTelemetryModel } from "@/hooks/use-live-telemetry";

import type { SensorBinding } from "./equipment-lifecycle-repository";

/**
 * #1955 (pilot monitoring): the chart series of a cabinet are the live telemetry series of its sensors. A binding
 * names a node and a channel; the series key also needs the telemetry equipment id, metric and unit, which come
 * from the latest-sample catalog. A channel id alone is used only when it is unique in the catalog.
 */
export function cabinetSeriesKeys(
  bindings: readonly Pick<SensorBinding, "nodeId" | "channelId" | "unboundAt">[],
  catalog: readonly TelemetrySample[],
): string[] {
  const keys = new Set<string>();
  for (const binding of bindings) {
    if (binding.unboundAt !== null) continue;
    const exact = catalog.filter(
      (sample) => sample.node_id === binding.nodeId && sample.channel_id === binding.channelId,
    );
    const candidates = exact.length
      ? exact
      : catalog.filter((sample) => sample.channel_id === binding.channelId);
    const nodes = new Set(candidates.map((sample) => sample.node_id));
    if (!exact.length && nodes.size !== 1) continue;
    for (const sample of candidates) keys.add(liveChannelKey(sample));
  }
  return [...keys].sort();
}

/**
 * #1955 review: a sensor moved from another cabinet must not bring its earlier readings into this cabinet's charts,
 * statistics or export. Each cabinet series starts at the time its sensor was added to the cabinet.
 */
export function cabinetSeriesBounds(
  bindings: readonly Pick<SensorBinding, "nodeId" | "channelId" | "unboundAt" | "boundAt">[],
  catalog: readonly TelemetrySample[],
): Map<string, number> {
  const bounds = new Map<string, number>();
  for (const binding of bindings) {
    if (binding.unboundAt !== null) continue;
    const boundAtMs = Date.parse(binding.boundAt);
    if (!Number.isFinite(boundAtMs)) continue;
    for (const key of cabinetSeriesKeys([binding], catalog)) {
      bounds.set(key, Math.max(bounds.get(key) ?? Number.NEGATIVE_INFINITY, boundAtMs));
    }
  }
  return bounds;
}

export function boundTelemetryToCabinet(
  telemetry: LiveTelemetryModel,
  bounds: ReadonlyMap<string, number>,
): LiveTelemetryModel {
  if (bounds.size === 0) return telemetry;
  const keep = (sample: TelemetrySample) => {
    const bound = bounds.get(liveChannelKey(sample));
    return bound === undefined || Date.parse(sample.captured_at) >= bound;
  };
  const statistics = telemetry.intervalStatistics;
  return {
    ...telemetry,
    historySamples: telemetry.historySamples.filter(keep),
    viewportDetail: telemetry.viewportDetail
      ? { ...telemetry.viewportDetail, samples: telemetry.viewportDetail.samples.filter(keep) }
      : telemetry.viewportDetail,
    intervalStatistics: statistics
      ? (channelKey, fromMs, toMs) => {
          const bound = bounds.get(channelKey);
          const from = bound === undefined ? fromMs : Math.max(fromMs, bound);
          return from >= toMs ? null : statistics(channelKey, from, toMs);
        }
      : statistics,
  };
}
