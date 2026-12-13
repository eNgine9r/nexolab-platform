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

type BoundBinding = Pick<SensorBinding, "nodeId" | "channelId" | "unboundAt" | "boundAt">;

/** Two bindings closed and opened in one save are written with the same time; allow clock rounding. */
const CONTINUITY_MS = 2_000;

/**
 * #2089: renaming or re-placing a sensor closes its binding and opens a new one in the same save. The sensor never
 * left the cabinet, so its series keeps starting at the first binding of that uninterrupted chain (same node and
 * channel on this cabinet). A sensor that came from another cabinet, or returned after a gap, still starts when it
 * arrived. `history` is the cabinet's bindings including closed ones; without it the open binding's time is used.
 */
export function continuousBoundAt(binding: BoundBinding, history: readonly BoundBinding[]): number {
  let current = binding;
  let start = Date.parse(binding.boundAt);
  const closed = history.filter(
    (item) =>
      item.unboundAt !== null && item.nodeId === binding.nodeId && item.channelId === binding.channelId,
  );
  for (let step = 0; step < closed.length && Number.isFinite(start); step += 1) {
    const currentStart = Date.parse(current.boundAt);
    const previous = closed.find((item) => {
      const end = Date.parse(item.unboundAt as string);
      return Math.abs(end - currentStart) <= CONTINUITY_MS && Date.parse(item.boundAt) < currentStart;
    });
    if (!previous) break;
    current = previous;
    start = Date.parse(previous.boundAt);
  }
  return start;
}

/**
 * #1955 review: a sensor moved from another cabinet must not bring its earlier readings into this cabinet's charts,
 * statistics or export. Each cabinet series starts at the time its sensor was added to the cabinet (#2089: renames
 * and re-placements on the same cabinet do not count as a new start; pass the binding history to see them).
 */
export function cabinetSeriesBounds(
  bindings: readonly BoundBinding[],
  catalog: readonly TelemetrySample[],
): Map<string, number> {
  const bounds = new Map<string, number>();
  for (const binding of bindings) {
    if (binding.unboundAt !== null) continue;
    const boundAtMs = continuousBoundAt(binding, bindings);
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
