import type {
  AttributedTelemetrySample,
  LaboratorySession,
  SessionAction,
  SessionState,
  SessionBinding,
} from "./types";

export const SESSION_STATE_LABELS: Record<SessionState, string> = {
  draft: "Чернетка",
  ready: "Готова",
  running: "Виконується",
  paused: "Призупинена",
  completed: "Завершена",
  cancelled: "Скасована",
  archived: "Архів",
};

export const SESSION_ACTION_LABELS: Record<SessionAction, string> = {
  prepare: "Підготувати",
  start: "Запустити",
  pause: "Призупинити",
  resume: "Відновити",
  complete: "Завершити",
  cancel: "Скасувати",
  archive: "Архівувати",
};

export const ACTIONS_BY_STATE: Record<SessionState, SessionAction[]> = {
  draft: ["prepare", "cancel"],
  ready: ["start", "cancel"],
  running: ["pause", "complete", "cancel"],
  paused: ["resume", "complete", "cancel"],
  completed: ["archive"],
  cancelled: ["archive"],
  archived: [],
};

export function isReadOnlySession(session: LaboratorySession): boolean {
  return session.state === "completed" || session.state === "cancelled" || session.state === "archived";
}

export function sessionElapsedMs(session: LaboratorySession, now = Date.now()): number | null {
  if (!session.started_at) return null;
  const end =
    session.completed_at ?? session.cancelled_at ?? (session.state === "paused" ? session.paused_at : null);
  return Math.max(0, new Date(end ?? now).getTime() - new Date(session.started_at).getTime());
}

export function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null || !Number.isFinite(milliseconds)) return "—";
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function latestCapturedAt(samples: readonly AttributedTelemetrySample[]): string | null {
  let latest: string | null = null;
  for (const sample of samples) {
    if (!latest || sample.captured_at > latest) latest = sample.captured_at;
  }
  return latest;
}

export type WorkspaceConnectionState = "connecting" | "live" | "stale" | "offline" | "error";

export function deriveWorkspaceConnectionState(options: {
  loading: boolean;
  error: Error | null;
  hasSnapshot: boolean;
  samples: readonly AttributedTelemetrySample[];
  now?: number;
  staleAfterMs?: number;
}): WorkspaceConnectionState {
  const { loading, error, hasSnapshot, samples } = options;
  if (loading && !hasSnapshot) return "connecting";
  if (error && hasSnapshot) return "offline";
  if (error) return "error";
  const capturedAt = latestCapturedAt(samples);
  if (!capturedAt) return hasSnapshot ? "stale" : "connecting";
  const age = (options.now ?? Date.now()) - new Date(capturedAt).getTime();
  return age > (options.staleAfterMs ?? 30_000) ? "stale" : "live";
}

export interface EnergyUnitView {
  equipmentId: string;
  voltage: number | null;
  current: number | null;
  activePower: number | null;
  frequency: number | null;
  powerFactor: number | null;
  quality: string;
}

type BindingIdentity = Pick<
  SessionBinding,
  "node_id" | "equipment_id" | "channel_id" | "metric" | "released_at"
>;

const isTemperature = (metric: string) => metric.startsWith("temperature");
const isElectrical = (metric: string) => metric.startsWith("electrical.");

/**
 * #2109 review: a finished session releases its bindings, yet its attributed measurements stay — so a completed,
 * cancelled or archived session keeps showing the channels it measured. A running session shows only the bindings
 * it still holds. A channel bound twice is listed once.
 */
function sessionBindings<T extends BindingIdentity>(
  bindings: readonly T[],
  options: { includeReleased?: boolean },
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const binding of bindings) {
    if (!options.includeReleased && binding.released_at !== null) continue;
    const key = [binding.node_id, binding.equipment_id, binding.channel_id, binding.metric].join("\u0000");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(binding);
  }
  return result;
}

/** #2109 review: the session's attribution quality in operator words (it has more states than live telemetry). */
export function sessionQualityLabel(quality: string): string {
  switch (quality) {
    case "valid":
      return "Норма";
    case "stale":
      return "Застаріло";
    case "sensor_missing":
      return "Датчик відсутній";
    case "sensor_fault":
    case "sensor_error":
      return "Несправність датчика";
    case "communication_error":
      return "Немає зв’язку";
    case "invalid_range":
      return "Поза діапазоном";
    case "unmapped":
      return "Канал не прив’язано";
    case "estimated":
      return "Оцінене значення";
    default:
      return "Якість невідома";
  }
}

/**
 * #1939 (audit 2026-12-04): the session's own temperature channels (its active bindings), not a fixed pair. Each card
 * carries the binding identity and its newest attributed sample, or null when the channel has not reported yet.
 */
export function selectTemperatureSamples(
  samples: readonly AttributedTelemetrySample[],
  bindings: readonly BindingIdentity[],
  options: { includeReleased?: boolean } = {},
) {
  return sessionBindings(bindings, options)
    .filter((binding) => isTemperature(binding.metric))
    .map((binding) => {
      const sample = samples.find(
        (item) =>
          item.node_id === binding.node_id &&
          item.equipment_id === binding.equipment_id &&
          item.channel_id === binding.channel_id &&
          item.metric === binding.metric,
      );
      return { binding, channelId: binding.channel_id, sample: sample ?? null };
    });
}

/** #1939: the session's own energy meters — every device with an active electrical binding. */
export function selectEnergyUnits(
  samples: readonly AttributedTelemetrySample[],
  bindings: readonly BindingIdentity[],
  options: { includeReleased?: boolean } = {},
): EnergyUnitView[] {
  const devices = [
    ...new Set(
      sessionBindings(bindings, options)
        .filter((binding) => isElectrical(binding.metric))
        .map((binding) => binding.equipment_id),
    ),
  ];
  return devices.map((equipmentId) => {
    const unitSamples = samples.filter((sample) => sample.equipment_id === equipmentId);
    const value = (metric: string) => unitSamples.find((sample) => sample.metric === metric)?.value ?? null;
    const quality = unitSamples.find((sample) => sample.quality !== "valid")?.quality ?? "valid";
    return {
      equipmentId,
      voltage: value("electrical.voltage"),
      current: value("electrical.current"),
      activePower: value("electrical.power.active"),
      frequency: value("electrical.frequency"),
      powerFactor: value("electrical.power_factor"),
      quality,
    };
  });
}
