"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import {
  AlertTriangle,
  CheckCircle2,
  CircleOff,
  Clock3,
  Pencil,
  Plus,
  Thermometer,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import type { RefrigerationEquipment } from "@/data/refrigeration";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import {
  CABINET_SENSOR_STATE_LABELS,
  addableChannelGroups,
  addableChannels,
  applyCabinetSensorChange,
  cabinetSensorRows,
  silentCabinetSensors,
  type CabinetSensorChange,
  type CabinetSensorState,
} from "@/features/refrigeration/cabinet-sensors";
import type {
  AvailableSensor,
  EquipmentLifecycleRepository,
  SensorBinding,
} from "@/features/refrigeration/equipment-lifecycle-repository";
import { createRefrigerationLayoutRuntime } from "@/features/refrigeration/layout-repository-runtime";
import {
  MAX_SENSOR_SLOT_CAPACITY,
  buildStagedSensorConfiguration,
  configurationPayload,
} from "@/features/refrigeration/sensor-configuration";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

const CLOCK_TICK_MS = 10_000;
const NO_RELEASED: ReadonlySet<string> = new Set();
const PICKER_REFRESH_MS = 10_000;

/**
 * #1954 (pilot monitoring): the cabinet's sensors first on its page — current readings with an honest state — and
 * adding, renaming and removing sensors without the layout editor. Saves through the same sensor configuration as
 * the Схема editor; renaming never changes a sensor's channel or its measurement history.
 */
export function CabinetSensorsPanel({
  equipment,
  organizationId,
  bindings,
  channels,
  bindingsReady,
  canManage,
  repository,
  onEquipmentChange,
  onBindingsChange,
  onSaved,
  equipmentNames,
  onMoveSensor,
  onRefreshChannels,
  openPickerOnStart = false,
  onOpenPassport,
}: {
  equipment: RefrigerationEquipment;
  organizationId?: string;
  bindings: readonly SensorBinding[];
  channels: readonly AvailableSensor[];
  bindingsReady: boolean;
  canManage: boolean;
  repository: EquipmentLifecycleRepository | null;
  onEquipmentChange: (equipment: RefrigerationEquipment) => void;
  /** The bindings the server returned for the saved configuration (applied before the next edit). */
  onBindingsChange: (bindings: SensorBinding[]) => void;
  onSaved: () => void;
  /** Cabinet names by id, to explain a sensor that is used on another cabinet (#1962). */
  equipmentNames?: ReadonlyMap<string, string>;
  /** #2021: removes the sensor from the cabinet that uses it, so it can be added here (its history stays there). */
  onMoveSensor?: (channel: AvailableSensor) => Promise<void>;
  /**
   * #2031: re-reads the connected channels. Called when «Додати датчики» opens and every 10 s while it is open,
   * so a device connected a moment ago is offered without reloading the page.
   */
  onRefreshChannels?: () => Promise<void>;
  /** #2036: a cabinet created a moment ago opens with the sensor picker (one step from creation to sensors). */
  openPickerOnStart?: boolean;
  /** #2043: opens the cabinet passport, where the location that makes sensors available is chosen. */
  onOpenPassport?: () => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const [now, setNow] = useState(() => Date.now());
  const [picking, setPicking] = useState(openPickerOnStart);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<{ channelId: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);
  // #2022 review: channels already released from another cabinet by a move whose second step failed; they stay
  // addable here until the parent reloads the channel list (a new list replaces them)
  const [releasedState, setReleasedState] = useState<{
    source: readonly AvailableSensor[];
    ids: ReadonlySet<string>;
  }>(() => ({ source: channels, ids: new Set() }));
  const released = releasedState.source === channels ? releasedState.ids : NO_RELEASED;
  const [showInactive, setShowInactive] = useState(false);
  const [confirmSilent, setConfirmSilent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const layoutRuntime = useMemo(
    () => createRefrigerationLayoutRuntime({ equipment, organizationId }),
    [equipment, organizationId],
  );

  useEffect(() => {
    const ticker = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!picking || !onRefreshChannels) return;
    // #1804: never overlapping and paused in a hidden tab
    return startVisiblePolling(onRefreshChannels, PICKER_REFRESH_MS);
  }, [onRefreshChannels, picking]);

  const rows = cabinetSensorRows(bindings, channels, now);
  const silent = silentCabinetSensors(rows, now);
  const pickable = released.size
    ? channels.map((channel) =>
        released.has(channel.channelId)
          ? { ...channel, isBound: false, boundEquipmentId: null, boundSlotKey: null }
          : channel,
      )
    : channels;
  const options = addableChannels(pickable, bindings, equipment.id, equipmentNames);
  const groups = addableChannelGroups(options, now);
  const visibleOptions = showInactive ? [...groups.current, ...groups.inactive] : groups.current;
  // commissioned section channels can be placed without a chamber; any listed channel is a usable source
  const hasSource = Boolean(equipment.climateChamberId) || channels.length > 0;
  const editable = canManage && Boolean(repository) && Boolean(layoutRuntime.repository);

  const save = async (change: CabinetSensorChange, success: string): Promise<boolean> => {
    if (!repository || !layoutRuntime.repository) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const draft = await layoutRuntime.repository.getDraft(equipment.id);
      if (!draft.ok) throw new Error("Не вдалося завантажити розміщення датчиків. Оновіть сторінку.");
      const current = buildStagedSensorConfiguration(bindings, channels, draft.value.placements);
      const next = applyCabinetSensorChange(current, change, {
        // same capacity as the Схема editor; the server expands an older, smaller passport when needed
        totalSlots: MAX_SENSOR_SLOT_CAPACITY,
        equipmentId: equipment.id,
      });
      const result = await repository.replaceSensorConfiguration(
        equipment.id,
        equipment.version,
        draft.value.version,
        configurationPayload(next),
      );
      // apply the saved bindings together with the new equipment version, so a following edit starts from them
      onBindingsChange(result.bindings);
      onEquipmentChange(result.equipment);
      onSaved();
      setNotice(success);
      setPicking(false);
      setSelected(new Set());
      setRenaming(null);
      return true;
    } catch (cause) {
      const typed = cause as Error & { code?: string };
      setError(
        typed.code === "equipment_version_conflict" || typed.code === "layout_version_conflict"
          ? "Датчики цієї вітрини щойно змінив інший користувач. Оновіть сторінку й повторіть дію."
          : typed.message || "Не вдалося зберегти зміни датчиків.",
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const movingFrom = (channel: AvailableSensor) =>
    channel.boundEquipmentId ? (equipmentNames?.get(channel.boundEquipmentId) ?? null) : null;

  // #2021: two steps on the server — remove from the other cabinet, then add here; a failure is reported per step
  const move = async (channel: AvailableSensor) => {
    if (!onMoveSensor) return;
    const from = movingFrom(channel) ?? "іншої вітрини";
    setMoving(null);
    // #2021 review: never detach the sensor there if it cannot be placed here
    if (rows.length >= MAX_SENSOR_SLOT_CAPACITY) {
      setError(`На цій вітрині немає вільних позицій для датчика. Вітрину «${from}» не змінено.`);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await onMoveSensor(channel);
    } catch (cause) {
      setBusy(false);
      setError(
        `Не вдалося прибрати датчик з вітрини «${from}»: ${
          cause instanceof Error && cause.message ? cause.message : "спробуйте ще раз"
        }. На цій вітрині нічого не змінено.`,
      );
      return;
    }
    setBusy(false);
    const added = await save(
      { kind: "add", channels: [{ ...channel, isBound: false, boundEquipmentId: null, boundSlotKey: null }] },
      `Датчик перенесено з вітрини «${from}». Його попередні дані залишаються в історії тієї вітрини.`,
    );
    if (!added) {
      setReleasedState((current) => ({
        source: channels,
        ids: new Set(current.source === channels ? current.ids : []).add(channel.channelId),
      }));
      onSaved();
      setError(
        (current) =>
          `Датчик прибрано з вітрини «${from}», але не додано сюди${current ? `: ${current}` : ""}. Додайте його ще раз зі списку.`,
      );
    }
  };

  return (
    <section className="panel p-4 sm:p-5" aria-label="Датчики вітрини">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Thermometer className="h-4 w-4 text-cyan-300" />
            Датчики
          </h2>
          <p className="mt-1 text-[11px] text-slate-500">
            Поточні показники датчиків цієї вітрини. Збір даних не залежить від того, чи додано датчик до
            вітрини.
          </p>
        </div>
        {editable && hasSource ? (
          <button
            type="button"
            className="primary-button gap-2"
            onClick={() => {
              if (!picking) void onRefreshChannels?.();
              setPicking((value) => !value);
              setError(null);
              setNotice(null);
            }}
            disabled={busy}
          >
            <Plus className="h-4 w-4" />
            Додати датчики
          </button>
        ) : null}
      </div>

      {notice ? (
        <p role="status" className="mt-3 text-[11px] text-emerald-200">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-xl border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      ) : null}

      {silent.length > 0 ? (
        <div
          className="mt-3 rounded-xl border border-amber-300/15 bg-amber-400/[0.06] p-3 text-xs text-amber-100"
          data-testid="cabinet-silent-sensors"
        >
          <p>
            ⚠ Без даних понад добу: {silent.map((row) => row.label).join(", ")}. Ймовірно, ці датчики замінено
            або відключено.
          </p>
          {editable && !confirmSilent ? (
            <button
              type="button"
              className="secondary-button mt-2"
              disabled={busy}
              onClick={() => setConfirmSilent(true)}
            >
              Прибрати з вітрини ({silent.length})
            </button>
          ) : null}
          {editable && confirmSilent ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span>Прибрати {silent.length} датч. з вітрини? Історія вимірювань зберігається.</span>
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => {
                  setConfirmSilent(false);
                  void save(
                    { kind: "remove-many", channelIds: silent.map((row) => row.channelId) },
                    `Прибрано датчиків без даних: ${silent.length}. Історію збережено.`,
                  );
                }}
              >
                Прибрати
              </button>
              <button type="button" className="secondary-button" onClick={() => setConfirmSilent(false)}>
                Скасувати
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!hasSource ? (
        <p className="mt-4 rounded-xl border border-amber-300/15 bg-amber-400/[0.06] p-3 text-xs text-amber-100">
          Датчики для цієї вітрини ще недоступні. Виберіть місце розташування вітрини в паспорті — після цього
          тут з’являться підключені датчики.
          {canManage && onOpenPassport ? (
            <button
              type="button"
              className="ml-2 font-semibold text-cyan-200 underline-offset-2 hover:underline"
              onClick={onOpenPassport}
            >
              Відкрити паспорт
            </button>
          ) : null}
        </p>
      ) : null}

      {picking && editable && hasSource ? (
        <div className="mt-4 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.04] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-slate-100">Підключені датчики, які можна додати</p>
            <button
              type="button"
              aria-label="Закрити вибір датчиків"
              className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:text-slate-100"
              onClick={() => setPicking(false)}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {visibleOptions.length === 0 ? (
            <p className="mt-2 text-[11px] text-slate-500">
              Нових підключених датчиків немає: усі вже додано до вітрин.
            </p>
          ) : (
            <ul className="mt-2 grid max-h-72 gap-1 overflow-y-auto">
              {visibleOptions.map(({ channel, conflict, title }) => (
                <li key={channel.channelId}>
                  <label
                    className={`flex items-start gap-3 rounded-lg px-2 py-1.5 text-xs ${conflict ? "text-slate-600" : "cursor-pointer text-slate-200 hover:bg-white/[0.04]"}`}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-cyan-400"
                      disabled={Boolean(conflict) || busy}
                      checked={selected.has(channel.channelId)}
                      onChange={(event) =>
                        setSelected((current) => {
                          const next = new Set(current);
                          if (event.target.checked) next.add(channel.channelId);
                          else next.delete(channel.channelId);
                          return next;
                        })
                      }
                    />
                    <span>
                      {title}
                      {" · "}
                      <span className="font-mono text-[10px] text-slate-500">{channel.channelId}</span>
                      {conflict ? <span className="block text-[10px]">{conflict}</span> : null}
                    </span>
                  </label>
                  {conflict && onMoveSensor && moving !== channel.channelId ? (
                    <button
                      type="button"
                      className="ml-9 text-[11px] text-cyan-300 underline-offset-2 hover:underline disabled:opacity-50"
                      disabled={busy}
                      onClick={() => setMoving(channel.channelId)}
                    >
                      Перенести на цю вітрину
                    </button>
                  ) : null}
                  {conflict && onMoveSensor && moving === channel.channelId ? (
                    <div className="ml-9 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
                      <span>
                        {movingFrom(channel)
                          ? `Прибрати з вітрини «${movingFrom(channel)}» і додати сюди?`
                          : "Прибрати з іншої вітрини і додати сюди?"}{" "}
                        Виміряні раніше дані залишаться в історії тієї вітрини.
                      </span>
                      <button
                        type="button"
                        className="primary-button"
                        disabled={busy}
                        onClick={() => void move(channel)}
                      >
                        Перенести
                      </button>
                      <button type="button" className="secondary-button" onClick={() => setMoving(null)}>
                        Скасувати
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {groups.inactive.length > 0 ? (
            <button
              type="button"
              className="mt-2 text-[11px] text-slate-400 underline-offset-2 hover:text-slate-200 hover:underline"
              onClick={() => setShowInactive((value) => !value)}
            >
              {showInactive
                ? "Сховати неактивні канали"
                : `Показати неактивні канали без свіжих даних (${groups.inactive.length})`}
            </button>
          ) : null}
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              className="primary-button"
              disabled={busy || selected.size === 0}
              onClick={() =>
                void save(
                  {
                    kind: "add",
                    channels: options
                      .filter((option) => selected.has(option.channel.channelId))
                      .map((o) => o.channel),
                  },
                  `Додано датчиків: ${selected.size}.`,
                )
              }
            >
              {busy ? "Збереження…" : `Додати вибрані (${selected.size})`}
            </button>
          </div>
        </div>
      ) : null}

      {!bindingsReady ? (
        <p className="mt-4 text-[11px] text-slate-500">Завантаження датчиків…</p>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-xs text-slate-400">
          До вітрини ще не додано датчиків.
          {editable && hasSource ? " Натисніть «Додати датчики», щоб обрати вже підключені датчики." : null}
        </p>
      ) : (
        <ul className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((row) => (
            <li key={row.channelId} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3">
              {renaming?.channelId === row.channelId ? (
                <form
                  className="flex items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void save(
                      { kind: "rename", channelId: row.channelId, label: renaming.label },
                      "Назву датчика змінено. Історія вимірювань збережена.",
                    );
                  }}
                >
                  <input
                    aria-label={`Нова назва датчика ${row.label}`}
                    className="form-input min-w-0 flex-1"
                    value={renaming.label}
                    maxLength={128}
                    autoFocus
                    onChange={(event) => setRenaming({ channelId: row.channelId, label: event.target.value })}
                  />
                  <button type="submit" className="primary-button" disabled={busy || !renaming.label.trim()}>
                    Зберегти
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => setRenaming(null)}
                  >
                    Скасувати
                  </button>
                </form>
              ) : (
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p
                      className="truncate text-xs font-semibold text-slate-100"
                      title={`${row.label} · ${row.channelId}`}
                    >
                      {row.label}
                    </p>
                    <p className="text-[10px] text-slate-500">{row.metricLabel}</p>
                  </div>
                  {editable ? (
                    <div className="flex shrink-0 gap-1">
                      <button
                        type="button"
                        aria-label={`Перейменувати ${row.label}`}
                        title="Перейменувати"
                        className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:bg-white/[0.05] hover:text-slate-100"
                        disabled={busy}
                        onClick={() => setRenaming({ channelId: row.channelId, label: row.label })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Прибрати ${row.label} з вітрини`}
                        title="Прибрати з вітрини"
                        className="grid h-10 w-10 place-items-center rounded-lg text-slate-400 hover:bg-rose-400/10 hover:text-rose-200"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              `Прибрати «${row.label}» з вітрини? Збір даних і історія вимірювань датчика збережуться.`,
                            )
                          )
                            void save(
                              { kind: "remove", channelId: row.channelId },
                              `«${row.label}» прибрано з вітрини.`,
                            );
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : null}
                </div>
              )}
              <p className="mt-2 text-2xl font-semibold text-white">
                {row.value === null ? "—" : row.value.toFixed(1)}
                <span className="ml-1 text-sm font-medium text-slate-500">{row.unit}</span>
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
                <StateIcon state={row.state} />
                {CABINET_SENSOR_STATE_LABELS[row.state]}
                {row.capturedAt ? (
                  <span className="text-slate-600">
                    · {formatOperationalTimestamp(row.capturedAt, displayTimeZone)}
                  </span>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StateIcon({ state }: { state: CabinetSensorState }) {
  if (state === "live") return <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden />;
  if (state === "stale") return <Clock3 className="h-3.5 w-3.5 text-amber-300" aria-hidden />;
  if (state === "fault") return <AlertTriangle className="h-3.5 w-3.5 text-rose-300" aria-hidden />;
  return <CircleOff className="h-3.5 w-3.5 text-slate-500" aria-hidden />;
}
