import { describe, expect, it } from "vitest";

import {
  buildLiveDashboardKpis,
  createDashboardTelemetryStore,
  deriveDashboardTelemetry,
  mergeDashboardTelemetry,
  selectProductionTemperatures,
} from "./dashboard-state";
import type { TelemetrySample } from "./types";

function sample(overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    event_id: "event-1",
    node_id: "edge-01",
    captured_at: "2026-07-23T18:00:00Z",
    metric: "temperature.probe",
    value: 4.2,
    unit: "degC",
    quality: "valid",
    source: "dixell-xjp60d",
    equipment_id: "K106",
    channel_id: "106-03",
    alarm: null,
    raw_value: 42,
    raw_status: null,
    ...overrides,
  };
}

const NOW = new Date("2026-07-23T18:00:10Z");

describe("dashboard telemetry state", () => {
  it("includes all 54 inputs from nine newly commissioned controllers in temperature selection and mean", () => {
    const inputs = Array.from({ length: 9 }, (_, index) => index * 6 + 1).flatMap((unit) =>
      Array.from({ length: 6 }, (_, channel) =>
        sample({
          event_id: `new-${unit}-${channel + 1}`,
          equipment_id: `XJP60D-S:rs485-test:${unit}`,
          channel_id: `rs485-test:${unit}-S0${channel + 1}`,
          value: 5,
        }),
      ),
    );
    const view = deriveDashboardTelemetry(
      mergeDashboardTelemetry(createDashboardTelemetryStore(), inputs, { now: NOW }),
      { now: NOW, hasLoadedSnapshot: true, connectionState: "connected", error: null },
    );
    expect(selectProductionTemperatures(view)).toHaveLength(54);
    expect(buildLiveDashboardKpis(view).find((item) => item.label === "Середня температура")?.detail).toBe(
      "54 валідних каналів XJP60D",
    );
  });
  it("deduplicates event ids and keeps the newest series sample", () => {
    const initial = createDashboardTelemetryStore();
    const first = mergeDashboardTelemetry(initial, [sample(), sample({ event_id: "duplicate" })], {
      now: NOW,
    });
    const updated = mergeDashboardTelemetry(
      first,
      [
        sample({ event_id: "old", captured_at: "2026-07-23T17:59:59Z", value: 1 }),
        sample({ event_id: "event-2", captured_at: "2026-07-23T18:00:05Z", value: 5.1 }),
        sample({ event_id: "event-2", captured_at: "2026-07-23T18:00:05Z", value: 9.9 }),
      ],
      { now: NOW },
    );

    expect(Object.values(updated.samples)).toHaveLength(1);
    expect(Object.values(updated.samples)[0].value).toBe(5.1);
    expect(updated.seenEventIds).toContain("event-2");
  });

  it("rejects future-dated telemetry instead of presenting it as live", () => {
    const store = mergeDashboardTelemetry(
      createDashboardTelemetryStore(),
      [sample({ captured_at: "2026-07-23T18:02:00Z" })],
      { now: NOW, maxFutureSkewMs: 30_000 },
    );
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected",
      error: null,
    });

    expect(view.samples).toEqual([]);
    expect(view.rejectedFutureSamples).toBe(1);
    expect(view.status).toBe("offline");
  });

  it("distinguishes live, reconnecting, stale and confirmed offline", () => {
    const store = mergeDashboardTelemetry(createDashboardTelemetryStore(), [sample()], { now: NOW });

    expect(
      deriveDashboardTelemetry(store, {
        now: NOW,
        hasLoadedSnapshot: true,
        connectionState: "connected",
        error: null,
      }).status,
    ).toBe("live");
    expect(
      deriveDashboardTelemetry(store, {
        now: NOW,
        hasLoadedSnapshot: true,
        connectionState: "reconnecting",
        error: null,
      }).status,
    ).toBe("reconnecting");
    expect(
      deriveDashboardTelemetry(store, {
        now: new Date("2026-07-23T18:01:00Z"),
        hasLoadedSnapshot: true,
        connectionState: "connected",
        error: null,
      }).status,
    ).toBe("stale");
    expect(
      deriveDashboardTelemetry(store, {
        now: new Date("2026-07-23T18:01:00Z"),
        hasLoadedSnapshot: true,
        connectionState: "offline",
        error: null,
      }).status,
    ).toBe("offline");
  });

  it.each([
    ["unauthorized", "unauthorized"],
    ["forbidden", "forbidden"],
    ["configuration_error", "configuration_error"],
  ] as const)("does not mask %s as offline", (connectionState, expected) => {
    const store = mergeDashboardTelemetry(createDashboardTelemetryStore(), [sample()], { now: NOW });
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState,
      error: new Error(expected),
    });

    expect(view.status).toBe(expected);
    expect(view.samples).toHaveLength(1);
  });

  it("does not turn uninstalled probe inputs into active alarms", () => {
    const store = mergeDashboardTelemetry(
      createDashboardTelemetryStore(),
      [
        sample({ quality: "sensor_error", value: null, alarm: null, raw_status: 0x1103 }),
        sample({
          event_id: "communication-error",
          metric: "device_status",
          channel_id: "126-status",
          quality: "communication_error",
          value: null,
        }),
      ],
      { now: NOW },
    );
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected",
      error: null,
    });
    const kpis = buildLiveDashboardKpis(view);

    expect(kpis.find((item) => item.label === "Середня температура")?.value).toBe("—");
    expect(kpis.find((item) => item.label === "Сигнали з відхиленнями")?.value).toBe("1");
    expect(kpis.find((item) => item.label === "Сигнали з відхиленнями")?.trend).toBe(
      "Події журналу тривог — окремо",
    );
    expect(kpis.some((item) => item.label === "Активних тривог")).toBe(false);
  });

  it("maps every discovered XJP60D temperature and production power channel", () => {
    const store = mergeDashboardTelemetry(
      createDashboardTelemetryStore(),
      [
        sample(),
        sample({ event_id: "temp-2", channel_id: "106-04", value: 5.2 }),
        sample({
          event_id: "kk2-new",
          equipment_id: "K110",
          channel_id: "110-06",
          value: 6.2,
        }),
        sample({
          event_id: "kk1-sensor-200",
          equipment_id: "K126",
          channel_id: "126-04",
          value: 7.2,
        }),
        sample({
          event_id: "power-200",
          source: "f-and-f-le-01mp",
          equipment_id: "LE01MP-200",
          channel_id: "200-active-power",
          metric: "electrical.power.active",
          value: 1200,
          unit: "W",
        }),
        sample({
          event_id: "power-201",
          source: "f-and-f-le-01mp",
          equipment_id: "LE01MP-201",
          channel_id: "201-active-power",
          metric: "electrical.power.active",
          value: 0.8,
          unit: "kW",
        }),
      ],
      { now: NOW },
    );
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected",
      error: null,
    });
    const kpis = buildLiveDashboardKpis(view);

    expect(selectProductionTemperatures(view).map((item) => item.channel_id)).toEqual(
      expect.arrayContaining(["106-03", "106-04", "110-06", "126-04"]),
    );
    expect(selectProductionTemperatures(view)).toHaveLength(4);
    expect(kpis.find((item) => item.label === "Поточне споживання")?.value).toBe("2,00 кВт");
    expect(kpis.find((item) => item.label === "Середня температура")?.value).toBe("5,7 °C");
  });

  it("totals commissioned power once per authorized meter without mixing same-unit buses", () => {
    const first = {
      nodeId: "edge-01",
      busId: "commissioning-0123456789abcdef",
      equipmentId: "SDM120M:commissioning-0123456789abcdef:1",
      unitId: 1,
      label: "Лічильник 1",
      modelLabel: "Eastron SDM120M",
      family: "sdm120" as const,
    };
    const second = {
      ...first,
      busId: "commissioning-fedcba9876543210",
      equipmentId: "SDM120M:commissioning-fedcba9876543210:1",
    };
    const activePower = {
      source: "eastron-sdm120m",
      equipment_id: first.equipmentId,
      channel_id: "first-power",
      unit: "W",
      metric: "electrical.power.active",
      value: 750,
    };
    const store = mergeDashboardTelemetry(
      createDashboardTelemetryStore(),
      [
        sample(activePower),
        sample({
          ...activePower,
          event_id: "first-alias",
          channel_id: "first-power-alias",
          metric: "active_power",
          captured_at: "2026-07-23T18:00:08Z",
          value: 900,
        }),
        sample({
          ...activePower,
          event_id: "second",
          equipment_id: second.equipmentId,
          channel_id: "second-power",
          value: 0.35,
          unit: "kW",
        }),
        sample({
          ...activePower,
          event_id: "other-node",
          node_id: "edge-other",
          value: 2000,
        }),
        sample({
          ...activePower,
          event_id: "unrecognized",
          equipment_id: "unknown-200",
          channel_id: "unknown-power",
          value: 3000,
        }),
        sample({
          ...activePower,
          event_id: "stale",
          equipment_id: "LE01MP-200",
          channel_id: "200-active-power",
          captured_at: "2026-07-23T17:55:00Z",
          value: 5000,
        }),
      ],
      { now: NOW },
    );
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected",
      error: null,
    });
    const kpi = buildLiveDashboardKpis(view, [first, second]).find(
      (item) => item.label === "Поточне споживання",
    );

    expect(kpi?.value).toBe("1,25 кВт");
    expect(kpi?.detail).toBe("Актуальна активна потужність");
  });

  it("keeps measured zero and excludes a meter whose newer reading is invalid", () => {
    const activePower = {
      source: "eastron-sdm120m",
      equipment_id: "SDM120M-1",
      channel_id: "meter-power",
      unit: "W",
      metric: "electrical.power.active",
      value: 0,
    };
    const store = mergeDashboardTelemetry(createDashboardTelemetryStore(), [sample(activePower)], {
      now: NOW,
    });
    const options = {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected" as const,
      error: null,
    };
    const valueFor = (state: typeof store) =>
      buildLiveDashboardKpis(deriveDashboardTelemetry(state, options)).find(
        (item) => item.label === "Поточне споживання",
      )?.value;

    expect(valueFor(store)).toBe("0,00 кВт");
    const newerFault = sample({
      ...activePower,
      event_id: "power-fault",
      channel_id: "meter-power-alias",
      captured_at: "2026-07-23T18:00:09Z",
      quality: "communication_error",
      value: null,
    });
    expect(valueFor(mergeDashboardTelemetry(store, [newerFault], { now: NOW }))).toBe("—");
  });

  it("applies a per-sample cadence-aware threshold instead of the fixed 30 s (#1634)", () => {
    const slow = sample({ event_id: "slow", channel_id: "slow-ch", captured_at: "2026-07-23T17:59:10Z" });
    const store = mergeDashboardTelemetry(createDashboardTelemetryStore(), [slow], { now: NOW });
    const base = { now: NOW, hasLoadedSnapshot: true, connectionState: "connected" as const, error: null };
    // 60 s old: stale under the fixed 30 s rule …
    expect(deriveDashboardTelemetry(store, { ...base, staleAfterMs: 30_000 }).status).toBe("stale");
    // … but live for a 60 s channel (threshold 105 s), and stale again once that threshold passes.
    expect(
      deriveDashboardTelemetry(store, { ...base, staleAfterMs: 30_000, staleAfterMsFor: () => 105_000 }),
    ).toMatchObject({ status: "live", freshSamples: [slow] });
    expect(
      deriveDashboardTelemetry(store, {
        ...base,
        now: new Date("2026-07-23T18:01:00Z"),
        staleAfterMsFor: () => 105_000,
      }).status,
    ).toBe("stale");
  });

  it("#2239: leaves the high/low flag of a paused cabinet out of the signals count, not a connection error", () => {
    const store = mergeDashboardTelemetry(
      createDashboardTelemetryStore(),
      [
        sample({ event_id: "hot", channel_id: "106-01", alarm: "high" }),
        sample({ event_id: "cold", channel_id: "107-01", equipment_id: "K107", alarm: "low" }),
        sample({
          event_id: "silent",
          channel_id: "106-02",
          quality: "communication_error",
          value: null,
          alarm: null,
        }),
      ],
      { now: NOW },
    );
    const view = deriveDashboardTelemetry(store, {
      now: NOW,
      hasLoadedSnapshot: true,
      connectionState: "connected",
      error: null,
    });
    const signals = (paused?: ReadonlySet<string>) =>
      buildLiveDashboardKpis(view, [], paused).find((item) => item.label === "Сигнали з відхиленнями")?.value;

    expect(signals()).toBe("3");
    // cabinet A (106-01 and 106-02) is declared «Поза роботою»: its flag goes, its lost connection stays
    expect(signals(new Set(["edge-01/106-01", "edge-01/106-02"]))).toBe("2");
    // a paused channel of another node does not match
    expect(signals(new Set(["edge-02/106-01"]))).toBe("3");
  });
});
