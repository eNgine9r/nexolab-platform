import { describe, expect, it, vi } from "vitest";

import {
  ASSISTANT_TOOLS,
  countTemperatureSamples,
  DERIVED_PERIOD_MAX_MOMENTS,
  DERIVED_PERIOD_MAX_READS,
  derivedPeriodMoments,
  getCompressorRuntime,
  getEnergyConsumption,
  getRefrigerationMetrics,
  getRefrigerationMetricsPeriod,
  runAssistantTool,
  type ToolContext,
} from "./engineering-tools";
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
    // #2283 (AI-06): the one defrost tool only reads the controller's reported state
    expect(Object.keys(ASSISTANT_TOOLS).filter((name) => /defrost/i.test(name))).toEqual([
      "get_defrost_cycles",
    ]);
    expect(
      Object.keys(ASSISTANT_TOOLS)
        .filter((name) => name !== "get_defrost_cycles")
        .every((name) => !/write|set|start|stop|defrost|relay|sql|shell|delete/i.test(name)),
    ).toBe(true);
    expect(
      Object.keys(ASSISTANT_TOOLS).every(
        (name) => !/write|set|start|stop|relay|sql|shell|delete/i.test(name),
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

  it("computes the same statistics from raw readings on a server without aggregated history (#2283)", async () => {
    // the deployed backend 75ceb465 predates #1811: /history/aggregate answers 404. The REST client remembers such a
    // server per API base, so this backend has its own base (#2423 review) and the other tests keep theirs.
    const readings = (url: URL) => {
      const from = Date.parse(url.searchParams.get("from") as string);
      const to = Date.parse(url.searchParams.get("to") as string);
      const channel = url.searchParams.get("channel_id");
      const items = [];
      for (let t = Math.ceil(from / 60_000) * 60_000; t < to; t += 60_000) {
        const value = 2 + ((t / 60_000) % 5); // 2, 3, 4, 5, 6 repeating
        for (const own of ["rs485-sdm120:1-S01", "rs485-sdm120:1-S02"]) {
          if (channel !== null && own !== channel) continue;
          items.push({
            ...sample(own, "XJP60D-S:rs485-sdm120:1"),
            event_id: `${own}-${t}`,
            captured_at: new Date(t).toISOString(),
            value: own.endsWith("S02") ? value + 100 : value,
          });
        }
      }
      items.reverse(); // newest first, as the server pages
      const limit = Number(url.searchParams.get("limit") ?? 1000);
      const page = items.slice(0, limit);
      return new Response(
        JSON.stringify({
          items: page,
          count: page.length,
          limit,
          offset: 0,
          next_offset: items.length > limit ? limit : null,
          snapshot_at: "2026-12-11T12:00:00Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const fake = fakeApi({
      "/api/v1/telemetry/history/aggregate": () =>
        new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 }),
      "/api/v1/telemetry/history": readings,
    });
    const calls = fake.calls;
    const context: ToolContext = { ...fake.context, apiBaseUrl: "http://telemetry-75ceb.local:8082" };
    const result = (await runAssistantTool("get_temperature_statistics", context, {
      equipmentId,
      channelIds: ["rs485-sdm120:1-S01"],
      timeRange: { type: "relative", hours: 24 },
    })) as Awaited<ReturnType<(typeof ASSISTANT_TOOLS)["get_temperature_statistics"]>>;
    expect(result.status).toBe("available");
    const item = result.items.find((entry) => entry.channelId === "rs485-sdm120:1-S01")!;
    expect(item).toMatchObject({ minimum: 2, maximum: 6, invalidCount: 0 });
    expect(item.average).toBeCloseTo(4, 1);
    expect(item.validCount).toBeGreaterThan(1400);
    expect(item.provenance.source).toContain("raw readings; this server has no aggregated history");
    expect(item.series?.length ?? 0).toBeGreaterThan(0);
    const raw = calls.filter((call) => call.url.pathname === "/api/v1/telemetry/history");
    expect(raw.length).toBeGreaterThan(0);
    for (const call of raw) {
      // one series per read: the asked channel only
      expect(call.url.searchParams.get("metric")).toBe("temperature");
      expect(call.url.searchParams.get("equipment_id")).toBe("XJP60D-S:rs485-sdm120:1");
      expect(call.url.searchParams.get("channel_id")).toBe("rs485-sdm120:1-S01");
    }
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

describe("compressor runtime (#2283, AI-06)", () => {
  const BOUND = {
    id: "binding-1",
    equipment_id: equipmentId,
    node_id: "edge-01",
    controller_family: "embraco",
    controller_equipment_id: "embraco-1",
    unit_id: 1,
    profile_version: "embraco-v1",
    bound_at: "2026-12-01T00:00:00Z",
    verified_from_telemetry: true,
  };
  const PERIOD_START = Date.parse("2026-12-10T12:00:00Z");
  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  /** Compressor speed every `stepMs`: off for 6 h, on for 6 h, off, on (from the start of the asked day). */
  function speedHistory(stepMs = 60_000) {
    return (url: URL) => {
      const from = Date.parse(url.searchParams.get("from") as string);
      const to = Date.parse(url.searchParams.get("to") as string);
      const limit = Number(url.searchParams.get("limit") ?? 200);
      const items = [];
      for (let t = Math.ceil(from / stepMs) * stepMs; t < to; t += stepMs) {
        const hour = Math.floor(((((t - PERIOD_START) % 86_400_000) + 86_400_000) % 86_400_000) / 3_600_000);
        const on = (hour >= 6 && hour < 12) || hour >= 18;
        items.push({
          event_id: `speed-${t}`,
          node_id: "edge-01",
          captured_at: new Date(t).toISOString(),
          metric: "compressor.speed",
          value: on ? 3000 : 0,
          unit: "rpm",
          quality: "valid",
          source: "embraco",
          equipment_id: "embraco-1",
          channel_id: "embraco-1:compressor.speed",
          alarm: null,
          raw_value: on ? 3000 : 0,
          raw_status: 0,
        });
      }
      items.reverse(); // newest first, as the API pages
      const page = items.slice(0, limit);
      return respond({
        items: page,
        count: page.length,
        limit,
        offset: 0,
        next_offset: items.length > limit ? limit : null,
        snapshot_at: "2026-12-11T12:00:00Z",
      });
    };
  }

  function runtimeApi(binding: unknown = BOUND, history = speedHistory()) {
    return fakeApi({
      [`/api/v1/equipment/${equipmentId}/controller-binding`]: () =>
        binding ? respond(binding) : respond({ detail: "not found" }, 404),
      "/api/v1/telemetry/history": history,
    });
  }

  it("computes Kwork from the bound controller's speed with the controller screen's algorithm", async () => {
    const { calls, context } = runtimeApi();
    const result = await getCompressorRuntime(context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(ASSISTANT_TOOLS.get_compressor_runtime).toBe(getCompressorRuntime);
    expect(result).toMatchObject({
      status: "available",
      equipmentId,
      startCount: 2,
      continuityBreaks: 0,
      provenance: { kind: "calculated", boundToEquipmentSince: null, recordCount: 1440 },
    });
    // on 6 h + 5 h 59 min of 23 h 59 min observed (the last reading has no successor)
    expect(result.runningSeconds).toBe(43_140);
    expect(result.observedSeconds).toBe(86_340);
    expect(result.dutyPercent).toBeCloseTo((43_140 / 86_340) * 100, 6);
    expect(result.coveragePercent).toBeCloseTo((86_340 / 86_400) * 100, 6);
    // the result carries computed values only, never the readings
    expect(JSON.stringify(result)).not.toContain("speed-");
    const history = calls.filter((call) => call.url.pathname === "/api/v1/telemetry/history");
    expect(history.length).toBeGreaterThan(0);
    for (const call of history) {
      expect(call.init.method).toBe("GET");
      expect(call.url.searchParams.get("metric")).toBe("compressor.speed");
      expect(call.url.searchParams.get("equipment_id")).toBe("embraco-1");
      expect(call.url.searchParams.get("node_id")).toBe("edge-01");
      expect(call.url.searchParams.has("channel_id")).toBe(false);
    }
  });

  it("counts only the time since the controller was bound to this cabinet", async () => {
    const { calls, context } = runtimeApi({ ...BOUND, bound_at: "2026-12-11T00:00:00Z" });
    const result = await getCompressorRuntime(context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(result.status).toBe("available");
    expect(result.provenance.boundToEquipmentSince).toBe("2026-12-11T00:00:00.000Z");
    expect(result.requestedSeconds).toBe(12 * 3600);
    for (const call of calls.filter((item) => item.url.pathname === "/api/v1/telemetry/history")) {
      expect(Date.parse(call.url.searchParams.get("from") as string)).toBeGreaterThanOrEqual(
        Date.parse("2026-12-11T00:00:00Z"),
      );
    }
  });

  it("says why there is no value instead of making one up", async () => {
    const none = runtimeApi(null);
    const day = { type: "relative", hours: 24 };
    const unbound = await runAssistantTool("get_compressor_runtime", none.context, {
      equipmentId,
      timeRange: day,
    });
    expect(unbound).toMatchObject({
      status: "unavailable",
      reason: "no compressor controller is bound to this equipment",
      dutyPercent: null,
    });
    expect(none.calls.some((call) => call.url.pathname === "/api/v1/telemetry/history")).toBe(false);

    const later = runtimeApi({ ...BOUND, bound_at: "2026-12-11T13:00:00Z" });
    expect(
      await runAssistantTool("get_compressor_runtime", later.context, { equipmentId, timeRange: day }),
    ).toMatchObject({
      status: "unavailable",
      reason: "the controller was bound to this equipment after the period",
    });

    // 31 days of a reading every 10 s is far beyond the budget: refused after the first slice, not loaded
    const dense = runtimeApi(BOUND, speedHistory(10_000));
    const month = await runAssistantTool("get_compressor_runtime", dense.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 31 * 24 },
    });
    expect(month).toMatchObject({
      status: "unavailable",
      reason: "too many readings in the period for one answer; choose a shorter period",
    });
    expect(
      dense.calls.filter((call) => call.url.pathname === "/api/v1/telemetry/history").length,
    ).toBeLessThan(40);
  });

  it("refuses a period longer than 31 days before any request", async () => {
    const { calls, context } = runtimeApi();
    await expect(
      runAssistantTool("get_compressor_runtime", context, {
        equipmentId,
        timeRange: { type: "relative", hours: 32 * 24 },
      }),
    ).rejects.toMatchObject({ code: "invalid_parameters" });
    expect(calls).toEqual([]);
  });
});

describe("refrigeration metrics at this moment (#2283, AI-06)", () => {
  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const circuits = {
    items: [
      { id: "c-1", equipment_id: equipmentId, business_key: "A", display_name: "Контур A" },
      { id: "c-other", equipment_id: "other", business_key: "B", display_name: "Чужий контур" },
    ],
  };
  function derived(url: URL) {
    const at = url.searchParams.get("observation_at") as string;
    const metric = (name: string, unit: string, value: number | null) => ({
      metric: name,
      availability: value === null ? "unavailable" : "available",
      reason_codes: value === null ? ["raw_sample_unavailable"] : [],
      observation_at: at,
      computed_at: at,
      kernel_result: {
        metric: name,
        availability: value === null ? "unavailable" : "available",
        unit,
        value,
        effective_at: value === null ? null : "2026-12-11T11:59:50Z",
      },
    });
    return respond({
      circuit_id: "c-1",
      observation_at: at,
      metrics: [
        metric("refrigeration.temperature.evaporation_saturation", "degC", -9.84),
        metric("refrigeration.temperature.condensation_saturation", "degC", 38.2),
        metric("refrigeration.superheat", "K", 7.15),
        metric("refrigeration.subcooling", "K", null),
      ],
    });
  }

  it("reads only this cabinet's circuits and returns the server's derived values", async () => {
    const { calls, context } = fakeApi({
      "/api/v1/refrigeration/circuits": () => respond(circuits),
      "/api/v1/refrigeration/circuits/c-1/derived": derived,
    });
    const result = await getRefrigerationMetrics(context, { equipmentId });
    expect(ASSISTANT_TOOLS.get_refrigeration_metrics).toBe(getRefrigerationMetrics);
    expect(result.status).toBe("available");
    expect(result.items).toHaveLength(1);
    expect(result.items[0].circuit).toBe("Контур A");
    const superheat = result.items[0].metrics.find((metric) => metric.metric === "refrigeration.superheat");
    expect(superheat).toMatchObject({ available: true, value: 7.15, unit: "K" });
    const subcooling = result.items[0].metrics.find((metric) => metric.metric === "refrigeration.subcooling");
    expect(subcooling).toMatchObject({
      available: false,
      value: null,
      reasonCodes: ["raw_sample_unavailable"],
    });
    expect(calls.some((call) => call.url.pathname.includes("c-other"))).toBe(false);
    for (const call of calls) expect(call.init.method).toBe("GET");
    expect(calls.at(-1)?.url.searchParams.get("observation_at")).toBe(NOW.toISOString());
  });

  it("says when the cabinet has no circuit", async () => {
    const { context } = fakeApi({ "/api/v1/refrigeration/circuits": () => respond({ items: [] }) });
    expect(await getRefrigerationMetrics(context, { equipmentId })).toMatchObject({
      status: "unavailable",
      reason: "no refrigeration circuit is configured for this equipment",
      items: [],
    });
  });
});

describe("measurement counts from raw readings (#2440, AI-06)", () => {
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
  const TELEMETRY_EQUIPMENT = "XJP60D-S:rs485-sdm120:1";
  const CHANNELS = [1, 2, 3, 4, 5, 6].map((index) => `rs485-sdm120:1-S0${index}`);
  const DAY_START = Date.parse("2026-12-10T12:00:00.000Z");

  /** Six bound temperature sensors on one cabinet, each in the latest-series catalog. */
  function sixSensors(extra: Partial<Record<string, (url: URL) => Response>> = {}) {
    const bindings = CHANNELS.map((channel, index) => binding(channel, `DIX-115-T0${index + 1}`));
    const channels = CHANNELS.map((channel) => ({
      ...snapshot().channels[0],
      channel_id: channel,
    }));
    return fakeApi({
      [`/api/v1/equipment/${equipmentId}/structural-snapshot`]: () =>
        json({ ...snapshot(), bindings, channels }),
      [`/api/v1/equipment/${equipmentId}/sensor-bindings`]: () => json({ items: bindings }),
      "/api/v1/telemetry/latest": () =>
        json({
          items: CHANNELS.map((channel) => sample(channel, TELEMETRY_EQUIPMENT)),
          count: CHANNELS.length,
          limit: 1000,
          offset: 0,
          next_offset: null,
          snapshot_at: "2026-12-11T12:00:00Z",
        }),
      ...extra,
    });
  }

  /** The raw history API: rows of the asked channel inside [from, to), newest first, `limit` per page. */
  function history(
    rows: (
      channel: string,
    ) => { at: number; value: number | null; quality?: string; id?: string; unit?: string }[],
  ) {
    return (url: URL) => {
      const from = Date.parse(url.searchParams.get("from") as string);
      const to = Date.parse(url.searchParams.get("to") as string);
      const channel = url.searchParams.get("channel_id") as string;
      const items = rows(channel)
        .filter((row) => row.at >= from && row.at < to)
        .map((row) => ({
          ...sample(channel, TELEMETRY_EQUIPMENT),
          event_id: row.id ?? `${channel}-${row.at}`,
          captured_at: new Date(row.at).toISOString(),
          value: row.value,
          quality: row.quality ?? "valid",
          unit: row.unit ?? "degC",
        }))
        .reverse();
      const limit = Number(url.searchParams.get("limit") ?? 1000);
      const page = items.slice(0, limit);
      return json({
        items: page,
        count: page.length,
        limit,
        offset: 0,
        next_offset: items.length > limit ? limit : null,
        snapshot_at: "2026-12-11T12:00:00Z",
      });
    };
  }

  /** 8640 valid readings every 10 s over the day, all below 25 °C; 4.2 °C exactly at every 100th. */
  const day = () =>
    Array.from({ length: 8640 }, (_, index) => ({
      at: DAY_START + index * 10_000,
      value: index % 100 === 0 ? 4.2 : 2 + (index % 50) / 10,
    }));

  it("counts 51 840 readings of six sensors over 24 hours, none at 25 °C (the reported question)", async () => {
    const api = sixSensors({
      "/api/v1/telemetry/history/aggregate": () => json({ detail: "must not be read" }),
      "/api/v1/telemetry/history": history(() => day()),
    });
    const result = await countTemperatureSamples(api.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
      predicate: {
        comparator: "eq",
        value: 25,
        low: null,
        high: null,
        lowInclusive: false,
        highInclusive: false,
        tolerance: null,
        unit: "degC",
      },
    });
    expect(ASSISTANT_TOOLS.count_temperature_samples).toBe(countTemperatureSamples);
    expect(result.status).toBe("available");
    expect(result.items).toHaveLength(6);
    for (const item of result.items) {
      expect(item.counts).toEqual({
        records: 8640,
        valid: 8640,
        invalidRecords: 0,
        duplicateRecords: 0,
        matches: 0,
        otherUnitRecords: 0,
      });
    }
    expect(result.items.reduce((sum, item) => sum + (item.counts?.valid ?? 0), 0)).toBe(51_840);
    // a count never reads the aggregate (its buckets hold no single readings); one series per raw read, GET only
    expect(api.calls.some((call) => call.url.pathname.endsWith("/history/aggregate"))).toBe(false);
    const raw = api.calls.filter((call) => call.url.pathname === "/api/v1/telemetry/history");
    expect(new Set(raw.map((call) => call.url.searchParams.get("channel_id")))).toEqual(new Set(CHANNELS));
    for (const call of api.calls) expect(call.init.method).toBe("GET");
  });

  it("counts an exact stored value and a range across pages", async () => {
    const api = sixSensors({ "/api/v1/telemetry/history": history(() => day()) });
    const equal = await countTemperatureSamples(api.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: {
        comparator: "eq",
        value: 4.2,
        low: null,
        high: null,
        lowInclusive: false,
        highInclusive: false,
        tolerance: null,
        unit: "degC",
      },
    });
    expect(equal.items).toHaveLength(1);
    // every stored 4.2 matches (every 100th reading, and 2 + 22 / 10), across the nine pages of the day
    const exact = day().filter((row) => row.value === 4.2).length;
    expect(exact).toBeGreaterThan(87);
    expect(equal.items[0].counts?.matches).toBe(exact);
    const range = await countTemperatureSamples(api.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: {
        comparator: "between",
        value: null,
        low: 2,
        high: 2.4,
        lowInclusive: true,
        highInclusive: false,
        tolerance: null,
        unit: "degC",
      },
    });
    const expected = day().filter((row) => row.value >= 2 && row.value < 2.4).length;
    expect(range.items[0].counts?.matches).toBe(expected);
  });

  it("excludes invalid readings, counts a repeated timestamp once and keeps the period's edges", async () => {
    const at = (seconds: number) => DAY_START + 3_600_000 + seconds * 1000;
    const api = sixSensors({
      "/api/v1/telemetry/history": history((channel) =>
        channel === CHANNELS[0]
          ? [
              { at: at(0), value: 25 },
              { at: at(0), value: 26, id: "same-millisecond" },
              { at: at(10), value: 25, quality: "sensor_error" },
              { at: at(20), value: null },
              { at: at(30), value: 24.96 },
              { at: at(40), value: -3 },
              // before the period: never counted
              { at: DAY_START - 10_000, value: 25 },
            ]
          : [],
      ),
    });
    const result = await countTemperatureSamples(api.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: {
        comparator: "eq",
        value: 25,
        low: null,
        high: null,
        lowInclusive: false,
        highInclusive: false,
        tolerance: null,
        unit: "degC",
      },
    });
    expect(result.items[0].counts).toEqual({
      records: 6,
      valid: 3,
      invalidRecords: 2,
      duplicateRecords: 1,
      matches: 1,
      otherUnitRecords: 0,
    });
  });

  it("applies a °C condition to °C readings only, naming readings in another unit (#2447 review)", async () => {
    const at = (seconds: number) => DAY_START + 3_600_000 + seconds * 1000;
    const api = sixSensors({
      "/api/v1/telemetry/history": history((channel) =>
        channel === CHANNELS[0]
          ? [
              { at: at(0), value: 40, unit: "degF" },
              { at: at(10), value: 4 },
              { at: at(20), value: 6 },
            ]
          : [],
      ),
    });
    const result = await countTemperatureSamples(api.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: {
        comparator: "gt",
        value: 5,
        low: null,
        high: null,
        lowInclusive: false,
        highInclusive: false,
        tolerance: null,
        unit: "degC",
      },
    });
    // 40 °F is neither counted nor compared with 5 °C
    expect(result.items[0].counts).toMatchObject({ valid: 2, matches: 1, otherUnitRecords: 1 });

    // #2447 review: a later reading in another unit never labels the °C count with that unit
    const later = sixSensors({
      "/api/v1/telemetry/history": history((channel) =>
        channel === CHANNELS[0]
          ? [
              { at: at(0), value: 6 },
              { at: at(10), value: 40, unit: "degF" },
            ]
          : [],
      ),
    });
    const relabelled = await countTemperatureSamples(later.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: null,
    });
    expect([relabelled.items[0].counts?.valid, relabelled.items[0].unit]).toEqual([1, "degC"]);

    // #2447 review: the coverage of a count is that of the °C readings it counted (hours apart, so it is not 0)
    const hour = 3_600;
    // a reading every 10 minutes: 4 hours in °F, then 4 hours in °C
    const run = (fromSeconds: number, value: number, unit?: string) =>
      Array.from({ length: 25 }, (_, step) => ({
        at: at(fromSeconds + step * 600),
        value,
        ...(unit ? { unit } : {}),
      }));
    const mixedSeries = sixSensors({
      "/api/v1/telemetry/history": history((channel) =>
        channel === CHANNELS[0] ? [...run(0, 40, "degF"), ...run(4 * hour + 600, 4)] : [],
      ),
    });
    const celsiusOnly = sixSensors({
      "/api/v1/telemetry/history": history((channel) =>
        channel === CHANNELS[0] ? run(4 * hour + 600, 4) : [],
      ),
    });
    const mixed = await countTemperatureSamples(mixedSeries.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: null,
    });
    const counted = await countTemperatureSamples(celsiusOnly.context, {
      equipmentId,
      channelIds: [CHANNELS[0]],
      timeRange: { type: "relative", hours: 24 },
      predicate: null,
    });
    expect((counted.items[0].provenance.coveragePercent ?? 0) > 0).toBe(true);
    expect(mixed.items[0].provenance.coveragePercent).toBe(counted.items[0].provenance.coveragePercent);
  });

  it("refuses a period with more than 125 000 readings instead of a partial count", async () => {
    // a reading every second for 31 days: far over the budget of one answer
    const api = sixSensors({
      "/api/v1/telemetry/history": (url) => {
        const to = Date.parse(url.searchParams.get("to") as string);
        const limit = Number(url.searchParams.get("limit") ?? 1000);
        const items = Array.from({ length: limit }, (_, index) => ({
          ...sample(CHANNELS[0], TELEMETRY_EQUIPMENT),
          event_id: `dense-${to - (index + 1) * 1000}`,
          captured_at: new Date(to - (index + 1) * 1000).toISOString(),
          value: 4,
        }));
        return json({
          items,
          count: items.length,
          limit,
          offset: 0,
          next_offset: limit,
          snapshot_at: "2026-12-11T12:00:00Z",
        });
      },
    });
    const result = await countTemperatureSamples(api.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 * 31 },
    });
    expect(result.status).toBe("unavailable");
    expect(result.reason).toBe("too many readings in the period for one answer; choose a shorter period");
    expect(result.items).toEqual([]);
  });

  it("stops when the request is cancelled and refuses a forged condition before any read", async () => {
    const api = sixSensors({ "/api/v1/telemetry/history": history(() => day()) });
    const controller = new AbortController();
    controller.abort();
    let cancelled = false;
    try {
      await countTemperatureSamples(
        { ...api.context, signal: controller.signal },
        { equipmentId, timeRange: { type: "relative", hours: 24 } },
      );
    } catch {
      cancelled = true;
    }
    expect(cancelled).toBe(true);
    const before = api.calls.length;
    let refused: unknown = null;
    try {
      await countTemperatureSamples(api.context, {
        equipmentId,
        timeRange: { type: "relative", hours: 24 },
        predicate: { comparator: "gt", value: "8; DROP TABLE", unit: "degC" },
      });
    } catch (error) {
      refused = error;
    }
    expect((refused as AssistantToolError).code).toBe("invalid_parameters");
    expect(api.calls.length).toBe(before);
  });
});

describe("refrigeration metrics over a period (#2283, AI-06)", () => {
  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const circuits = {
    items: [
      { id: "c-1", equipment_id: equipmentId, business_key: "A", display_name: "Контур A" },
      { id: "c-other", equipment_id: "other", business_key: "B", display_name: "Чужий контур" },
    ],
  };
  /** Superheat rises by 0.5 K per hour from 4 K at 06:00 UTC; before 08:00 there is no subcooling input. */
  function derived(url: URL) {
    const at = url.searchParams.get("observation_at") as string;
    const hours = (Date.parse(at) - Date.parse("2026-12-11T06:00:00.000Z")) / 3_600_000;
    const metric = (name: string, unit: string, value: number | null, reason = "raw_sample_unavailable") => ({
      metric: name,
      availability: value === null ? "unavailable" : "available",
      reason_codes: value === null ? [reason] : [],
      observation_at: at,
      computed_at: NOW.toISOString(),
      kernel_result:
        value === null ? null : { metric: name, availability: "available", unit, value, effective_at: at },
    });
    return respond({
      circuit_id: "c-1",
      observation_at: at,
      metrics: [
        metric("refrigeration.temperature.evaporation_saturation", "degC", -10),
        metric("refrigeration.temperature.condensation_saturation", "degC", 38),
        metric("refrigeration.superheat", "K", 4 + 0.5 * hours),
        metric("refrigeration.subcooling", "K", hours >= 2 ? 3 : null),
      ],
    });
  }

  it("places whole moments with the smallest step that fits the limit", () => {
    const day = derivedPeriodMoments(
      new Date("2026-12-10T12:00:00.000Z"),
      new Date("2026-12-11T12:00:00.000Z"),
      DERIVED_PERIOD_MAX_MOMENTS,
    );
    expect(day?.stepMinutes).toBe(30);
    expect(day?.moments).toHaveLength(49);
    expect(day?.moments[0].toISOString()).toBe("2026-12-10T12:00:00.000Z");
    expect(day?.moments.at(-1)?.toISOString()).toBe("2026-12-11T12:00:00.000Z");
    const sixHours = derivedPeriodMoments(
      new Date("2026-12-11T06:00:20.000Z"),
      new Date("2026-12-11T12:00:20.000Z"),
      DERIVED_PERIOD_MAX_MOMENTS,
    );
    expect(sixHours?.stepMinutes).toBe(10);
    expect(sixHours?.moments[0].toISOString()).toBe("2026-12-11T06:10:00.000Z");
    expect(sixHours?.moments).toHaveLength(36);
    const month = derivedPeriodMoments(
      new Date("2026-11-10T12:00:00.000Z"),
      new Date("2026-12-11T12:00:00.000Z"),
      DERIVED_PERIOD_MAX_MOMENTS,
    );
    expect(month?.stepMinutes).toBe(1440);
    expect(month?.moments.length).toBeLessThanOrEqual(DERIVED_PERIOD_MAX_MOMENTS);
    // #2438 review: many circuits share the read budget; a 31-day period still fits with steps of whole days
    for (const circuits of [4, 8]) {
      const limit = Math.floor(DERIVED_PERIOD_MAX_READS / circuits);
      const many = derivedPeriodMoments(
        new Date("2026-11-10T12:00:00.000Z"),
        new Date("2026-12-11T12:00:00.000Z"),
        limit,
      );
      expect(many).not.toBeNull();
      expect((many?.stepMinutes ?? 0) % 1440).toBe(0);
      expect(many?.moments.length).toBeLessThanOrEqual(limit);
      expect(many?.moments.length).toBeGreaterThan(1);
    }
    expect(
      derivedPeriodMoments(new Date("2026-12-11T12:00:10.000Z"), new Date("2026-12-11T12:00:50.000Z"), 49),
    ).toBeNull();
  });

  it("reads the server's value at each moment, one at a time, and keeps the moments without a value", async () => {
    const { calls, context } = fakeApi({
      "/api/v1/refrigeration/circuits": () => respond(circuits),
      "/api/v1/refrigeration/circuits/c-1/derived": derived,
    });
    const result = await getRefrigerationMetricsPeriod(context, {
      equipmentId,
      timeRange: { type: "relative", hours: 6 },
    });
    expect(ASSISTANT_TOOLS.get_refrigeration_metrics_period).toBe(getRefrigerationMetricsPeriod);
    expect(result.status).toBe("available");
    expect(result.stepMinutes).toBe(10);
    expect(result.firstMoment).toBe("2026-12-11T06:00:00.000Z");
    expect(result.lastMoment).toBe("2026-12-11T12:00:00.000Z");
    const reads = calls.filter((call) => call.url.pathname.endsWith("/derived"));
    expect(reads).toHaveLength(37);
    expect(reads.map((call) => call.url.searchParams.get("observation_at"))).toEqual(
      Array.from({ length: 37 }, (_, index) =>
        new Date(Date.parse("2026-12-11T06:00:00.000Z") + index * 600_000).toISOString(),
      ),
    );
    expect(calls.some((call) => call.url.pathname.includes("c-other"))).toBe(false);
    for (const call of calls) expect(call.init.method).toBe("GET");

    const superheat = result.items[0].metrics.find((metric) => metric.metric === "refrigeration.superheat");
    expect(superheat).toMatchObject({
      unit: "K",
      minimum: 4,
      minimumAt: "2026-12-11T06:00:00.000Z",
      maximum: 7,
      maximumAt: "2026-12-11T12:00:00.000Z",
      availableMoments: 37,
      moments: 37,
      unavailableReasons: [],
    });
    expect(superheat?.average).toBeCloseTo(5.5, 10);
    const subcooling = result.items[0].metrics.find((metric) => metric.metric === "refrigeration.subcooling");
    // 06:00 … 07:50 have no input: twelve moments without a value, named with the server's reason
    expect(subcooling).toMatchObject({
      minimum: 3,
      maximum: 3,
      average: 3,
      availableMoments: 25,
      moments: 37,
      unavailableReasons: [{ code: "raw_sample_unavailable", count: 12 }],
    });
  });

  it("refuses a period it cannot read and says when the cabinet has no circuit", async () => {
    const { context } = fakeApi({ "/api/v1/refrigeration/circuits": () => respond({ items: [] }) });
    expect(
      await getRefrigerationMetricsPeriod(context, {
        equipmentId,
        timeRange: { type: "relative", hours: 24 },
      }),
    ).toMatchObject({
      status: "unavailable",
      reason: "no refrigeration circuit is configured for this equipment",
      items: [],
    });
    await expect(getRefrigerationMetricsPeriod(context, { equipmentId })).rejects.toThrow(
      "a period is required",
    );
    await expect(
      getRefrigerationMetricsPeriod(context, {
        equipmentId,
        timeRange: { type: "relative", hours: 24 * 40 },
      }),
    ).rejects.toThrow("31 days");
  });
});

describe("energy consumption from linked meters (#2283, AI-06)", () => {
  const respond = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const LINK = {
    id: "link-1",
    equipment_id: equipmentId,
    node_id: "edge-01",
    meter_equipment_id: "SDM120M:commissioning-0ae914347f704234:1",
    label: "Лічильник 1",
    bound_at: "2026-12-01T00:00:00Z",
  };

  /** A cumulative counter every 30 s: 100 kWh plus 0.5 kWh per hour, optionally reset at `resetAtMs`. */
  function counterHistory(resetAtMs: number | null = null) {
    return (url: URL) => {
      const from = Date.parse(url.searchParams.get("from") as string);
      const to = Date.parse(url.searchParams.get("to") as string);
      const limit = Number(url.searchParams.get("limit") ?? 200);
      const items = [];
      for (let t = Math.ceil(from / 30_000) * 30_000; t < to; t += 30_000) {
        const hours = (t - Date.parse("2026-12-01T00:00:00Z")) / 3_600_000;
        const value = resetAtMs !== null && t >= resetAtMs ? 0.5 : 100 + hours * 0.5;
        items.push({
          event_id: `energy-${t}`,
          node_id: "edge-01",
          captured_at: new Date(t).toISOString(),
          metric: "electrical.energy.active",
          value,
          unit: "kWh",
          quality: "valid",
          source: "sdm120",
          equipment_id: LINK.meter_equipment_id,
          channel_id: "sdm120:1:energy",
          alarm: null,
          raw_value: value,
          raw_status: 0,
        });
      }
      items.reverse();
      const page = items.slice(0, limit);
      return respond({
        items: page,
        count: page.length,
        limit,
        offset: 0,
        next_offset: null,
        snapshot_at: null,
      });
    };
  }

  function energyApi(links: unknown, history = counterHistory()) {
    return fakeApi({
      [`/api/v1/equipment/${equipmentId}/energy-meters`]: () =>
        links === null ? respond({ detail: "Not Found" }, 404) : respond({ items: links }),
      "/api/v1/telemetry/history": history,
    });
  }

  it("takes the counter difference of each linked meter at the period's edges and checkpoints", async () => {
    const api = energyApi([LINK]);
    const result = await getEnergyConsumption(api.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(result.status).toBe("available");
    expect(result.meters).toHaveLength(1);
    expect(result.meters[0].status).toBe("ready");
    expect(result.meters[0].kwh).toBeCloseTo(12, 1);
    expect(result.totalKwh).toBeCloseTo(12, 1);
    const reads = api.calls.filter((call) => call.url.pathname === "/api/v1/telemetry/history");
    // two edges and the checkpoints, each one bounded page of this one meter's counter
    expect(reads.length).toBeGreaterThanOrEqual(2);
    for (const read of reads) {
      expect(read.url.searchParams.get("metric")).toBe("electrical.energy.active");
      expect(read.url.searchParams.get("equipment_id")).toBe(LINK.meter_equipment_id);
      expect(Number(read.url.searchParams.get("limit"))).toBeLessThanOrEqual(1000);
      expect(read.init.method ?? "GET").toBe("GET");
    }
  });

  it("names a reset inside the period and gives no number for it", async () => {
    const api = energyApi([LINK], counterHistory(NOW.getTime() - 6 * 3_600_000));
    const result = await getEnergyConsumption(api.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(result.status).toBe("unavailable");
    expect(result.meters[0].status).toBe("discontinuity");
    expect(result.meters[0].kwh).toBeNull();
    expect(result.totalKwh).toBeNull();
  });

  it("says why when the server has no meter links yet or none is linked", async () => {
    const older = await getEnergyConsumption(energyApi(null).context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(older.status).toBe("unavailable");
    expect(older.reason).toContain("does not offer cabinet energy meters");
    const none = await getEnergyConsumption(energyApi([]).context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(none.reason).toBe("no energy meter is linked to this equipment");
  });

  it("counts a meter linked inside the period from its link and then gives no total", async () => {
    const api = energyApi([{ ...LINK, bound_at: new Date(NOW.getTime() - 6 * 3_600_000).toISOString() }]);
    const result = await getEnergyConsumption(api.context, {
      equipmentId,
      timeRange: { type: "relative", hours: 24 },
    });
    expect(result.meters[0].status).toBe("ready");
    expect(result.meters[0].kwh).toBeCloseTo(3, 1);
    expect(result.meters[0].from).toBe(new Date(NOW.getTime() - 6 * 3_600_000).toISOString());
    expect(result.totalKwh).toBeNull();
  });
});
