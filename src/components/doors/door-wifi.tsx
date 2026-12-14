"use client";

import { Wifi } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatOperationalTimestamp } from "@/features/display-time/format";
import { getDisplayTimeZone } from "@/features/display-time/store";
import { createSessionApiClient } from "@/lib/sessions/api-client";
import { SessionClientError } from "@/lib/sessions/runtime-config";

type Props = { organizationId: string };
type Check = { state: "checking" | "success" | "error"; message: string; https: boolean };

export function DoorWifi({ organizationId }: Props) {
  return (
    <section
      className="panel p-4 text-xs leading-5 text-slate-300 sm:p-5"
      data-testid="door-wifi"
      aria-label="Wi-Fi стенда"
    >
      <div className="grid items-center gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Wifi aria-hidden className="size-5 text-cyan-300" /> Wi-Fi стенда
          </h2>
          <p className="mt-1">Основна Raspberry Pi NEXOLAB залишається на Ethernet.</p>
          <ol className="mt-2 list-decimal space-y-1 pl-5 marker:text-cyan-300">
            <li>
              На стенді в меню Wi-Fi Raspberry Pi OS виберіть <strong className="text-white">LAB KK1</strong>{" "}
              або <strong className="text-white">LAB KK2</strong>. Пароль введіть лише там.
            </li>
            <li>
              У браузері стенда відкрийте NEXOLAB через локальний HTTPS, увійдіть і перевірте доступ тут.
            </li>
            <li>Перемкніться на другу мережу й повторіть перевірку окремо.</li>
          </ol>
        </div>
        <BrowserCheck key={organizationId} organizationId={organizationId} />
      </div>
    </section>
  );
}

function BrowserCheck({ organizationId }: Props) {
  const [result, setResult] = useState<Check | null>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function check() {
    if (pending.current || !organizationId.trim()) return;
    const controller = new AbortController();
    const { signal } = controller;
    pending.current = controller;
    const https = window.location.protocol === "https:";
    setResult({ state: "checking", message: "Чекаємо відповіді NEXOLAB…", https });
    // Bound the entire check, including credential lookup and reading the response body.
    const timeout = setTimeout(() => {
      pending.current = null;
      controller.abort();
      setResult({
        state: "error",
        message: "Час очікування вичерпано. Перевірте з’єднання й повторіть.",
        https,
      });
    }, 8_000);
    signal.addEventListener("abort", () => clearTimeout(timeout), { once: true });
    try {
      const client = createSessionApiClient({
        organizationId,
        fetch: (input, init) => fetch(input, { ...init, cache: "no-store", signal }),
      });
      const page = await client.listSessions({ limit: 1 }, signal);
      if (signal.aborted) return;
      if (
        !Array.isArray(page.items) ||
        page.items.length > 1 ||
        page.items.some((item) => item?.organization_id !== organizationId) ||
        !Number.isInteger(page.count) ||
        page.count < page.items.length ||
        page.limit !== 1 ||
        page.offset !== 0
      )
        throw new SessionClientError("Invalid sessions page", undefined, "contract");
      setResult({
        state: "success",
        message: `Цей браузер отримав список сесій · ${formatOperationalTimestamp(Date.now(), getDisplayTimeZone())}`,
        https,
      });
    } catch (error) {
      if (signal.aborted) return;
      const denied = error instanceof SessionClientError && (error.status === 401 || error.status === 403);
      setResult({
        state: "error",
        message: denied
          ? "Доступ відхилено. Перевірте вхід і права в організації."
          : "Доступ не підтверджено. Перевірте з’єднання й адресу NEXOLAB.",
        https,
      });
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <div className="space-y-2 rounded-xl bg-slate-950/35 p-3">
      <button
        type="button"
        className="secondary-button w-full focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-60"
        disabled={result?.state === "checking" || !organizationId.trim()}
        onClick={() => void check()}
      >
        Перевірити доступ
      </button>
      <div role="status" aria-atomic="true">
        {result && (
          <>
            <p className={result.state === "error" ? "text-amber-200" : "text-slate-100"}>{result.message}</p>
            {result.https ? (
              <p>Сторінку відкрито через HTTPS.</p>
            ) : (
              <p className="text-amber-200">
                Сторінку відкрито через HTTP. Для стенда потрібен довірений HTTPS.
              </p>
            )}
          </>
        )}
      </div>
      <p>
        Перевіряється лише доступ до сесій із цього браузера. Активну мережу (SSID) і готовність стенда
        перевірте окремо.
      </p>
    </div>
  );
}
