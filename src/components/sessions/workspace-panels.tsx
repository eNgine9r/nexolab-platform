"use client";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleOff,
  Clock3,
  FileClock,
  Gauge,
  LoaderCircle,
  MessageSquarePlus,
  RadioTower,
  ShieldCheck,
} from "lucide-react";

import type {
  AttributedTelemetrySample,
  AuditLogEntry,
  LaboratorySession,
  SessionConfigSnapshot,
  SessionNote,
  SessionStage,
  SessionStageType,
} from "@/lib/sessions/types";
import {
  formatDuration,
  selectEnergyUnits,
  selectTemperatureSamples,
  sessionQualityLabel,
  sessionElapsedMs,
  SESSION_STATE_LABELS,
  type WorkspaceConnectionState,
} from "@/lib/sessions/view-model";

import {
  autoDeviceName,
  seriesOperatorName,
  uniqueSeriesNames,
  unitLabel,
  type OperatorNameSources,
} from "@/features/charts/operator-names";
import { TERMINAL_SESSION_STATES } from "@/components/sessions/session-history-window";
import { SessionTemperatureHistory } from "./session-temperature-history";
import type { TelemetrySample } from "@/lib/telemetry/types";
import type { SessionWorkspaceData } from "./use-session-workspace";
import {
  CALIBRATION_STATE_LABELS,
  readInstrumentEvidence,
  type InstrumentEvidence,
} from "./instrument-evidence";

const STAGE_TYPE_LABELS: Record<SessionStageType, string> = {
  preparation: "Підготовка",
  preconditioning: "Попередня витримка",
  stabilization: "Стабілізація",
  main_test: "Основне випробування",
  defrost: "Відтавання",
  recovery: "Відновлення",
  completion: "Завершення",
  report: "Звіт",
};

const CONNECTION_LABELS: Record<WorkspaceConnectionState, string> = {
  connecting: "Підключення",
  live: "Наживо",
  stale: "Застарілі дані",
  offline: "Офлайн · кешовані дані",
  error: "Помилка",
};

export function SessionHero({
  session,
  connectionState,
  clock,
  readOnly,
}: {
  session: LaboratorySession;
  connectionState: WorkspaceConnectionState;
  clock: number;
  readOnly: boolean;
}) {
  const connectionTone =
    connectionState === "live"
      ? "border-emerald-300/20 bg-emerald-400/[0.06] text-emerald-300"
      : connectionState === "stale" || connectionState === "offline"
        ? "border-amber-300/20 bg-amber-400/[0.06] text-amber-300"
        : "border-red-300/20 bg-red-400/[0.06] text-red-300";

  return (
    <section className="panel p-5 sm:p-6">
      <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] text-cyan-300">{session.session_number}</span>
            <span className="rounded-full border border-blue-300/15 bg-blue-400/[0.05] px-2.5 py-1 text-[8px] font-semibold text-cyan-200">
              {SESSION_STATE_LABELS[session.state]}
            </span>
            <span className={`rounded-full border px-2.5 py-1 text-[8px] font-semibold ${connectionTone}`}>
              ● {CONNECTION_LABELS[connectionState]}
            </span>
            {readOnly && (
              <span className="rounded-full border border-slate-300/15 bg-slate-400/[0.05] px-2.5 py-1 text-[8px] font-semibold text-slate-300">
                Лише перегляд
              </span>
            )}
          </div>
          <h1 className="mt-3 truncate text-2xl font-semibold text-white sm:text-3xl">{session.title}</h1>
          <p className="mt-2 text-[11px] leading-5 text-slate-400">
            {session.test_object} · {session.model ?? "модель не вказана"} · S/N{" "}
            {session.serial_number ?? "—"}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:min-w-[620px]">
          <HeroMetric
            label="Минуло часу"
            value={formatDuration(sessionElapsedMs(session, clock))}
            icon={Clock3}
          />
          <HeroMetric label="Вузол" value={session.node_id} icon={RadioTower} />
          <HeroMetric label="Обмеження" value={`v${session.active_limit_version ?? "—"}`} icon={Gauge} />
          <HeroMetric
            label="Знімок конфігурації"
            value={session.active_config_snapshot_id ? "Зафіксовано" : "Очікується"}
            icon={ShieldCheck}
          />
        </div>
      </div>
    </section>
  );
}

function chartQuality(quality: AttributedTelemetrySample["quality"]): TelemetrySample["quality"] {
  if (quality === "valid" || quality === "communication_error") return quality;
  if (quality === "sensor_fault" || quality === "sensor_missing" || quality === "invalid_range")
    return "sensor_error";
  return "unknown"; // estimated, unmapped, stale, unknown: never drawn as a measured value
}

export function toChartSample(sample: AttributedTelemetrySample): TelemetrySample {
  return {
    event_id: sample.event_id,
    node_id: sample.node_id,
    captured_at: sample.captured_at,
    metric: sample.metric,
    value: sample.value,
    unit: sample.unit,
    quality: chartQuality(sample.quality),
    source: sample.source,
    equipment_id: sample.equipment_id,
    channel_id: sample.channel_id,
    alarm: sample.alarm === "low" || sample.alarm === "high" ? sample.alarm : null,
    raw_value: sample.raw_value,
    raw_status: sample.raw_status,
  };
}

export function TemperatureAndChart({
  data,
  nameSources,
}: {
  data: SessionWorkspaceData;
  nameSources?: OperatorNameSources;
}) {
  const displayTimeZone = useDisplayTimeZone();
  // #1939: the session's own temperature channels and their history, never a fixed pair
  const temperatures = selectTemperatureSamples(data.latest, data.configuration.bindings, {
    includeReleased: TERMINAL_SESSION_STATES.has(data.session.state),
  });
  // #1852: one name per card — user, commissioned or automatic — with the device only when names collide
  const names = uniqueSeriesNames(
    temperatures.map(({ binding, channelId }) => ({
      key: `${binding.node_id}/${channelId}/${binding.metric}`,
      identity: {
        nodeId: binding.node_id,
        equipmentId: binding.equipment_id,
        channelId,
        metric: binding.metric,
      },
    })),
    nameSources,
  );
  const history = data.history.filter((sample) => sample.metric.startsWith("temperature"));
  // Session attribution uses a richer quality taxonomy; only "valid" is a plottable measurement.
  const chartHistory = history.map(toChartSample);

  return (
    <section className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
        {temperatures.length === 0 ? (
          <div className="panel p-5 text-sm text-slate-400">До сесії не прив’язано датчиків температури.</div>
        ) : null}
        {temperatures.map(({ binding, channelId, sample }) => {
          const key = `${binding.node_id}/${channelId}/${binding.metric}`;
          const own = seriesOperatorName(
            { nodeId: binding.node_id, equipmentId: binding.equipment_id, channelId, metric: binding.metric },
            nameSources,
          );
          const name = names.get(key) ?? { ...own, label: own.name };
          return (
            <div key={key} className="panel p-5">
              <div className="flex items-center justify-between">
                <div title={name.technical}>
                  <p className="text-xs font-semibold text-cyan-200">{name.label}</p>
                  <p className="mt-1 text-[10px] text-slate-500">{name.device}</p>
                </div>
                <QualityIcon sample={sample} />
              </div>
              <p className="mt-5 text-4xl font-semibold tracking-tight text-white">
                {sample?.value?.toFixed(1) ?? "—"}
                <span className="ml-2 text-base font-medium text-slate-500">°C</span>
              </p>
              <p className="mt-3 text-[9px] text-slate-500">
                {sample
                  ? `${sessionQualityLabel(sample.quality)} · ${formatTime(sample.captured_at, displayTimeZone)}`
                  : "Немає даних, прив’язаних до сесії"}
              </p>
            </div>
          );
        })}
      </div>
      <div className="panel p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[9px] font-semibold tracking-[0.16em] text-cyan-300 uppercase">
              Історія вимірювань
            </p>
            <h2 className="mt-2 text-sm font-semibold text-white">Температура за період сесії</h2>
          </div>
          <span className="rounded-full border border-white/[0.06] px-2.5 py-1 text-[8px] text-slate-500">
            Позначок тривог: {history.filter((item) => item.alarm).length}
          </span>
        </div>
        {data.historyTruncated ? (
          <p
            className="mt-3 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] px-3 py-2 text-xs text-amber-100"
            role="status"
            data-testid="session-history-truncated"
          >
            Історія сесії перевищує безпечний ліміт сторінок: на графіку показано неповний набір вимірювань.
          </p>
        ) : null}
        <SessionTemperatureHistory
          session={data.session}
          samples={chartHistory}
          historyWindow={data.historyWindow}
        />
      </div>
    </section>
  );
}

export function EnergyGrid({
  samples,
  bindings,
  finished = false,
}: {
  samples: AttributedTelemetrySample[];
  bindings: SessionWorkspaceData["configuration"]["bindings"];
  /** #2109 review: a finished session keeps showing the meters it measured (its bindings are released). */
  finished?: boolean;
}) {
  // #1939: the session's own meters (its electrical bindings)
  const units = selectEnergyUnits(samples, bindings, { includeReleased: finished });
  if (units.length === 0) return null;
  return (
    <section className="panel">
      <div className="border-b border-white/[0.055] p-5">
        <p className="text-[9px] font-semibold tracking-[0.16em] text-cyan-300 uppercase">Енергомоніторинг</p>
        <h2 className="mt-2 text-sm font-semibold text-white">Електролічильники сесії</h2>
      </div>
      <div className="grid gap-px bg-white/[0.045] md:grid-cols-2 xl:grid-cols-4">
        {units.map((unit) => (
          <article key={unit.equipmentId} className="bg-[#0a1f3d] p-5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-cyan-200" title={unit.equipmentId}>
                {autoDeviceName(unit.equipmentId)}
              </p>
              <span className="text-[8px] text-slate-500">{sessionQualityLabel(unit.quality)}</span>
            </div>
            <p className="mt-4 text-2xl font-semibold text-white">
              {number(unit.activePower)} <span className="text-[10px] text-slate-500">{unitLabel("W")}</span>
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-[9px]">
              <MetricTerm label="Напруга" value={`${number(unit.voltage)} ${unitLabel("V")}`} />
              <MetricTerm label="Струм" value={`${number(unit.current)} ${unitLabel("A")}`} />
              <MetricTerm label="Частота" value={`${number(unit.frequency)} ${unitLabel("Hz")}`} />
              <MetricTerm label="Коефіцієнт потужності" value={number(unit.powerFactor)} />
            </dl>
          </article>
        ))}
      </div>
    </section>
  );
}

export function StageTimeline({
  stages,
  currentStageId,
  readOnly,
  mutating,
  onAdvance,
}: {
  stages: SessionStage[];
  currentStageId: string | null;
  readOnly: boolean;
  mutating: boolean;
  onAdvance: (input: {
    stageType: SessionStageType;
    name: string;
    plannedDurationMinutes: number;
  }) => Promise<void>;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [stageType, setStageType] = useState<SessionStageType>("main_test");
  const [name, setName] = useState("Основне випробування");
  const [minutes, setMinutes] = useState(60);

  return (
    <section className="panel p-5 sm:p-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <p className="text-[9px] font-semibold tracking-[0.16em] text-cyan-300 uppercase">
            Хронологія етапів
          </p>
          <h2 className="mt-2 text-sm font-semibold text-white">Зафіксовані межі етапів</h2>
        </div>
        {!readOnly && (
          <div className="grid gap-2 sm:grid-cols-[170px_220px_110px_auto]">
            <select
              className="form-input"
              value={stageType}
              onChange={(event) => setStageType(event.target.value as SessionStageType)}
            >
              {[
                "preparation",
                "preconditioning",
                "stabilization",
                "main_test",
                "defrost",
                "recovery",
                "completion",
                "report",
              ].map((value) => (
                <option key={value} value={value}>
                  {STAGE_TYPE_LABELS[value as SessionStageType]}
                </option>
              ))}
            </select>
            <input className="form-input" value={name} onChange={(event) => setName(event.target.value)} />
            <input
              type="number"
              min={0}
              className="form-input"
              value={minutes}
              onChange={(event) => setMinutes(Number(event.target.value))}
            />
            <button
              className="primary-button"
              disabled={mutating || !name.trim()}
              onClick={() =>
                void onAdvance({ stageType, name: name.trim(), plannedDurationMinutes: minutes })
              }
            >
              Додати етап
            </button>
          </div>
        )}
      </div>
      <div className="mt-5 grid gap-3 lg:grid-cols-4">
        {stages.length === 0 ? (
          <Empty label="Етапи ще не зафіксовані" />
        ) : (
          stages.map((stage) => (
            <article
              key={stage.id}
              className={`rounded-2xl border p-4 ${
                stage.id === currentStageId
                  ? "border-blue-400/35 bg-blue-500/[0.08]"
                  : "border-white/[0.06] bg-white/[0.02]"
              }`}
            >
              <p className="font-mono text-[9px] text-cyan-300">#{stage.sequence_index + 1}</p>
              <h3 className="mt-2 text-[11px] font-semibold text-white">{stage.name}</h3>
              <p className="mt-1 text-[9px] text-slate-500">{STAGE_TYPE_LABELS[stage.stage_type]}</p>
              <p className="mt-3 text-[8px] text-slate-600">
                {stage.entered_at ? formatTime(stage.entered_at, displayTimeZone) : "ще не розпочато"}
                {stage.exited_at ? ` → ${formatTime(stage.exited_at, displayTimeZone)}` : ""}
              </p>
            </article>
          ))
        )}
      </div>
    </section>
  );
}

export function NotesAndAudit({
  notes,
  audit,
  auditReadable = true,
  readOnly,
  mutating,
  onAddNote,
}: {
  notes: SessionNote[];
  audit: AuditLogEntry[];
  auditReadable?: boolean;
  readOnly: boolean;
  mutating: boolean;
  onAddNote: (body: string) => Promise<void>;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [body, setBody] = useState("");
  return (
    <section className="grid gap-4 xl:grid-cols-2">
      <div className="panel p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-4 w-4 text-cyan-300" />
          <h2 className="text-sm font-semibold text-white">Примітки оператора</h2>
        </div>
        {!readOnly && (
          <div className="mt-4 flex gap-2">
            <textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              className="min-h-20 flex-1 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-[11px] text-slate-100 outline-none focus:border-blue-400/40"
              placeholder="Що відбулося на поточному етапі?"
            />
            <button
              className="primary-button self-end"
              disabled={mutating || !body.trim()}
              onClick={() => {
                const value = body;
                // #2094: the text stays until the note is saved; a failed save keeps it for a retry
                void onAddNote(value).then(
                  () => setBody((current) => (current === value ? "" : current)),
                  () => undefined,
                );
              }}
            >
              Додати
            </button>
          </div>
        )}
        <div className="mt-4 max-h-80 scrollbar-thin space-y-2 overflow-y-auto">
          {notes.length === 0 ? (
            <Empty label="Приміток немає" />
          ) : (
            notes.map((note) => (
              <article key={note.id} className="rounded-xl border border-white/[0.055] bg-white/[0.02] p-3">
                <p className="text-[10px] leading-5 text-slate-300">{note.body}</p>
                <p className="mt-2 text-[8px] text-slate-600">
                  {note.author_id} · {formatDateTime(note.created_at, displayTimeZone)}
                </p>
              </article>
            ))
          )}
        </div>
      </div>
      <div className="panel p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <FileClock className="h-4 w-4 text-cyan-300" />
          <h2 className="text-sm font-semibold text-white">Незмінний журнал аудиту</h2>
        </div>
        <div className="mt-4 max-h-[390px] scrollbar-thin space-y-2 overflow-y-auto">
          {!auditReadable ? (
            <Empty label="Журнал аудиту доступний користувачам із відповідним правом." />
          ) : audit.length === 0 ? (
            <Empty label="Подій аудиту не знайдено" />
          ) : (
            audit.map((entry) => (
              <article key={entry.id} className="rounded-xl border border-white/[0.055] bg-white/[0.02] p-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-[10px] font-semibold text-slate-200">{entry.action}</p>
                  <span className="text-[8px] text-slate-600">
                    {formatDateTime(entry.occurred_at, displayTimeZone)}
                  </span>
                </div>
                <p className="mt-1 text-[9px] text-slate-500">
                  {entry.actor_id} · {entry.actor_source} · {entry.entity_type}
                </p>
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}

export function ConfigurationEvidence({ data }: { data: SessionWorkspaceData }) {
  return (
    <section className="panel p-5 sm:p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-4 w-4 text-cyan-300" />
        <h2 className="text-sm font-semibold text-white">Докази конфігурації</h2>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-4">
        <Info
          label="Прив’язки"
          // #1937: a re-added channel keeps its earlier interval as a separate released row; count open ones
          value={String(data.configuration.bindings.filter((binding) => binding.released_at === null).length)}
        />
        <Info
          label="Обмеження"
          value={`v${data.session.active_limit_version ?? "—"} · ${data.configuration.active_limits.length} правил`}
        />
        <Info label="Знімки конфігурації" value={String(data.configuration.snapshots.length)} />
        <Info
          label="SHA-256 вмісту"
          value={data.configuration.active_snapshot?.content_sha256.slice(0, 16) ?? "очікується"}
          mono
        />
      </div>
      <InstrumentEvidenceList
        evidence={readInstrumentEvidence(startSnapshot(data.configuration.snapshots)?.payload)}
      />
    </section>
  );
}

/** The snapshot frozen when the session started (later snapshots are taken at configuration changes). */
function startSnapshot(snapshots: readonly SessionConfigSnapshot[]): SessionConfigSnapshot | undefined {
  return snapshots
    .filter((snapshot) => snapshot.source === "session_start")
    .sort((left, right) => right.version - left.version)[0];
}

/** #1936: which instrument measured each channel and its calibration at the start of the session. */
function InstrumentEvidenceList({ evidence }: { evidence: InstrumentEvidence | null }) {
  const displayTimeZone = useDisplayTimeZone();
  if (!evidence || evidence.items.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-[10px] font-semibold text-white">
        Прилади та калібрування на початок випробування
        {evidence.warningCount > 0 && (
          <span className="ml-2 font-normal text-amber-200">· потребують уваги: {evidence.warningCount}</span>
        )}
      </p>
      <ul className="mt-2 grid gap-1.5">
        {evidence.items.map((item) => (
          <li
            key={item.bindingId || `${item.equipmentId}:${item.channelId}`}
            className="flex items-start gap-2 text-[10px]"
          >
            {item.verdict === "ok" ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" aria-label="Чинне" />
            ) : (
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"
                aria-label="Потребує уваги"
              />
            )}
            <span className="text-slate-300">
              <span className="font-mono text-cyan-200">
                {item.equipmentId}/{item.channelId}
              </span>
              {item.instrumentName && (
                <>
                  {" "}
                  — {item.instrumentName}
                  {item.serialNumber ? ` (с/н ${item.serialNumber})` : ""}
                </>
              )}
              {item.calibrationState && (
                <>
                  {" "}
                  · калібрування: {CALIBRATION_STATE_LABELS[item.calibrationState] ?? item.calibrationState}
                  {item.certificateReference ? `, сертифікат ${item.certificateReference}` : ""}
                  {item.calibrationValidTo
                    ? `, до ${formatDateTime(item.calibrationValidTo, displayTimeZone)}`
                    : ""}
                </>
              )}
              {item.verdict !== "ok" && <span className="block text-amber-200">{item.message}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function WorkspaceLoading() {
  return (
    <div className="panel grid min-h-[580px] place-items-center">
      <div className="text-center">
        <LoaderCircle className="mx-auto h-7 w-7 animate-spin text-cyan-300" />
        <p className="mt-3 text-[11px] text-slate-500">Завантаження фактичних даних випробування…</p>
      </div>
    </div>
  );
}

export function WorkspaceError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="panel grid min-h-[500px] place-items-center p-6 text-center">
      <div>
        <CircleOff className="mx-auto h-8 w-8 text-amber-300" />
        <h2 className="mt-3 text-lg font-semibold text-white">Сторінка випробування недоступна</h2>
        <p className="mt-2 max-w-xl text-[11px] leading-5 text-slate-400">{message}</p>
        <button className="primary-button mt-4" onClick={onRetry}>
          Повторити
        </button>
      </div>
    </div>
  );
}

function QualityIcon({ sample }: { sample: AttributedTelemetrySample | null }) {
  if (!sample) return <CircleOff className="h-5 w-5 text-slate-600" aria-label="Немає даних" />;
  if (sample.alarm) return <AlertTriangle className="h-5 w-5 text-red-400" aria-label="Тривога" />;
  if (sample.quality !== "valid")
    return (
      <Activity
        className="h-5 w-5 text-amber-300"
        aria-label={`Якість: ${sessionQualityLabel(sample.quality)}`}
      />
    );
  return <CheckCircle2 className="h-5 w-5 text-emerald-300" aria-label="Валідні дані" />;
}

function HeroMetric({ label, value, icon: Icon }: { label: string; value: string; icon: typeof Clock3 }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.025] p-3">
      <Icon className="h-4 w-4 text-cyan-300" />
      <p className="mt-3 truncate text-[12px] font-semibold text-white">{value}</p>
      <p className="mt-1 text-[8px] tracking-[0.12em] text-slate-600 uppercase">{label}</p>
    </div>
  );
}

function MetricTerm({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-slate-600">{label}</dt>
      <dd className="mt-1 font-medium text-slate-300">{value}</dd>
    </div>
  );
}

function Info({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-2xl border border-white/[0.06] bg-white/[0.025] p-4">
      <p className="text-[8px] tracking-[0.12em] text-slate-600 uppercase">{label}</p>
      <p className={`mt-2 truncate text-[11px] font-semibold text-white ${mono ? "font-mono" : ""}`}>
        {value}
      </p>
    </div>
  );
}

function Empty({ label }: { label: string }) {
  return (
    <div className="rounded-xl border border-dashed border-white/[0.08] p-4 text-[10px] text-slate-600">
      {label}
    </div>
  );
}

function number(value: number | null): string {
  return value === null ? "—" : new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 2 }).format(value);
}

function formatTime(value: string, displayTimeZone: string): string {
  return formatOperationalTimestamp(new Date(value), displayTimeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatDateTime(value: string, displayTimeZone: string): string {
  return formatOperationalTimestamp(new Date(value), displayTimeZone, {
    dateStyle: "short",
    timeStyle: "medium",
  });
}
