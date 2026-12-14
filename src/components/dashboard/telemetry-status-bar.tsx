"use client";

import { SignalLoader } from "@/components/security/signal-loader";
import { formatRelativeAge } from "@/features/display-time/relative-age";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  CircleDot,
  Clock3,
  KeyRound,
  RefreshCw,
  Settings2,
  WifiOff,
} from "lucide-react";

import type { DashboardTelemetryStatus } from "@/lib/telemetry/dashboard-state";

interface TelemetryStatusBarProps {
  mode: "demo" | "live";
  status: DashboardTelemetryStatus;
  lastCapturedAt: string | null;
  ageMs: number | null;
  rejectedFutureSamples: number;
  error: Error | null;
  onRetry: () => void;
}

const statusCopy: Record<
  DashboardTelemetryStatus,
  {
    title: string;
    detail: string;
    icon: typeof CheckCircle2;
    classes: string;
  }
> = {
  demo: {
    title: "Демо-режим",
    detail: "Показано ізольовані демонстраційні дані, не реальні вимірювання",
    icon: CircleDot,
    classes: "border-blue-300/15 bg-blue-400/[0.055] text-blue-200",
  },
  connecting: {
    title: "Підключення",
    detail: "Завантаження останніх значень і підключення до потоку вимірювань",
    icon: RefreshCw,
    classes: "border-cyan-300/15 bg-cyan-400/[0.055] text-cyan-200",
  },
  live: {
    title: "Наживо",
    detail: "Останні значення завантажено, потік вимірювань активний",
    icon: CheckCircle2,
    classes: "border-emerald-300/15 bg-emerald-400/[0.055] text-emerald-200",
  },
  reconnecting: {
    title: "Відновлення з’єднання",
    detail: "Показано останні значення; потік вимірювань відновлюється автоматично",
    icon: RefreshCw,
    classes: "border-amber-300/15 bg-amber-400/[0.055] text-amber-200",
  },
  stale: {
    title: "Дані застарілі",
    detail: "Останні значення прострочені й не вважаються актуальними",
    icon: Clock3,
    classes: "border-amber-300/15 bg-amber-400/[0.055] text-amber-200",
  },
  offline: {
    title: "Немає з’єднання",
    detail: "Сервер вимірювань тривалий час недоступний; останні значення збережено",
    icon: WifiOff,
    classes: "border-slate-300/15 bg-slate-400/[0.055] text-slate-300",
  },
  unauthorized: {
    title: "Потрібен вхід",
    detail: "Сесію завершено. Увійдіть повторно",
    icon: KeyRound,
    classes: "border-rose-300/15 bg-rose-400/[0.055] text-rose-200",
  },
  forbidden: {
    title: "Немає доступу",
    detail: "Користувач не має доступу до вибраної організації або до вимірювань наживо",
    icon: Ban,
    classes: "border-rose-300/15 bg-rose-400/[0.055] text-rose-200",
  },
  configuration_error: {
    title: "Помилка налаштування",
    detail:
      "Не налаштовано адресу потоку вимірювань, спосіб входу або активну організацію. Зверніться до адміністратора",
    icon: Settings2,
    classes: "border-violet-300/15 bg-violet-400/[0.055] text-violet-200",
  },
  error: {
    title: "Помилка",
    detail: "Сервер вимірювань недоступний або відповідає в неочікуваному форматі",
    icon: AlertCircle,
    classes: "border-red-300/15 bg-red-400/[0.055] text-red-200",
  },
};

function ageLabel(ageMs: number | null): string {
  if (ageMs === null) {
    return "даних ще немає";
  }
  return formatRelativeAge(ageMs);
}

function timestampLabel(value: string | null, displayTimeZone: string): string {
  if (value === null) {
    return "—";
  }
  return formatOperationalTimestamp(new Date(value), displayTimeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** #2224: the operator name of a stream state, for a short reference to the full status line. */
export function telemetryStatusTitle(status: DashboardTelemetryStatus): string {
  return statusCopy[status].title;
}

/** #2113: the healthy stream is a one-line status; every other state keeps the full bar with its explanation. */
export function isHealthyTelemetryStatus({
  mode,
  status,
  error,
  rejectedFutureSamples,
}: Pick<TelemetryStatusBarProps, "mode" | "status" | "error" | "rejectedFutureSamples">): boolean {
  return mode === "live" && status === "live" && error === null && rejectedFutureSamples === 0;
}

export function TelemetryStatusBar({
  mode,
  status,
  lastCapturedAt,
  ageMs,
  rejectedFutureSamples,
  error,
  onRetry,
}: TelemetryStatusBarProps) {
  const displayTimeZone = useDisplayTimeZone();
  const copy = statusCopy[status];
  const Icon = copy.icon;
  const canRetry =
    mode === "live" && (status === "offline" || status === "error" || status === "configuration_error");
  const compactHealthy = isHealthyTelemetryStatus({ mode, status, error, rejectedFutureSamples });

  return (
    <section
      className={`flex flex-col border sm:flex-row sm:items-center ${
        compactHealthy ? "gap-2 rounded-xl px-3 py-1.5" : "gap-3 rounded-xl px-3.5 py-3"
      } ${copy.classes}`}
      aria-live="polite"
      aria-label="Стан вимірювань наживо"
    >
      <div className={`flex items-center ${compactHealthy ? "shrink-0 gap-2" : "min-w-0 gap-3"}`}>
        <span
          className={`grid shrink-0 place-items-center border border-current/15 bg-black/10 ${
            compactHealthy ? "h-6 w-6 rounded-lg" : "h-9 w-9 rounded-xl"
          }`}
        >
          {status === "connecting" || status === "reconnecting" ? (
            <SignalLoader compact />
          ) : (
            <Icon className={compactHealthy ? "h-3.5 w-3.5" : "h-4 w-4"} />
          )}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs leading-4 font-semibold text-current">{copy.title}</p>
            {!compactHealthy ? (
              <span className="rounded-full border border-current/15 bg-black/10 px-2 py-0.5 text-[10px] leading-4 font-semibold uppercase">
                {mode === "live" ? "Робочі дані" : "Демо"}
              </span>
            ) : null}
          </div>
          {!compactHealthy ? (
            <>
              {/* #2158: the state is always explained in operator words. The client's own message is English and
                  technical («Telemetry WebSocket reconnect limit reached»), so it waits under «Технічні дані». */}
              <p className="mt-1 text-xs leading-4 break-words text-slate-300">{copy.detail}</p>
              {error && error.message !== copy.detail ? (
                <details
                  className="mt-1 text-[11px] leading-4 text-slate-400"
                  data-testid="telemetry-status-technical"
                >
                  <summary className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300">
                    Технічні дані
                  </summary>
                  <p className="mt-0.5 break-words">{error.message}</p>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      <div
        className={`flex min-w-0 flex-wrap items-center gap-y-1 text-slate-400 sm:ml-auto sm:justify-end ${
          compactHealthy ? "gap-x-3 text-xs" : "gap-x-4 text-xs"
        }`}
      >
        <span>
          Останній пакет:{" "}
          <strong className="font-medium text-slate-200">
            <time dateTime={lastCapturedAt ?? undefined} data-testid="telemetry-last-captured-at">
              {timestampLabel(lastCapturedAt, displayTimeZone)}
            </time>
          </strong>
        </span>
        <span>
          Актуальність: <strong className="font-medium text-slate-200">{ageLabel(ageMs)}</strong>
        </span>
        {rejectedFutureSamples > 0 && (
          <span className="text-amber-300">Відхилено майбутніх часових міток: {rejectedFutureSamples}</span>
        )}
        {canRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 rounded-lg border border-current/15 bg-black/10 px-2.5 py-1.5 text-xs font-medium text-current transition hover:bg-black/20"
          >
            <RefreshCw className="h-3 w-3" />
            Повторити
          </button>
        )}
      </div>
    </section>
  );
}
