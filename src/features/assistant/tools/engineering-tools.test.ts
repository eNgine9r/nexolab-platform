import { describe, expect, it, vi } from "vitest";

import { ASSISTANT_TOOLS, runAssistantTool, type ToolContext } from "./engineering-tools";
import { AssistantToolError, createReadOnlyFetch, isAllowedAssistantPath } from "./read-only-fetch";
import { resolveTimeRange } from "./time-range";

const API = "http://telemetry.local:8082";
const NOW = new Date("2026-12-11T12:00:00.000Z");
const equipmentId = "vcc-l1250";

function equipment() {
  const at = "2026-12-01T00:00:00.000Z";
  return {
    id: equipmentId,
    code: "L1250",
    name: "CoolesSlim VCC L1250",
    location: "Лабораторія",
    laboratory: "Лабораторія",
    zone: "A",
    climate_chamber_id: "kk1",
    node_id: "edge-01",
    equipment_type: "Холодильна вітрина",
    manufacturer: "Coolers",
    model: "VCC",
    serial_number: "SN",
    temperature_class: "M1",
    installed_at: null,
    serviced_at: null,
    lifecycle_status: "active",
    status: "normal",
    average_temperature_c: 4,
    min_temperature_c: 3,
    max_temperature_c: 5,
    online_sensors: 2,
    total_sensors: 2,
    active_alarms: 0,
    last_seen_at: null,
    version: 1,
    created_at: at,
    updated_at: at,
  };
}

function binding(channel: string, label: string) {
  return {
    id: `b-${channel}`,
    equipment_id: equipmentId,
    node_id: "edge-01",
    channel_id: channel,
    slot_key: "front-01",
    label,
    side: "front",
    shelf: 1,
    position: 1,
    version: 1,
    bound_by: "operator",
    bound_at: "2026-12-01T00:00:00Z",
    unbound_by: null,
    unbound_at: null,
  };
}

function snapshot() {
  return {
    equipment: equipment(),
    active_image: null,
    layout: {
      id: "d",
      equipment_id: equipmentId,
      version: 1,
      image: null,
      placements: [],
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
    layout_revision: 1,
    placements_count: 0,
    bindings: [binding("rs485-sdm120:1-S01", "DIX-115-T01"), binding("rs485-sdm120:7-S01", "К.120 · вхід 1")],
    channels: [
      {
        channel_id: "rs485-sdm120:1-S01",
        metric: "temperature",
        unit: "degC",
        latest_value: 4.2,
        quality: "valid",
        captured_at: "2026-12-11T11:59:55Z",
        sample_state: "known",
        is_bound: true,
        bound_equipment_id: equipmentId,
        bound_slot_key: "front-01",
      },
      {
        channel_id: "rs485-sdm120:7-S01",
        metric: "temperature",
        unit: "degC",
        latest_value: 9.1,
        quality: "valid",
        captured_at: "2026-12-11T10:00:00Z",
        sample_state: "stale",
        is_bound: true,
        bound_equipment_id: equipmentId,
        bound_slot_key: "front-02",
      },
    ],
    generated_at: "2026-12-11T12:00:00Z",
  };
}

function sample(channel: string, equipmentTelemetryId: string) {
  return {
    event_id: `e-${channel}`,
    node_id: "edge-01",
    captured_at: "2026-12-11T11:59:55Z",
    metric: "temperature",
    value: 4.2,
    unit: "degC",
    quality: "valid",
    source: "dixell-xjp60d-sections",
    equipment_id: equipmentTelemetryId,
    channel_id: channel,
    alarm: null,
    raw_value: 42,
    raw_status: 0,
  };
}

function aggregateSeries(channel: string, equipmentTelemetryId: string) {
  const from = Date.parse("2026-12-10T12:00:00Z");
  return {
    node_id: "edge-01",
    equipment_id: equipmentTelemetryId,
    channel_id: channel,
    metric: "temperature",
    unit: "degC",
    mode: "aggregate",
    count: 8640,
    valid_count: 8600,
    minimum: 2.1,
    maximum: 6.8,
    average: 4.0,
    first_ms: from,
    last_ms: from + 86_400_000,
    raw: null,
    buckets: [],
    statistics: {
      valid_count: 8600,
      invalid_count: 40,
      minimum: 2.1,
      maximum: 6.8,
      valid_sum: 8600 * 4.05,
      first_valid_ms: from,
      last_valid_ms: from + 86_400_000,
      median_spacing_ms: 10_000,
      gap_count: 2,
      gap_total_ms: 864_000,
      gap_longest_ms: 600_000,
      recent_valid_ms: [],
    },
  };
}

type Call = { url: URL; init: RequestInit };

function fakeApi(overrides: Partial<Record<string, (url: URL) => Response>> = {}) {
  const calls: Call[] = [];
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const override = overrides[url.pathname];
    if (override) return override(url);
    if (url.pathname === "/api/v1/equipment") return json({ items: [equipment()] });
    if (url.pathname === `/api/v1/equipment/${equipmentId}/structural-snapshot`) return json(snapshot());
    if (url.pathname === `/api/v1/equipment/${equipmentId}/sensor-bindings`) {
      return json({ items: snapshot().bindings });
    }
    if (url.pathname === "/api/v1/telemetry/latest") {
      return json({
        items: [
          sample("rs485-sdm120:1-S01", "XJP60D-S:rs485-sdm120:1"),
          sample("rs485-sdm120:7-S01", "XJP60D-S:rs485-sdm120:7"),
        ],
        count: 2,
        limit: 1000,
        offset: 0,
        next_offset: null,
        snapshot_at: "2026-12-11T12:00:00Z",
      });
    }
    if (url.pathname === "/api/v1/telemetry/history/aggregate") {
      return json({
        from_ms: 0,
        to_ms: 1,
        bucket_ms: 1,
        bucket_count: 60,
        snapshot_at: "2026-12-11T12:00:00Z",
        series: [aggregateSeries("rs485-sdm120:1-S01", "XJP60D-S:rs485-sdm120:1")],
      });
    }
    if (url.pathname === "/api/v1/alerts")
      return json({ items: [], count: 0, limit: 50, offset: 0, next_offset: null });
    return json({ detail: "not found" }, 404);
  });
  const context: ToolContext = {
    apiBaseUrl: API,
    credentials: { authorization: "Bearer user-token", organizationId: "org-1" },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => NOW,
  };
  return { calls, context, fetchImpl };
}

describe("read-only access (#2278)", () => {
  it("allows only GET on listed read paths and adds the user's own credentials", async () => {
    const { context, calls } = fakeApi();
    const guarded = createReadOnlyFetch({
      apiBaseUrl: API,
      credentials: context.credentials,
      fetchImpl: context.fetchImpl,
    });
    await guarded(`${API}/api/v1/equipment`);
    expect(calls[0].init.method).toBe("GET");
    expect(new Headers(calls[0].init.headers).get("Authorization")).toBe("Bearer user-token");
    expect(new Headers(calls[0].init.headers).get("X-Organization-ID")).toBe("org-1");

    for (const [path, init] of [
      ["/api/v1/equipment", { method: "POST", body: "{}" }],
      [`/api/v1/equipment/${equipmentId}`, { method: "PUT" }],
      [`/api/v1/equipment/${equipmentId}/sensor-configuration`, {}],
      ["/api/v1/alerts/a1/acknowledge", { method: "POST" }],
      ["/api/v1/auth/session", {}],
      ["/api/v1/telemetry/history", {}],
    ] as const) {
      await expect(guarded(`${API}${path}`, init)).rejects.toMatchObject({ code: "forbidden_request" });
    }
    await expect(guarded("http://elsewhere.local/api/v1/equipment")).rejects.toMatchObject({
      code: "forbidden_request",
    });
    expect(calls).toHaveLength(1);
    expect(isAllowedAssistantPath("/api/v1/telemetry/history/aggregate")).toBe(true);
    expect(isAllowedAssistantPath("/api/v1/device-agent/registry")).toBe(false);
    expect(isAllowedAssistantPath(`/api/v1/equipment/${equipmentId}/sensor-bindings`)).toBe(true);
    await expect(
      guarded(`${API}/api/v1/equipment/${equipmentId}/sensor-bindings`, { method: "POST", body: "{}" }),
    ).rejects.toMatchObject({ code: "forbidden_request" });
  });

  it("maps 401 and 403 to explicit errors instead of empty results", async () => {
    const { context } = fakeApi({ "/api/v1/equipment": () => new Response("{}", { status: 403 }) });
    await expect(runAssistantTool("list_equipment", context)).rejects.toMatchObject({ code: "denied" });
    const signedOut = fakeApi({ "/api/v1/equipment": () => new Response("{}", { status: 401 }) });
    await expect(runAssistantTool("list_equipment", signedOut.context)).rejects.toMatchObject({
      code: "unauthenticated",
    });
  });

  it("refuses unknown tools and every control operation", async () => {
    const { context, calls } = fakeApi();
    for (const name of [
      "write_register",
      "set_setpoint",
      "start_defrost",
      "run_sql",
      "shell",
      "__proto__",
      "constructor",
    ]) {
      await expect(runAssistantTool(name, context)).rejects.toBeInstanceOf(AssistantToolError);
    }
    expect(
      Object.keys(ASSISTANT_TOOLS).every(
        (name) => !/write|set|start|stop|defrost|relay|sql|shell|delete/i.test(name),
      ),
    ).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("time ranges (#2278)", () => {
  it("bounds and labels periods", () => {
    expect(resolveTimeRange({ type: "relative", hours: 24 }, NOW)).toMatchObject({
      from: new Date("2026-12-10T12:00:00.000Z"),
      to: NOW,
      label: "останні 24 години",
    });
    expect(resolveTimeRange({ type: "relative", hours: 1 }, NOW).label).toBe("остання година");
    for (const bad of [
      null,
      {},
      { type: "relative", hours: 0 },
      { type: "relative", hours: 24 * 32 },
      { type: "relative", hours: Number.NaN },
      { type: "absolute", from: "2026-12-10", to: "2026-12-11" },
      { type: "absolute", from: "2026-12-11T00:00:00Z", to: "2026-12-10T00:00:00Z" },
      { type: "absolute", from: "2026-10-01T00:00:00Z", to: "2026-12-01T00:00:00Z" },
      { type: "absolute", from: "2026-12-12T00:00:00Z", to: "2026-12-13T00:00:00Z" },
    ]) {
      expect(() => resolveTimeRange(bad, NOW)).toThrow(AssistantToolError);
    }
  });
});

describe("engineering tools (#2278)", () => {
  it("stops every read when the request is cancelled, also for clients without a signal (#2284 review)", async () => {
    const controller = new AbortController();
    const seen: (AbortSignal | null | undefined)[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      seen.push(init.signal);
      return new Promise<Response>((_, reject) => {
        const fail = () => reject(new DOMException("aborted", "AbortError"));
        if (init.signal?.aborted) fail();
        else init.signal?.addEventListener("abort", fail);
      });
    }) as unknown as typeof fetch;
    const pending = runAssistantTool("list_equipment", {
      apiBaseUrl: API,
      credentials: { authorization: "Bearer t", organizationId: "org" },
      fetchImpl,
      signal: controller.signal,
    });
    // the read is in flight (or not yet started): either way the cancelled request rejects
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(pending).rejects.toBeTruthy();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((signal) => signal?.aborted)).toBe(true);
  });

  it("lists the equipment the user may see", async () => {
    const { context } = fakeApi();
    const result = await runAssistantTool("list_equipment", context);
    expect(result).toMatchObject({
      status: "available",
      items: [{ id: equipmentId, name: "CoolesSlim VCC L1250" }],
    });
  });

  it("returns current readings with compact names and never presents a stale value as current", async () => {
    const { context } = fakeApi();
    const result = (await runAssistantTool("get_current_readings", context, { equipmentId })) as Awaited<
      ReturnType<(typeof ASSISTANT_TOOLS)["get_current_readings"]>
    >;
    expect(result.items).toEqual([
      expect.objectContaining({ compactLabel: "115-1", value: 4.2, fresh: true, quality: "valid" }),
      expect.objectContaining({ compactLabel: "120-1", value: null, fresh: false, quality: "stale" }),
    ]);
  });

  it("never presents an old reading as current, whatever the sample state says (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    const base = snapshot().channels[0];
    const readings = async (channel: Record<string, unknown>) => {
      const { context } = fakeApi({
        [`/api/v1/equipment/${equipmentId}/structural-snapshot`]: () =>
          json({
            ...snapshot(),
            bindings: [binding("rs485-sdm120:1-S01", "DIX-115-T01")],
            channels: [channel],
          }),
      });
      const result = (await runAssistantTool("get_current_readings", context, { equipmentId })) as {
        items: { value: number | null; fresh: boolean; quality: string }[];
      };
      return result.items[0];
    };
    // a legacy channel that stopped reporting ten minutes ago, still «known» and «valid» in the snapshot
    expect(await readings({ ...base, captured_at: "2026-12-11T11:50:00Z" })).toMatchObject({
      value: null,
      fresh: false,
      quality: "stale",
    });
    // a validity deadline decides when it is given: still valid
    expect(
      await readings({
        ...base,
        captured_at: "2026-12-11T11:50:00Z",
        sample_valid_until: "2026-12-11T12:05:00Z",
      }),
    ).toMatchObject({ value: 4.2, fresh: true });
    // and expired
    expect(
      await readings({
        ...base,
        captured_at: "2026-12-11T11:59:55Z",
        sample_valid_until: "2026-12-11T11:59:59Z",
      }),
    ).toMatchObject({ value: null, fresh: false, quality: "stale" });
  });

  it("computes statistics from the server's whole-window figures with period, coverage and gaps", async () => {
    const { context, calls } = fakeApi();
    const result = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    expect(result.status).toBe("available");
    const item = result.items[0];
    expect(item).toMatchObject({
      compactLabel: "115-1",
      minimum: 2.1,
      maximum: 6.8,
      validCount: 8600,
      invalidCount: 40,
    });
    expect(item.average).toBeCloseTo(4.05, 10);
    expect(item.provenance).toMatchObject({
      source: "GET /api/v1/telemetry/history/aggregate",
      recordCount: 8640,
      coveragePercent: 99,
      gapCount: 2,
      gapTotalSeconds: 864,
      kind: "measured",
    });
    const aggregate = calls.find((call) => call.url.pathname.endsWith("/history/aggregate"))!;
    expect(aggregate.url.searchParams.getAll("series")).toEqual([
      "edge-01|XJP60D-S:rs485-sdm120:1|rs485-sdm120:1-S01|temperature",
    ]);
    expect(aggregate.url.searchParams.get("statistics")).toBe("true");
  });

  it("reads the whole latest-series catalog, page by page (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    const { context, calls } = fakeApi({
      "/api/v1/telemetry/latest": (url) => {
        const offset = Number(url.searchParams.get("offset") ?? "0");
        const first = offset === 0;
        return json({
          items: [
            first
              ? sample("rs485-sdm120:7-S01", "XJP60D-S:rs485-sdm120:7")
              : sample("rs485-sdm120:1-S01", "XJP60D-S:rs485-sdm120:1"),
          ],
          count: 1,
          limit: 1000,
          offset,
          next_offset: first ? 1000 : null,
          snapshot_at: "2026-12-11T12:00:00Z",
        });
      },
    });
    const result = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    expect(result.status).toBe("available");
    const pages = calls.filter((call) => call.url.pathname === "/api/v1/telemetry/latest");
    expect(pages.map((call) => call.url.searchParams.get("offset") ?? "0")).toEqual(["0", "1000"]);
  });

  it("counts a moved sensor's readings only from when it joined this equipment (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    type Binding = Omit<ReturnType<typeof binding>, "unbound_at" | "unbound_by"> & {
      unbound_at: string | null;
      unbound_by: string | null;
    };
    const scheme = (open: Binding[], history: Binding[] = open) => ({
      [`/api/v1/equipment/${equipmentId}/structural-snapshot`]: () => json({ ...snapshot(), bindings: open }),
      [`/api/v1/equipment/${equipmentId}/sensor-bindings`]: (url: URL) => {
        expect(url.searchParams.get("include_history")).toBe("true");
        return json({ items: history });
      },
    });
    const moved: Binding = {
      ...binding("rs485-sdm120:1-S01", "DIX-115-T01"),
      bound_at: "2026-12-11T06:00:00Z",
    };
    const { context, calls } = fakeApi(scheme([moved]));
    const result = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    const aggregate = calls.find((call) => call.url.pathname.endsWith("/history/aggregate"))!;
    expect(new Date(aggregate.url.searchParams.get("from")!).toISOString()).toBe("2026-12-11T06:00:00.000Z");
    expect(result.items[0].provenance).toMatchObject({
      boundToEquipmentSince: "2026-12-11T06:00:00.000Z",
      period: { from: "2026-12-11T06:00:00.000Z" },
    });

    // renaming in place closes and reopens the binding in one save: the sensor never left, the period is whole
    const renamedAt = "2026-12-11T06:00:00Z";
    const before: Binding = {
      ...binding("rs485-sdm120:1-S01", "old name"),
      id: "b-old",
      bound_at: "2026-12-01T00:00:00Z",
      unbound_at: renamedAt,
      unbound_by: "operator",
    };
    const renamed = fakeApi(scheme([moved], [before, moved]));
    await runAssistantTool("get_temperature_statistics", renamed.context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "relative", hours: 24 },
    });
    const whole = renamed.calls.find((call) => call.url.pathname.endsWith("/history/aggregate"))!;
    expect(new Date(whole.url.searchParams.get("from")!).toISOString()).toBe("2026-12-10T12:00:00.000Z");

    // a sensor that joined after the period has no readings for this equipment in it
    const late = fakeApi(scheme([moved]));
    const empty = await runAssistantTool("get_temperature_statistics", late.context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "absolute", from: "2026-12-10T00:00:00Z", to: "2026-12-11T00:00:00Z" },
    });
    expect(empty).toMatchObject({
      status: "unavailable",
      items: [],
      joinedAfterPeriod: ["rs485-sdm120:1-S01"],
    });
    expect(late.calls.some((call) => call.url.pathname.endsWith("/history/aggregate"))).toBe(false);
  });

  it("asks for more than 24 series in several requests and drops none (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    const channels = Array.from({ length: 30 }, (_, index) => `rs485-sdm120:${index + 1}-S01`);
    const telemetryId = (channel: string) => `XJP60D-S:${channel.split("-S")[0]}`;
    const { context, calls } = fakeApi({
      [`/api/v1/equipment/${equipmentId}/structural-snapshot`]: () =>
        json({
          ...snapshot(),
          bindings: channels.map((channel, index) => binding(channel, `DIX-1${index}-T01`)),
          channels: channels.map((channel) => ({ ...snapshot().channels[0], channel_id: channel })),
        }),
      [`/api/v1/equipment/${equipmentId}/sensor-bindings`]: () =>
        json({ items: channels.map((channel, index) => binding(channel, `DIX-1${index}-T01`)) }),
      "/api/v1/telemetry/latest": () =>
        json({
          items: channels.map((channel) => sample(channel, telemetryId(channel))),
          count: channels.length,
          limit: 1000,
          offset: 0,
          next_offset: null,
          snapshot_at: "2026-12-11T12:00:00Z",
        }),
      "/api/v1/telemetry/history/aggregate": (url) =>
        json({
          from_ms: 0,
          to_ms: 1,
          bucket_ms: 1,
          bucket_count: 60,
          snapshot_at: "2026-12-11T12:00:00Z",
          series: url.searchParams.getAll("series").map((key) => {
            const [, equipment, channel] = key.split("|");
            return aggregateSeries(channel, equipment);
          }),
        }),
    });
    const result = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    const requests = calls.filter((call) => call.url.pathname.endsWith("/history/aggregate"));
    expect(requests.map((call) => call.url.searchParams.getAll("series").length)).toEqual([24, 6]);
    expect(result.items).toHaveLength(30);
    expect(new Set(result.items.map((item) => item.channelId))).toEqual(new Set(channels));
  });

  it("is unavailable when the period holds no readings, and keeps the empty series for data quality (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    const empty = {
      ...aggregateSeries("rs485-sdm120:1-S01", "XJP60D-S:rs485-sdm120:1"),
      count: 0,
      valid_count: 0,
      minimum: null,
      maximum: null,
      average: null,
      first_ms: null,
      last_ms: null,
      statistics: null,
    };
    const { context } = fakeApi({
      "/api/v1/telemetry/history/aggregate": () =>
        json({
          from_ms: 0,
          to_ms: 1,
          bucket_ms: 1,
          bucket_count: 60,
          snapshot_at: "2026-12-11T12:00:00Z",
          series: [empty],
        }),
    });
    const params = { equipmentId, channelIds: ["rs485-sdm120:1-S01"] };
    const result = await runAssistantTool("get_data_quality", context, {
      ...params,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(result).toMatchObject({
      status: "unavailable",
      reason: "no stored readings in the period",
      items: [{ channelId: "rs485-sdm120:1-S01", validCount: 0, provenance: { recordCount: 0 } }],
    });
    const comparison = await runAssistantTool("compare_periods", context, {
      ...params,
      firstRange: { type: "relative", hours: 24 },
      secondRange: { type: "relative", hours: 48 },
    });
    expect(comparison).toMatchObject({ status: "unavailable" });
  });

  it("resolves a sensor the snapshot calls «unknown» from its telemetry series (#2278 review)", async () => {
    const json = (body: unknown) =>
      new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
    // the placeholder `_legacy_node_channels` builds for a binding outside its node's newest samples
    const legacy = {
      ...snapshot().channels[0],
      metric: "unknown",
      unit: "—",
      latest_value: null,
      quality: "no-data",
      sample_state: "unknown",
    };
    const { context, calls } = fakeApi({
      [`/api/v1/equipment/${equipmentId}/structural-snapshot`]: () =>
        json({ ...snapshot(), bindings: [binding("rs485-sdm120:1-S01", "DIX-115-T01")], channels: [legacy] }),
    });
    const temperature = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    expect(temperature.status).toBe("available");
    expect(temperature.items).toEqual([
      expect.objectContaining({ channelId: "rs485-sdm120:1-S01", maximum: 6.8 }),
    ]);
    expect(calls.some((call) => call.url.pathname.endsWith("/history/aggregate"))).toBe(true);
    // its series is a temperature, so a pressure question still finds nothing to answer with
    const pressure = await runAssistantTool("get_pressure_statistics", context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(pressure).toMatchObject({ status: "unavailable", items: [] });
  });

  it("is honest when no sensor or series exists", async () => {
    const { context } = fakeApi();
    const pressure = await runAssistantTool("get_pressure_statistics", context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(pressure).toMatchObject({ status: "unavailable", items: [] });
  });

  it("rejects invalid parameters before any request", async () => {
    const { context, calls } = fakeApi();
    await expect(
      runAssistantTool("get_current_readings", context, { equipmentId: "../../admin" }),
    ).rejects.toMatchObject({
      code: "invalid_parameters",
    });
    await expect(
      runAssistantTool("get_temperature_statistics", context, {
        equipmentId,
        timeRange: { type: "relative", hours: 10_000 },
      }),
    ).rejects.toMatchObject({ code: "invalid_parameters" });
    await expect(runAssistantTool("get_alert_history", context, { state: "deleted" })).rejects.toMatchObject({
      code: "invalid_parameters",
    });
    await expect(runAssistantTool("list_equipment", context, [] as unknown as object)).rejects.toMatchObject({
      code: "invalid_parameters",
    });
    expect(calls).toHaveLength(0);
  });

  it("reads active alerts through the alert journal", async () => {
    const { context, calls } = fakeApi();
    await expect(runAssistantTool("get_active_alerts", context)).resolves.toMatchObject({
      status: "available",
      total: 0,
    });
    expect(calls[0].url.searchParams.get("state")).toBe("active");
  });
});
