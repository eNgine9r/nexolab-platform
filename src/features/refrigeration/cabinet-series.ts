import { liveChannelKey } from "@/features/live/live-telemetry";
import type { TelemetrySample } from "@/lib/telemetry/types";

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
