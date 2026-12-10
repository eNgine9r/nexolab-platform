import {
  energyMeterIdentity,
  type CommissionedEnergyMeter,
} from "@/features/energy/energy-commissioned-meters";
import { resolveEnergyMeter } from "@/features/energy/energy-telemetry";
import { isTemperatureProbeSample, normalizeTelemetryMetric } from "./temperature-channel";
import type { TelemetryConnectionState, TelemetrySample } from "./types";

export type DashboardTelemetryStatus =
  | "demo"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stale"
  | "offline"
  | "unauthorized"
  | "forbidden"
  | "configuration_error"
  | "error";

export interface DashboardTelemetryStore {
  samples: Record<string, TelemetrySample>;
  seenEventIds: string[];
  rejectedFutureSamples: number;
}

export interface DashboardTelemetryView {
  status: DashboardTelemetryStatus;
  samples: TelemetrySample[];
  freshSamples: TelemetrySample[];
  lastCapturedAt: string | null;
  ageMs: number | null;
  rejectedFutureSamples: number;
}

export interface MergeTelemetryOptions {
  now?: Date | number;
  maxFutureSkewMs?: number;
  maxSeenEventIds?: number;
}

export interface DeriveTelemetryOptions {
  now?: Date | number;
  staleAfterMs?: number;
  /**
   * Optional per-sample freshness threshold (#1634). Lets the caller apply the cadence-aware
   * #1522 contract (server contract → observed cadence → default) without this pure module
   * depending on the Live feature. Falls back to `staleAfterMs` / 30 s when omitted.
   */
  staleAfterMsFor?: (sample: TelemetrySample) => number;
  hasLoadedSnapshot: boolean;
  connectionState: TelemetryConnectionState;
  error: Error | null;
}

export interface DashboardKpiValue {
  label: string;
  value: string;
  detail: string;
  trend: string;
  tone: "blue" | "cyan" | "green" | "red" | "amber";
  icon: "network" | "signal" | "session" | "alarm" | "energy" | "temperature";
  badge: string;
  badgeTone: "demo" | "live" | "stale" | "offline" | "error";
}

type ValidSample = TelemetrySample & { quality: "valid"; value: number };

export function createDashboardTelemetryStore(): DashboardTelemetryStore {
  return { samples: {}, seenEventIds: [], rejectedFutureSamples: 0 };
}

export function telemetrySeriesKey(sample: TelemetrySample): string {
  return [sample.node_id, sample.equipment_id, sample.channel_id, sample.metric].join(":");
}

const time = (value?: Date | number) => (value instanceof Date ? value.getTime() : (value ?? Date.now()));
const captured = (sample: TelemetrySample) => Date.parse(sample.captured_at);

export function mergeDashboardTelemetry(
  current: DashboardTelemetryStore,
  incoming: readonly TelemetrySample[],
  options: MergeTelemetryOptions = {},
): DashboardTelemetryStore {
  const now = time(options.now);
  const seen = new Set(current.seenEventIds);
  const order = [...current.seenEventIds];
  const samples = { ...current.samples };
  let rejected = current.rejectedFutureSamples;
  let changed = false;
  for (const sample of incoming) {
    if (seen.has(sample.event_id)) continue;
    const stamp = captured(sample);
    if (!Number.isFinite(stamp) || stamp > now + (options.maxFutureSkewMs ?? 30_000)) {
      rejected += 1;
      changed = true;
      continue;
    }
    seen.add(sample.event_id);
    order.push(sample.event_id);
    changed = true;
    const key = telemetrySeriesKey(sample);
    if (!samples[key] || captured(samples[key]) <= stamp) samples[key] = sample;
  }
  while (order.length > (options.maxSeenEventIds ?? 10_000)) order.shift();
  return changed ? { samples, seenEventIds: order, rejectedFutureSamples: rejected } : current;
}

export function deriveDashboardTelemetry(
  store: DashboardTelemetryStore,
  options: DeriveTelemetryOptions,
): DashboardTelemetryView {
  const now = time(options.now);
  const samples = Object.values(store.samples).sort((a, b) => captured(b) - captured(a));
  const lastCapturedAt = samples[0]?.captured_at ?? null;
  const ageMs = lastCapturedAt ? Math.max(0, now - Date.parse(lastCapturedAt)) : null;
  const staleAfterFor = (sample: TelemetrySample) =>
    options.staleAfterMsFor?.(sample) ?? options.staleAfterMs ?? 30_000;
  const freshSamples = samples.filter((sample) => now - captured(sample) <= staleAfterFor(sample));
  let status: DashboardTelemetryStatus;
  if (["unauthorized", "forbidden", "configuration_error"].includes(options.connectionState)) {
    status = options.connectionState as DashboardTelemetryStatus;
  } else if (options.error && samples.length === 0) status = "error";
  else if (!options.hasLoadedSnapshot && samples.length === 0) status = "connecting";
  else if (options.connectionState === "reconnecting") {
    status = freshSamples.length ? "reconnecting" : "stale";
  } else if (["offline", "idle"].includes(options.connectionState)) status = "offline";
  else if (!freshSamples.length) status = samples.length ? "stale" : "offline";
  else status = "live";
  return {
    status,
    samples,
    freshSamples,
    lastCapturedAt,
    ageMs,
    rejectedFutureSamples: store.rejectedFutureSamples,
  };
}

const valid = (sample: TelemetrySample): sample is ValidSample =>
  sample.quality === "valid" && sample.value !== null;
function powerInKilowatts(sample: TelemetrySample): number | null {
  if (!valid(sample) || !Number.isFinite(sample.value)) return null;
  const unit = sample.unit.trim().toLowerCase();
  return unit === "kw" ? sample.value : unit === "w" ? sample.value / 1_000 : null;
}

function currentMeterPower(
  fresh: readonly TelemetrySample[],
  commissionedMeters: readonly CommissionedEnergyMeter[],
): number[] {
  const latest = new Map<string, TelemetrySample>();
  for (const sample of fresh) {
    const metric = normalizeTelemetryMetric(sample.metric);
    if (metric !== "active_power" && metric !== "electrical_power_active") continue;

    const meter = resolveEnergyMeter(sample, commissionedMeters);
    if (!meter) continue;

    const key = energyMeterIdentity(sample.node_id, meter.equipmentId);
    const previous = latest.get(key);
    if (!previous || Date.parse(sample.captured_at) >= Date.parse(previous.captured_at)) {
      latest.set(key, sample);
    }
  }
  return [...latest.values()].map(powerInKilowatts).filter((value): value is number => value !== null);
}
const number = (value: number, digits: number) =>
  new Intl.NumberFormat("uk-UA", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);

function badge(status: DashboardTelemetryStatus) {
  if (status === "live") return { badge: "live", badgeTone: "live" as const };
  if (["reconnecting", "stale"].includes(status)) {
    return {
      badge: status === "stale" ? "stale" : "reconnect",
      badgeTone: "stale" as const,
    };
  }
  if (["unauthorized", "forbidden", "configuration_error", "error"].includes(status)) {
    return { badge: "error", badgeTone: "error" as const };
  }
  return { badge: "offline", badgeTone: "offline" as const };
}

const NO_PAUSED_CHANNELS: ReadonlySet<string> = new Set();

/**
 * @param pausedAlarmChannels #2239: `${nodeId}/${channelId}` of sensors whose cabinet is declared «Поза роботою».
 *   Their «above/below limit» flags are left out of the signals count; a connection error still counts.
 */
export function buildLiveDashboardKpis(
  view: DashboardTelemetryView,
  commissionedMeters: readonly CommissionedEnergyMeter[] = [],
  pausedAlarmChannels: ReadonlySet<string> = NO_PAUSED_CHANNELS,
): DashboardKpiValue[] {
  const mark = badge(view.status);
  const fresh = view.freshSamples;
  const good = fresh.filter(valid);
  const nodes = new Set(fresh.map((sample) => sample.node_id)).size;
  const alarms = fresh.filter(
    (sample) =>
      sample.quality === "communication_error" ||
      (sample.alarm !== null && !pausedAlarmChannels.has(`${sample.node_id}/${sample.channel_id}`)),
  );
  const temperatures = good.filter(isTemperatureProbeSample);
  const average = temperatures.length
    ? temperatures.reduce((sum, sample) => sum + sample.value, 0) / temperatures.length
    : null;
  const powers = currentMeterPower(fresh, commissionedMeters);
  const totalPower = powers.reduce((sum, value) => sum + value, 0);
  return [
    {
      label: "Вузлів онлайн",
      value: `${nodes} / 1`,
      detail: nodes ? "edge-01 передає дані" : "edge-01 недоступний",
      trend: "налаштовано вузлів: 1",
      tone: nodes ? "blue" : "red",
      icon: "network",
      ...mark,
    },
    {
      label: "Валідних вимірювань",
      value: String(good.length),
      detail: `з ${fresh.length} актуальних каналів`,
      trend:
        fresh.length > good.length
          ? `${fresh.length - good.length} з помилкою або невідомою якістю`
          : "усі актуальні канали валідні",
      tone: good.length ? "green" : "red",
      icon: "signal",
      ...mark,
    },
    {
      label: "Активних сесій",
      value: "—",
      detail: "Session API ще не підключено",
      trend: "дані не симулюються",
      tone: "cyan",
      icon: "session",
      ...mark,
    },
    {
      label: "Сигнали з відхиленнями",
      value: String(alarms.length),
      detail: alarms.length
        ? "Порогові спрацювання або помилки зв’язку у свіжих даних"
        : "У свіжих даних немає порогових або комунікаційних відхилень",
      trend: "Події журналу тривог — окремо",
      tone: alarms.length ? "red" : "green",
      icon: "alarm",
      ...mark,
    },
    {
      label: "Поточне споживання",
      value: powers.length ? `${number(totalPower, 2)} кВт` : "—",
      detail: powers.length ? "Актуальна активна потужність" : "Немає актуальних даних активної потужності",
      trend: "сума валідних лічильників",
      tone: powers.length ? "amber" : "red",
      icon: "energy",
      ...mark,
    },
    {
      label: "Середня температура",
      value: average === null ? "—" : `${number(average, 1)} °C`,
      detail: temperatures.length
        ? `${temperatures.length} валідних каналів XJP60D`
        : "Немає валідних каналів XJP60D",
      trend: "усі виявлені входи",
      tone: average === null ? "red" : "blue",
      icon: "temperature",
      ...mark,
    },
  ];
}

export function selectProductionTemperatures(view: DashboardTelemetryView): TelemetrySample[] {
  return view.samples.filter(isTemperatureProbeSample);
}
