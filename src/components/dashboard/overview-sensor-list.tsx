"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock3,
  LoaderCircle,
  PauseCircle,
  Search,
} from "lucide-react";

import { displayUnit } from "@/features/charts/units";
import {
  overviewSensorStateLabel,
  overviewSensorSummary,
  type OverviewSensorGroup,
  type OverviewSensorRow,
} from "@/features/dashboard/overview-sensor-rows";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { formatOutOfServiceUntil } from "@/features/refrigeration/out-of-service";

/** Rows shown before «Показати всі»; rows that need attention are always shown. */
export const OVERVIEW_SENSOR_ROW_LIMIT = 8;

const valueFormat = new Intl.NumberFormat("uk-UA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

function reading(value: number, unit: string): string {
  return `${valueFormat.format(value)} ${displayUnit(unit)}`;
}

/** «14:32» for today, «03.12, 14:32» for another day — in the operator's display time zone. */
function clock(atMs: number, now: number, timeZone: string): string {
  const day = (value: number) =>
    formatOperationalTimestamp(value, timeZone, { day: "2-digit", month: "2-digit", year: "numeric" });
  return formatOperationalTimestamp(
    atMs,
    timeZone,
    day(atMs) === day(now)
      ? { hour: "2-digit", minute: "2-digit" }
      : { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" },
  );
}

function measured(row: OverviewSensorRow, now: number, timeZone: string): string {
  if (row.kind === "current" || row.kind === "stale") {
    return row.capturedAtMs === null
      ? "час виміру невідомий"
      : `вимір о ${clock(row.capturedAtMs, now, timeZone)}`;
  }
  if (row.lastValid)
    return `останній достовірний вимір ${reading(row.lastValid.value, row.unit)} о ${clock(row.lastValid.atMs, now, timeZone)}`;
  // #2186: a placed sensor the server has no measurement of — never measured, or only failed polls long ago
  if (row.kind === "no_data")
    return row.capturedAtMs === null
      ? "від датчика ще не було жодного виміру"
      : "за останні 24 години вимірів не було";
  return "достовірних вимірів за вибраний період немає";
}

function StateSign({ row }: { row: OverviewSensorRow }) {
  if (row.problem) return <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" aria-hidden="true" />;
  if (row.kind === "stale")
    return <Clock3 className="h-3.5 w-3.5 shrink-0 text-amber-200" aria-hidden="true" />;
  return <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />;
}

function SensorRow({
  group,
  row,
  first,
  now,
  timeZone,
}: {
  group: OverviewSensorGroup;
  row: OverviewSensorRow;
  /** The first row of its group names the cabinet on wide screens. */
  first: boolean;
  now: number;
  timeZone: string;
}) {
  const state = overviewSensorStateLabel(row, now);
  return (
    <li
      data-testid="overview-sensor-row"
      data-series-key={row.key}
      data-state={row.kind}
      className={`relative grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 border-t border-white/[0.055] px-3 py-1.5 transition hover:bg-white/[0.04] sm:min-h-7 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)_5rem_minmax(0,2.4fr)_0.75rem] sm:py-1 pointer-coarse:sm:min-h-11 ${
        row.problem ? "bg-red-400/[0.05]" : ""
      }`}
    >
      <span
        className="hidden min-w-0 truncate text-xs font-semibold text-slate-300 sm:block"
        title={group.name}
      >
        {!first ? null : group.href ? (
          <Link
            href={group.href}
            className="relative z-10 rounded hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            {group.name}
          </Link>
        ) : (
          group.name
        )}
      </span>
      {/* the whole row is the link to the sensor's history; #2031: the channel ID stays in the tooltip only */}
      <Link
        href={row.href}
        title={row.channelId}
        className="min-w-0 truncate text-[13px] font-medium text-slate-100 after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-cyan-400"
      >
        {row.name}
        <span className="sr-only">, графік за 24 години</span>
      </Link>
      <span
        className={`text-right text-sm font-semibold tabular-nums ${
          row.kind === "current" ? "text-white" : "text-slate-400"
        }`}
      >
        {row.value === null ? "—" : reading(row.value, row.unit)}
      </span>
      {/* the reason is never cut: state and time share one cell that wraps to a second line when needed */}
      <span className="col-span-2 flex min-w-0 items-start gap-1.5 text-xs leading-5 sm:col-span-1">
        <span className="flex h-5 shrink-0 items-center">
          <StateSign row={row} />
        </span>
        <span className="min-w-0">
          <span
            className={
              row.problem
                ? "font-semibold text-red-200"
                : row.kind === "stale"
                  ? "text-amber-100"
                  : "text-slate-300"
            }
          >
            {state}
          </span>
          <span className="text-slate-400"> · {measured(row, now, timeZone)}</span>
        </span>
      </span>
      <ChevronRight className="hidden h-3.5 w-3.5 text-slate-500 sm:block" aria-hidden="true" />
    </li>
  );
}

/** #2113: totals of the sensor list, shown in the panel header so the rows start right under it. */
export function OverviewSensorSummary({ groups }: { groups: readonly OverviewSensorGroup[] }) {
  const summary = overviewSensorSummary(groups);
  if (summary.total === 0) return null;
  return (
    // #2152: the count follows its label («Датчиків: 2»), so the wording is right for any number
    <p className="text-xs text-slate-400" data-testid="overview-sensor-summary">
      Датчиків: <span className="font-semibold text-slate-100">{summary.total}</span> · актуальних:{" "}
      <span className="font-semibold text-slate-100">{summary.current}</span>
      {summary.failed > 0 ? (
        <>
          {" "}
          · без достовірного виміру: <span className="font-semibold text-red-200">{summary.failed}</span>
        </>
      ) : null}
      {summary.stale > 0 ? (
        <>
          {" "}
          · застарілих: <span className="font-semibold text-amber-100">{summary.stale}</span>
        </>
      ) : null}
      {summary.alarms > 0 ? (
        <>
          {" "}
          · поза межею: <span className="font-semibold text-red-200">{summary.alarms}</span>
        </>
      ) : null}
    </p>
  );
}

/** Deviations shown before «Показати всі» when the module has no setting of its own. */
const DEVIATION_LIMIT = 4;

/**
 * #2113 (brief A1): what needs attention, in the operator's words — the cabinet or device, the sensor, the reason
 * and the time — each a link to that sensor's 24-hour history. These are deviations of the measurements themselves
 * (a failed poll, a reading outside its limit); events of the alert journal follow below them.
 */
export function OverviewDeviations({
  groups,
  now,
  timeZone,
  limit = DEVIATION_LIMIT,
}: {
  groups: readonly OverviewSensorGroup[];
  now: number;
  timeZone: string;
  /** #2224: how many cards are shown before «Показати всі» (a setting of the module). */
  limit?: number;
}) {
  // #2224: the rest is reachable here, whether or not the sensor list is on the page
  const [expanded, setExpanded] = useState(false);
  const items = groups.flatMap((group) =>
    group.rows.filter((row) => row.problem).map((row) => ({ group, row })),
  );
  if (items.length === 0) return null;
  const shown = expanded ? items : items.slice(0, limit);
  return (
    <ul
      className="space-y-2 px-3 pt-3 sm:px-4 sm:pt-4"
      aria-label="Відхилення датчиків"
      data-testid="overview-deviations"
    >
      {shown.map(({ group, row }) => (
        <li key={row.key}>
          <Link
            href={row.href}
            data-testid="overview-deviation"
            data-series-key={row.key}
            className="flex min-h-11 items-start gap-3 rounded-xl border border-red-300/20 bg-red-400/[0.05] p-3 transition hover:border-red-300/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/10 text-red-300">
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              {/* the name is never cut: it is the answer to «which one» */}
              <span className="block text-xs font-semibold [overflow-wrap:anywhere] text-slate-100">
                {group.name} · {row.name}
              </span>
              <span className="mt-0.5 block text-xs font-semibold text-red-200">
                {overviewSensorStateLabel(row, now)}
                {row.value === null ? "" : ` · ${reading(row.value, row.unit)}`}
              </span>
              <span className="mt-0.5 block text-[11px] text-slate-400">{measured(row, now, timeZone)}</span>
              <span className="mt-1 block text-xs font-semibold text-cyan-200">Графік за 24 години →</span>
            </span>
          </Link>
        </li>
      ))}
      {items.length > limit ? (
        <li className="text-xs font-medium">
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            aria-expanded={expanded}
            data-testid="overview-deviations-toggle"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 text-xs font-medium text-slate-200 transition hover:border-cyan-300/30 hover:text-cyan-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            {expanded ? (
              <>
                <ChevronUp className="h-3 w-3" aria-hidden="true" /> Згорнути відхилення
              </>
            ) : (
              <>
                <ChevronDown className="h-3 w-3" aria-hidden="true" /> Показати всі відхилення · ще{" "}
                {items.length - limit}
              </>
            )}
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/**
 * #2113: the Overview's first object — sensors as rows grouped by cabinet (a group that needs attention first), each
 * a link to the 24-hour history of that sensor. Replaces the grid of equal tiles.
 */
export function OverviewSensorList({
  groups,
  pending = [],
  now,
  timeZone,
}: {
  groups: readonly OverviewSensorGroup[];
  /** Channels that are being connected and have no measurement yet. */
  pending?: readonly { key: string; name: string; technical: string }[];
  now: number;
  timeZone: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const total = groups.reduce((count, group) => count + group.rows.length, 0);
  const needle = query.trim().toLocaleLowerCase("uk-UA");
  // the search stays while a query is active, even if the list has become short: the filter can always be cleared
  const searchable = total > OVERVIEW_SENSOR_ROW_LIMIT || needle.length > 0;

  const shown = useMemo(() => {
    const matching = needle
      ? groups
          .map((group) =>
            group.name.toLocaleLowerCase("uk-UA").includes(needle)
              ? group
              : {
                  ...group,
                  rows: group.rows.filter((row) => row.name.toLocaleLowerCase("uk-UA").includes(needle)),
                },
          )
          .filter((group) => group.rows.length > 0)
      : groups;
    if (expanded || needle) return matching;
    // collapsed: the first rows in order; a row that needs attention is never hidden
    let budget = OVERVIEW_SENSOR_ROW_LIMIT;
    return matching
      .map((group) => {
        const rows = group.rows.filter((row) => {
          // #2239: a reading whose flag is paused stays in reach, like a row that needs attention
          if (row.problem || row.alarmPaused) {
            budget -= 1;
            return true;
          }
          if (budget <= 0) return false;
          budget -= 1;
          return true;
        });
        return { ...group, rows };
      })
      .filter((group) => group.rows.length > 0);
  }, [expanded, groups, needle]);
  const shownCount = shown.reduce((count, group) => count + group.rows.length, 0);
  const hiddenCount = total - shownCount;

  return (
    <div data-testid="overview-live-value-grid">
      {shown.length === 0 && needle ? (
        <p className="rounded-xl border border-dashed border-white/[0.07] px-4 py-6 text-center text-xs text-slate-400">
          За запитом «{query.trim()}» нічого не знайдено.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#071a35]/60">
          {shown.map((group, index) => (
            <section
              key={group.id}
              aria-label={group.name}
              data-testid="overview-sensor-group"
              className={index > 0 ? "border-t border-white/[0.09]" : ""}
            >
              {/* phone: the cabinet is a heading above its rows; wide screens name it in the first column */}
              <div className="flex min-h-9 items-center justify-between gap-2 px-3 py-1.5 sm:hidden">
                <h3 className="min-w-0 truncate text-xs font-semibold tracking-[0.02em] text-slate-200">
                  {group.href ? (
                    <Link
                      href={group.href}
                      className="rounded hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
                    >
                      {group.name}
                    </Link>
                  ) : (
                    group.name
                  )}
                </h3>
                {group.problem ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-red-200">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Потребує уваги
                  </span>
                ) : null}
              </div>
              {group.outOfServiceUntilMs ? (
                // #2239: the declared state is named next to the cabinet at every width, in words and with a sign
                <p
                  data-testid="overview-group-out-of-service"
                  className="flex items-start gap-1.5 border-b border-amber-300/20 bg-amber-300/[0.07] px-3 py-1.5 text-[11px] leading-4 font-medium text-amber-100"
                >
                  <PauseCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="sm:hidden">Поза роботою </span>
                    <span className="hidden sm:inline">{group.name}: поза роботою </span>
                    {formatOutOfServiceUntil(group.outOfServiceUntilMs, now, timeZone)}. Сигнали «Вище межі» й
                    «Нижче межі» цієї вітрини призупинено; показання й помилки датчиків видно.
                  </span>
                </p>
              ) : null}
              <ul className="[&>li:first-child]:sm:border-t-0">
                {group.rows.map((row, rowIndex) => (
                  <SensorRow
                    key={row.key}
                    group={group}
                    row={row}
                    first={rowIndex === 0}
                    now={now}
                    timeZone={timeZone}
                  />
                ))}
              </ul>
            </section>
          ))}
          {pending.length > 0 ? (
            <section aria-label="Підключаються" className="border-t border-white/[0.09]">
              <h3 className="px-3 py-1.5 text-xs font-semibold text-slate-200">Підключаються</h3>
              <ul>
                {pending.map((item) => (
                  <li
                    key={item.key}
                    className="flex min-h-9 items-center justify-between gap-3 border-t border-white/[0.055] px-3 py-1.5"
                  >
                    <span className="truncate text-[13px] font-medium text-slate-100" title={item.technical}>
                      {item.name}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-xs text-cyan-200">
                      <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden="true" />
                      Очікується перший вимір
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}

      {searchable ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          {needle ? (
            <span className="text-xs text-slate-400">Знайдено: {shownCount}</span>
          ) : (
            <button
              type="button"
              onClick={() => setExpanded((current) => !current)}
              aria-expanded={expanded}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-300/20 hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
            >
              {expanded ? (
                <>
                  <ChevronUp className="h-3 w-3" aria-hidden="true" /> Згорнути
                </>
              ) : (
                <>
                  <ChevronDown className="h-3 w-3" aria-hidden="true" /> Показати всі датчики
                  {hiddenCount > 0 ? ` · ще ${hiddenCount}` : ""}
                </>
              )}
            </button>
          )}
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 text-xs text-slate-300 focus-within:border-cyan-300/40">
            <Search className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span className="sr-only">Знайти вітрину або датчик</span>
            <input
              id="overview-sensor-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Знайти вітрину або датчик"
              className="w-44 bg-transparent py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
