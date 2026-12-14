"use client";

import { ChevronDown, DoorOpen, FileUp, Focus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DOORS,
  MAX_JOURNAL_BYTES,
  STAND_NODE,
  nearbyTemperatures,
  parseDoorJournal,
  type DoorJournal,
  type StandZone,
} from "@/features/test-sessions/door-journal";
import type { TelemetrySample } from "@/lib/telemetry/types";
import { startVisiblePolling } from "@/lib/visible-polling";
import { loadDoorStand } from "./door-stand-history";
import type { SessionHistoryWindow } from "./session-chart-domain";

type Comparison = {
  range: SessionHistoryWindow;
  viewport: SessionHistoryWindow | null;
  onZoom: (range: SessionHistoryWindow | null) => void;
  samples: readonly TelemetrySample[];
  displayZone: string;
};
type PanelProps = Comparison & { organization: string; ongoing: boolean };
type Source = { file: File; zone: StandZone } | { node: string };
type Reading = { journal: DoorJournal; readAt: number } | { error: string };
const control =
  "min-h-9 min-w-0 rounded-lg border border-slate-400/25 bg-[#0b203b] px-2 py-1.5 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-cyan-300";

export function DoorStandPanel(props: PanelProps & { embedded?: boolean }) {
  const [open, setOpen] = useState(false);
  if (props.embedded) {
    return (
      <div
        className="min-w-0 rounded-2xl border border-cyan-300/15 bg-[#08182b] pt-4 text-xs text-slate-300 print:hidden"
        data-testid="door-stand"
      >
        <StandSources {...props} />
      </div>
    );
  }
  return (
    <details
      className="group/stand mt-3 min-w-0 rounded-2xl border border-cyan-300/15 bg-[#08182b] text-xs text-slate-300 print:hidden"
      data-testid="door-stand"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl p-4 focus-visible:outline-2 focus-visible:outline-cyan-300">
        <DoorOpen className="size-5 shrink-0 text-cyan-300" aria-hidden />
        <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-semibold text-white">Стенд дверей</span>
          <span className="text-[11px] text-slate-400">ISO 23953 · Порівняння з температурою</span>
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 group-open/stand:rotate-180" />
      </summary>
      {open && <StandSources {...props} />}
    </details>
  );
}

function StandSources(props: PanelProps) {
  const [zone, setZone] = useState<StandZone | "">("");
  const [node, setNode] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const {
    organization,
    ongoing,
    range: { fromMs, toMs },
  } = props;
  const end = ongoing ? null : toMs;
  function choose(next: Source | null) {
    setReading(null);
    setSource(next);
  }

  useEffect(() => {
    if (!source) return;
    const controller = new AbortController();
    const { signal } = controller;
    let busy = false;
    async function read() {
      if (!source || busy || signal.aborted) return;
      busy = true;
      try {
        let journal: DoorJournal;
        if ("file" in source) {
          if (source.file.size > MAX_JOURNAL_BYTES) throw new Error("Файл перевищує 256 КіБ.");
          journal = parseDoorJournal(await source.file.text(), source.zone);
        } else {
          journal = await loadDoorStand(
            source.node,
            organization,
            { fromMs, toMs: end ?? Date.now() },
            signal,
          );
        }
        if (!signal.aborted) setReading({ journal, readAt: Date.now() });
      } catch (error) {
        if (signal.aborted) return;
        const message =
          "file" in source
            ? error instanceof Error && !(error instanceof DOMException)
              ? error.message
              : "Не вдалося прочитати cycles.json."
            : "Не вдалося отримати журнал. Перевірте назву вузла, доступ і зв’язок із NEXOLAB.";
        setReading({ error: message });
      } finally {
        busy = false;
      }
    }
    void read();
    const stop = "node" in source && ongoing ? startVisiblePolling(read, 30_000) : undefined;
    return () => {
      controller.abort();
      stop?.();
    };
  }, [source, organization, fromMs, end, ongoing]);

  return (
    <div className="space-y-3 px-3 pb-4 sm:px-4">
      <p className="leading-5 text-slate-400">
        Показано команди реле. Фізичне положення дверей не підтверджене. Порівняння за часом не змінює
        протокол.
      </p>
      <div className="flex flex-wrap items-end gap-3 border-y border-slate-400/10 py-3">
        <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-end gap-2">
          <label className="grid flex-1 gap-1">
            Час у файлі
            <select
              data-testid="stand-zone"
              className={control}
              value={zone}
              onChange={(event) => {
                setZone(event.target.value as StandZone | "");
                if (source && "file" in source) choose(null);
              }}
            >
              <option value="">Оберіть пояс</option>
              <option value="Europe/Kyiv">Київ</option>
              <option value="UTC">UTC</option>
            </select>
          </label>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            aria-label="Обрати cycles.json"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file && zone) choose({ file, zone });
            }}
          />
          <button
            type="button"
            className="secondary-button gap-1.5 disabled:opacity-50"
            disabled={!zone}
            onClick={() => fileInput.current?.click()}
          >
            <FileUp className="size-4" aria-hidden />
            cycles.json
          </button>
        </div>
        <form
          className="flex min-w-0 flex-1 basis-56 flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (STAND_NODE.test(node)) choose({ node });
          }}
        >
          <label className="grid min-w-0 flex-1 gap-1">
            Вузол NEXOLAB
            <input
              className={control}
              value={node}
              placeholder="door-stand-01"
              maxLength={64}
              autoComplete="off"
              onChange={(event) => {
                setNode(event.target.value);
                if (source && "node" in source) choose(null);
              }}
            />
          </label>
          <button
            type="submit"
            className="secondary-button disabled:opacity-50"
            disabled={!STAND_NODE.test(node)}
          >
            З вузла
          </button>
        </form>
      </div>
      {!source && (
        <p className="text-[11px] leading-5 text-slate-400">
          Виберіть локальний файл стенда або вкажіть зареєстрований вузол. Файл залишається у браузері до
          закриття панелі.
        </p>
      )}
      {source && (
        <div className="flex flex-wrap items-center justify-between gap-2 break-all">
          <span className="text-cyan-200">
            {"file" in source
              ? "Локальна копія · " + source.zone
              : "Архів · " + source.node + (ongoing ? " · запит кожні 30 с" : "")}
          </span>
          <button
            type="button"
            className="inline-flex min-h-8 items-center gap-1 text-slate-300"
            onClick={() => choose(null)}
          >
            <X aria-hidden className="size-4" />
            Очистити
          </button>
        </div>
      )}
      {source && !reading && <p role="status">Читаємо журнал…</p>}
      {reading &&
        ("error" in reading ? (
          <p role="alert" className="text-amber-200">
            {reading.error}
          </p>
        ) : (
          <DoorTimeline {...props} journal={reading.journal} readAt={reading.readAt} />
        ))}
    </div>
  );
}

function DoorTimeline({
  journal,
  samples,
  range,
  viewport,
  onZoom,
  displayZone,
  readAt,
}: Comparison & { journal: DoorJournal; readAt: number }) {
  const [chosen, setChosen] = useState("");
  const [filter, setFilter] = useState(0);
  const clock = useMemo(
    () =>
      new Intl.DateTimeFormat("uk-UA", {
        timeZone: displayZone,
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }),
    [displayZone],
  );
  const view = viewport ?? range;
  const inRange = journal.events.filter((e) => e.at >= range.fromMs && e.at < range.toMs);
  const visible = inRange.filter((e) => e.at >= view.fromMs && e.at < view.toMs);
  const events = filter ? visible.filter((e) => e.door === filter) : visible;
  const selected = events.find((e) => e.id === chosen) ?? events.at(-1);
  const nearby = selected ? nearbyTemperatures(samples, selected.at, range) : [];
  const tied =
    selected &&
    inRange.some(
      (e) =>
        e.id !== selected.id && e.at === selected.at && e.door === selected.door && e.open === selected.open,
    );
  const previous =
    selected &&
    !tied &&
    inRange.findLast((e) => e.at < selected.at && e.door === selected.door && e.open === selected.open);
  const position = (at: number) => (100 * (at - view.fromMs)) / (view.toMs - view.fromMs);
  return (
    <div className="space-y-3" data-testid="door-timeline">
      {journal.limited && (
        <p role="status" className="text-amber-200">
          Досягнуто межі журналу. Частина команд може бути відсутня.
        </p>
      )}
      {journal.counters && (
        <div>
          <p className="mb-2 text-[11px] text-slate-400">
            Лічильники від скидання · включно з ручними циклами
          </p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
            {journal.counters.map((value, i) => (
              <div key={i} className="rounded-lg bg-slate-400/[0.07] px-2.5 py-2">
                <p className="text-[10px] text-slate-400">Двері {i + 1}</p>
                <p className="mt-0.5 text-base font-semibold break-all text-white tabular-nums">
                  {value.toLocaleString("uk-UA")}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="flex flex-wrap justify-between gap-2">
        <p className="font-medium text-slate-100">Команди за період сесії · {inRange.length}</p>
        <div className="flex gap-3 text-[11px]">
          <span className="text-cyan-300">↑ Відкрити</span>
          <span className="text-amber-200">↓ Закрити</span>
        </div>
      </div>
      {journal.events.length > inRange.length && (
        <p className="text-amber-200">
          Поза сесією · {journal.events.length - inRange.length}. Звірте дату і час стенда.
        </p>
      )}
      {inRange.length === 0 ? (
        <p role="status">За цей період у журналі немає команд дверей.</p>
      ) : (
        <div className="space-y-1.5">
          {DOORS.map((door) => {
            const lane = visible.filter((e) => e.door === door);
            if (!inRange.some((e) => e.door === door)) return null;
            return (
              <div key={door} className="flex items-center gap-2">
                <button
                  type="button"
                  className="h-8 w-16 shrink-0 rounded-lg border border-white/10 text-[11px] aria-pressed:border-cyan-300 aria-pressed:text-cyan-200"
                  aria-pressed={filter === door}
                  onClick={() => {
                    setFilter(filter === door ? 0 : door);
                    setChosen("");
                  }}
                >
                  Двері {door}
                </button>
                <button
                  type="button"
                  className="relative h-8 min-w-0 flex-1 cursor-crosshair rounded-md bg-slate-400/[0.06] focus-visible:outline-2 focus-visible:outline-cyan-300"
                  aria-label={"Вибрати подію на шкалі дверей " + door}
                  disabled={!lane.length}
                  onClick={(event) => {
                    const bounds = event.currentTarget.getBoundingClientRect();
                    const target =
                      event.detail === 0 || !bounds.width
                        ? view.toMs
                        : view.fromMs +
                          ((event.clientX - bounds.left) / bounds.width) * (view.toMs - view.fromMs);
                    const closest = lane.reduce((best, e) =>
                      Math.abs(e.at - target) < Math.abs(best.at - target) ? e : best,
                    );
                    setChosen(closest.id);
                    setFilter(door);
                  }}
                >
                  <svg
                    className="size-full"
                    viewBox="0 0 100 32"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d="M0 16H100" stroke="#334b65" vectorEffect="non-scaling-stroke" />
                    {[true, false].map((open) => (
                      <path
                        key={String(open)}
                        stroke={open ? "#67e8f9" : "#fde68a"}
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                        d={lane
                          .filter((e) => e.open === open)
                          .map((e) => "M" + position(e.at) + " 16v" + (open ? -11 : 11))
                          .join(" ")}
                      />
                    ))}
                  </svg>
                  {selected?.door === door && (
                    <span
                      className="absolute inset-y-0 w-0.5 bg-white"
                      style={{ left: position(selected.at) + "%" }}
                    />
                  )}
                </button>
                <span className="w-8 text-right text-[11px] tabular-nums">{lane.length}</span>
              </div>
            );
          })}
          <div className="flex flex-wrap justify-between gap-x-1 pr-10 pl-[72px] text-[10px] text-slate-400 tabular-nums">
            <span>{clock.format(view.fromMs)}</span>
            <span>{clock.format(view.toMs)}</span>
          </div>
        </div>
      )}
      {viewport && (
        <button type="button" className="text-cyan-300 underline" onClick={() => onZoom(null)}>
          Увесь період сесії
        </button>
      )}
      {selected ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="grid min-w-0 flex-1 basis-56 gap-1">
              Команда {filter ? "· двері " + filter : "· усі двері"}
              <select
                aria-label="Команда стенда"
                className={control + " max-sm:text-[11px]"}
                value={selected.id}
                onChange={(event) => setChosen(event.target.value)}
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    Д{e.door} · {e.open ? "Відкрити" : "Закрити"} · {clock.format(e.at)}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="secondary-button gap-1.5"
              onClick={() =>
                onZoom({
                  fromMs: Math.max(range.fromMs, selected.at - 120_000),
                  toMs: Math.min(range.toMs, selected.at + 120_000),
                })
              }
            >
              <Focus className="size-4" aria-hidden />
              На графіку ±2 хв
            </button>
          </div>
          {tied && (
            <p className="text-[11px] text-amber-200">
              Кілька однакових команд за одну секунду. Інтервал невідомий.
            </p>
          )}
          {previous && (
            <p className="text-[11px] text-slate-300">
              Від попередньої команди «{selected.open ? "Відкрити" : "Закрити"}» для цих дверей у журналі ·{" "}
              {(selected.at - previous.at) / 1000} с
            </p>
          )}
          <p className="text-[11px] text-slate-400">Найближчі вимірювання за ±30 с</p>
          <div className="flex flex-wrap gap-2">
            {nearby.length === 0 && (
              <span>Немає підтверджених вимірювань температури поруч із командою.</span>
            )}
            {nearby.map(({ sample, delta }) => (
              <div
                key={sample.event_id}
                className="flex flex-wrap items-baseline gap-2 rounded-lg border border-slate-400/15 px-2.5 py-2 break-all"
              >
                <span>
                  {sample.equipment_id} · {sample.channel_id}
                </span>
                <strong className="text-cyan-200">
                  {sample.value?.toLocaleString("uk-UA", { maximumFractionDigits: 3 })} °C
                </strong>
                <span className="text-[10px] text-slate-400">
                  {delta > 0 ? "+" : ""}
                  {delta / 1000} с
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : (
        inRange.length > 0 && <p>У вибраному масштабі немає команд для цього фільтра.</p>
      )}
      <p className="text-[10px] text-slate-400">
        Час на шкалі · {displayZone} · Журнал прочитано {clock.format(readAt)}. Доступна історія може бути
        неповною.
      </p>
    </div>
  );
}
