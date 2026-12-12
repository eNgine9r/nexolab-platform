import { describe, expect, it } from "vitest";

import type { LiveDashboardInventoryItem } from "@/features/live-dashboards/types";
import type { SessionBindingOption } from "@/lib/sessions/types";

import { buildSessionTelemetrySelectionModel, resolveSelectedSessionBindings } from "./telemetry-selection";

function inventoryItem(
  channelId: string,
  overrides: Partial<LiveDashboardInventoryItem> = {},
): LiveDashboardInventoryItem {
  return {
    key: `${channelId}|temperature.probe`,
    channel_ref_id: `ref-${channelId}`,
    node_id: "edge-01",
    equipment_id: "K106",
    equipment_name: "K106",
    climate_chamber_id: "chamber-1",
    climate_chamber_code: "LAB-1",
    climate_chamber_name: "Laboratory 1",
    equipment_type: "temperature_controller",
    laboratory: "Laboratory 1",
    zone: "Test zone",
    channel_id: channelId,
    channel_name: `Probe ${channelId}`,
    metric: "temperature.probe",
    native_unit: "degC",
    source: "xjp",
    quality: "valid",
    alarm: null,
    latest: null,
    ...overrides,
  };
}

function bindingOption(channelId: string): SessionBindingOption {
  return {
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id: channelId,
    metric: "temperature.probe",
    unit: "degC",
    device_type: "xjp",
    profile_version: "1",
    register_key: `probe-${channelId}`,
    register_address: Number(channelId.split("-")[1] ?? 0),
  };
}

describe("Test Sessions telemetry selection", () => {
  it("keeps only commissioned options by node, bus-qualified instrument, channel, metric and native unit", () => {
    const bus = "commissioning-0123456789abcdef";
    const channel = `${bus}:7-S01`;
    const option = {
      ...bindingOption(channel),
      node_id: "edge-02",
      equipment_id: `XJP60D-S:${bus}:7`,
      device_type: "dixell-xjp60d-sections",
      profile_version: "dixell-xjp60d-sections-v1-6",
      register_key: "section-01",
      register_address: 256,
    };
    const observed = inventoryItem(channel, {
      channel_ref_id: null,
      node_id: option.node_id,
      equipment_id: option.equipment_id,
    });
    const inventory = [
      { ...observed, node_id: "edge-03" },
      { ...observed, equipment_id: "XJP60D-S:commissioning-abcdef0123456789:7" },
      { ...observed, channel_id: `${bus}:7-S02` },
      { ...observed, metric: "temperature.internal" },
      { ...observed, native_unit: "degF" },
      inventoryItem("106-03"),
      observed,
    ];
    const model = buildSessionTelemetrySelectionModel("org", inventory, [option]);
    expect(model.eligibleInventoryCount).toBe(1);
    expect(resolveSelectedSessionBindings(model, model.hierarchy.orderedLeafKeys)).toEqual([option]);
    expect(buildSessionTelemetrySelectionModel("org", inventory, []).eligibleInventoryCount).toBe(0);
  });

  it("exposes only real inventory points that are server-authorized binding options", () => {
    const model = buildSessionTelemetrySelectionModel(
      "organization-1",
      [inventoryItem("106-03"), inventoryItem("106-99")],
      [bindingOption("106-03"), bindingOption("106-04")],
    );

    expect(model.eligibleInventoryCount).toBe(1);
    expect(model.hierarchy.orderedLeafKeys).toHaveLength(1);
    expect([...model.bindingsByPointKey.values()].map((item) => item.channel_id)).toEqual(["106-03"]);
  });

  it("requires unit identity to match the server contract", () => {
    const model = buildSessionTelemetrySelectionModel(
      "organization-1",
      [inventoryItem("106-03", { native_unit: "C" })],
      [bindingOption("106-03")],
    );

    expect(model.eligibleInventoryCount).toBe(0);
    expect(model.hierarchy.orderedLeafKeys).toEqual([]);
  });

  it("resolves selected bindings in canonical hierarchy order and ignores unknown keys", () => {
    const model = buildSessionTelemetrySelectionModel(
      "organization-1",
      [inventoryItem("106-04"), inventoryItem("106-03")],
      [bindingOption("106-04"), bindingOption("106-03")],
    );
    const selectedKeys = [...model.hierarchy.orderedLeafKeys].reverse();

    const bindings = resolveSelectedSessionBindings(model, [...selectedKeys, "unknown"]);

    expect(bindings.map((item) => item.channel_id)).toEqual(
      model.hierarchy.orderedLeafKeys.map((key) => model.bindingsByPointKey.get(key)?.channel_id),
    );
  });
});
