import type { LiveDashboardInventoryItem } from "./types";

type Channel = Pick<
  LiveDashboardInventoryItem,
  "node_id" | "equipment_id" | "source" | "channel_id" | "metric"
>;
type Row = Record<string, unknown>;

export function channelRegistryKey(item: Channel): string {
  return JSON.stringify([item.node_id, item.equipment_id, item.source, item.channel_id, item.metric]);
}

function row(value: unknown): value is Row {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function index(values: unknown, field: string) {
  if (!Array.isArray(values)) return null;
  const result = new Map<string, Row>();
  for (const item of values) {
    if (!row(item)) return null;
    const id = item[field];
    if (typeof id !== "string" || !id || result.has(id)) return null;
    result.set(id, item);
  }
  return result;
}

/** The registry omits its node. Only the matching local configuration revision can supply it. */
export function retiredChannelKeys(registry: unknown, configuration: unknown): ReadonlySet<string> {
  const keys = new Set<string>();
  if (!row(registry) || !row(configuration)) return keys;
  const node = configuration.node_id;
  if (
    typeof node !== "string" ||
    !node.trim() ||
    registry.schema_version !== 2 ||
    !Number.isSafeInteger(registry.revision) ||
    Number(registry.revision) < 1 ||
    registry.revision !== configuration.registry_revision ||
    (registry.node_id !== undefined && registry.node_id !== node)
  )
    return keys;

  const devices = index(registry.devices, "device_id");
  const targets = index(registry.targets, "target_id");
  const buses = index(registry.buses, "bus_id");
  if (!devices || !targets || !buses) return keys;
  for (const [id, target] of targets) {
    const device = typeof target.device_id === "string" && devices.get(target.device_id);
    // A target can remain active or disabled after its parent instrument is retired.
    if (
      !device ||
      device.lifecycle !== "retired" ||
      target.poll_eligible !== false ||
      target.function !== 3 ||
      device.profile_version !== target.profile_version ||
      typeof device.bus_id !== "string" ||
      !buses.has(device.bus_id)
    )
      continue;
    const unit = device.unit_id;
    const family = device.device_family;
    const channel = target.telemetry_channel_id;
    const metric = target.metric;
    if (
      typeof unit !== "number" ||
      !Number.isInteger(unit) ||
      unit < 1 ||
      unit > 247 ||
      typeof channel !== "string" ||
      typeof metric !== "string" ||
      !metric ||
      target.device_id !== `${family}-${unit}` ||
      id !== `${family}:${channel}`
    )
      continue;

    if (
      family === "xjp60d" &&
      device.profile_version === "dixell-xjp60d-fc03-v1" &&
      target.kind === "channel" &&
      metric === "temperature.probe" &&
      /^\d+-0[1-6]$/.test(channel) &&
      channel === `${unit}-${channel.slice(-2)}` &&
      target.key === `channel-${channel.slice(-2)}`
    ) {
      keys.add(
        channelRegistryKey({
          node_id: node,
          equipment_id: `K${unit}`,
          source: "dixell-xjp60d",
          channel_id: channel,
          metric,
        }),
      );
    }
    if (
      family === "embraco" &&
      device.profile_version === "embraco-sync-fc03-v1.00.04" &&
      target.kind === "metric" &&
      typeof target.key === "string" &&
      target.key &&
      channel === `${unit}-${target.key.replaceAll("_", "-")}`
    ) {
      keys.add(
        channelRegistryKey({
          node_id: node,
          equipment_id: `EMBRACO-${unit}`,
          source: "embraco-sync",
          channel_id: channel,
          metric,
        }),
      );
    }
  }
  return keys;
}
