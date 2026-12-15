"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Laptop, RotateCcw, Smartphone, X } from "lucide-react";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import { getDisplayTimeZone, subscribeDisplayTimeZone } from "@/features/display-time/store";
import { createRuntimeCredentialProvider } from "@/features/security/auth-runtime";
import {
  deviceTrustNoticeText,
  INSECURE_ADDRESS_HINT,
  REMEMBER_HINT,
  trustDaysLabel,
} from "@/features/security/device-trust-copy";
import { deviceTrustSupported, rememberThisDevice } from "@/features/security/local-auth";
import { createAuthenticatedFetch } from "@/features/security/security-session";
import {
  loadDeviceList,
  revokeDeviceEntry,
  revokeOtherDevices,
  type DeviceEntry,
  type DeviceList,
} from "@/features/security/trusted-devices";

type Props = {
  apiBaseUrl: string;
  organizationId: string | null;
  onClose: () => void;
  /** The operator has ended this very browser: the page must leave the protected area. */
  onCurrentEnded: () => void;
};

type View =
  | { state: "loading" }
  | { state: "offline" }
  | { state: "unsupported" }
  | { state: "unauthenticated" }
  | { state: "ready"; list: DeviceList };

const MOBILE_PLATFORMS = new Set(["Android", "iOS", "iPadOS"]);

function entryTitle(entry: DeviceEntry): string {
  return `${entry.browser ?? "Невідомий браузер"} · ${entry.platform ?? "невідома система"}`;
}

function entryStatus(entry: DeviceEntry): string {
  if (entry.kind === "session") return "Активний сеанс. Пристрій не запам’ятовано";
  return entry.status === "active" ? "Активний зараз" : "Запам’ятовано. Короткий сеанс завершено";
}

function useTimeZone(): string {
  return useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, () => "UTC");
}

export function MyDevicesDialog({ apiBaseUrl, organizationId, onClose, onCurrentEnded }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<View>({ state: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const timeZone = useTimeZone();

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    // Close while connected so the browser restores the element that opened it.
    return () => dialog.close();
  }, []);

  const authenticatedFetch = useCallback(
    (input: RequestInfo | URL, init?: RequestInit) =>
      createAuthenticatedFetch(
        fetch.bind(globalThis),
        createRuntimeCredentialProvider(apiBaseUrl, organizationId),
      )(input, init),
    [apiBaseUrl, organizationId],
  );

  const load = useCallback(async () => {
    const result = await loadDeviceList(apiBaseUrl, authenticatedFetch);
    if (result.ok) setView({ state: "ready", list: result.value });
    else if (result.reason === "unauthenticated") setView({ state: "unauthenticated" });
    // A server from before this feature has no such list. That is not a lost connection.
    else setView({ state: result.reason === "not_found" ? "unsupported" : "offline" });
  }, [apiBaseUrl, authenticatedFetch]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void load();
    });
    return () => {
      active = false;
    };
  }, [load]);

  async function end(entry: DeviceEntry) {
    if (busy) return;
    setBusy(entry.id);
    setMessage(null);
    const result = await revokeDeviceEntry(apiBaseUrl, authenticatedFetch, entry);
    if (result.ok && result.value.current) {
      onCurrentEnded();
      return;
    }
    if (!result.ok && result.reason === "offline") {
      setMessage("Немає зв’язку. Сеанс не завершено, спробуйте ще раз.");
    }
    // A row that is already gone is simply no longer listed.
    await load();
    setBusy(null);
  }

  async function endOthers() {
    if (busy) return;
    setBusy("others");
    setMessage(null);
    const result = await revokeOtherDevices(apiBaseUrl, authenticatedFetch);
    setConfirmOthers(false);
    setMessage(
      result.ok
        ? result.value.ended > 0
          ? "Сеанси на всіх інших пристроях завершено."
          : "Інших активних пристроїв не було."
        : "Немає зв’язку. Сеанси не завершено, спробуйте ще раз.",
    );
    await load();
    setBusy(null);
  }

  async function remember() {
    if (busy) return;
    setBusy("remember");
    setMessage(null);
    // The request carries the tab's own access token: make sure it is a fresh one first.
    await Promise.resolve(createRuntimeCredentialProvider(apiBaseUrl, organizationId)()).catch(
      () => undefined,
    );
    const notice = await rememberThisDevice(apiBaseUrl).catch(() => "unavailable" as const);
    setMessage(notice ? deviceTrustNoticeText(notice) : "Цей пристрій запам’ятовано.");
    await load();
    setBusy(null);
  }

  const list = view.state === "ready" ? view.list : null;
  const others = list ? list.items.filter((entry) => !entry.current).length : 0;
  // The server cannot see the address of a list request. The page can: only an HTTPS entry that
  // also serves the API may hold the cookie, and the server checks that again when asked.
  const secureEntry = deviceTrustSupported(apiBaseUrl);

  return (
    <dialog
      ref={dialogRef}
      className="fixed inset-0 z-[80] m-0 h-full max-h-none w-full max-w-none place-items-center border-0 bg-[#020817]/80 p-3 backdrop-blur-sm open:grid"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-modal="true"
      aria-labelledby="my-devices-title"
    >
      <section className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-cyan-300/15 bg-[#081a34] text-left shadow-2xl shadow-black/50">
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3 sm:px-5">
          <div>
            <h2 id="my-devices-title" className="text-base font-semibold text-white">
              Мої пристрої
            </h2>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              Браузери, у яких відкрито ваш обліковий запис, і пристрої, які ви просили запам’ятати.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрити список пристроїв"
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-white/[0.07] text-slate-300 hover:border-cyan-300/25 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 sm:px-5">
          {view.state === "loading" ? (
            <p role="status" className="py-6 text-sm text-slate-300">
              Завантажуємо список…
            </p>
          ) : null}
          {view.state === "unauthenticated" ? (
            <p role="alert" className="py-6 text-sm text-amber-100">
              Сеанс завершено. Увійдіть ще раз, щоб побачити пристрої.
            </p>
          ) : null}
          {view.state === "unsupported" ? (
            <p role="status" className="py-6 text-sm text-slate-300">
              Список пристроїв на цьому сервері ще недоступний.
            </p>
          ) : null}
          {view.state === "offline" ? (
            <div role="alert" className="py-6 text-sm text-amber-100">
              <p>Немає зв’язку.</p>
              <button
                type="button"
                onClick={() => {
                  setView({ state: "loading" });
                  void load();
                }}
                className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-white/10 px-3 text-sm text-white hover:border-cyan-300/30 focus-visible:outline-2 focus-visible:outline-cyan-300"
              >
                <RotateCcw className="size-4" aria-hidden="true" />
                Спробувати ще раз
              </button>
            </div>
          ) : null}
          {list ? (
            <ul className="space-y-2" aria-label="Пристрої та сеанси">
              {list.items.map((entry) => {
                const title = entryTitle(entry);
                return (
                  <li
                    key={`${entry.kind}:${entry.id}`}
                    className="flex flex-wrap items-start gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3"
                  >
                    {MOBILE_PLATFORMS.has(entry.platform ?? "") ? (
                      <Smartphone className="mt-0.5 size-5 shrink-0 text-cyan-300" aria-hidden="true" />
                    ) : (
                      <Laptop className="mt-0.5 size-5 shrink-0 text-cyan-300" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1 text-xs leading-5 text-slate-300">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-white">
                        <span>{title}</span>
                        {entry.current ? (
                          <span className="rounded-full border border-cyan-300/40 px-2 py-0.5 text-[11px] font-semibold text-cyan-100">
                            Цей пристрій
                          </span>
                        ) : null}
                      </p>
                      <p>{entryStatus(entry)}</p>
                      <p>Остання активність: {formatOperationalTimestamp(entry.lastActiveAt, timeZone)}</p>
                      <p>
                        {entry.trustedUntil
                          ? `Довіра діє до ${formatOperationalTimestamp(entry.trustedUntil, timeZone)}`
                          : "Без запам’ятовування: вхід потрібен після закриття браузера"}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void end(entry)}
                      aria-label={`Завершити сеанс: ${title}${entry.current ? " (цей пристрій)" : ""}`}
                      className="min-h-11 shrink-0 rounded-xl border border-rose-300/25 px-3 text-xs font-semibold text-rose-100 hover:border-rose-300/50 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50"
                    >
                      Завершити сеанс
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {list && list.trustEnabled && !list.currentRemembered ? (
            <div className="mt-4 rounded-2xl border border-white/[0.07] p-3 text-xs leading-5 text-slate-300">
              {!secureEntry ? (
                <p>{INSECURE_ADDRESS_HINT}</p>
              ) : list.rememberAvailable ? (
                <>
                  <p>{REMEMBER_HINT}</p>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void remember()}
                    className="mt-2 min-h-11 rounded-xl border border-cyan-300/30 px-3 text-xs font-semibold text-cyan-100 hover:border-cyan-300/60 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50"
                  >
                    Запам’ятати цей пристрій на {trustDaysLabel(list.trustDays)}
                  </button>
                </>
              ) : (
                <p>
                  Щоб запам’ятати цей пристрій, вийдіть і ввійдіть ще раз із позначкою «Запам’ятати цей
                  пристрій».
                </p>
              )}
            </div>
          ) : null}

          {message ? (
            <p role="status" className="mt-3 text-xs leading-5 text-cyan-100">
              {message}
            </p>
          ) : null}
        </div>

        {list ? (
          <footer className="border-t border-white/[0.06] px-4 py-3 sm:px-5">
            {confirmOthers ? (
              <div
                role="alertdialog"
                aria-labelledby="end-others-question"
                className="text-xs text-slate-200"
              >
                <p id="end-others-question" className="leading-5">
                  Завершити сеанси й довіру на всіх інших пристроях? Цей пристрій залишиться.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void endOthers()}
                    className="min-h-11 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50"
                  >
                    Так, вийти на інших
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setConfirmOthers(false)}
                    className="min-h-11 rounded-xl border border-white/10 px-3 text-xs text-slate-200 hover:border-cyan-300/30 focus-visible:outline-2 focus-visible:outline-cyan-300"
                  >
                    Скасувати
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy !== null || others === 0}
                onClick={() => setConfirmOthers(true)}
                className="min-h-11 rounded-xl border border-white/10 px-3 text-xs font-semibold text-slate-100 hover:border-cyan-300/30 focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-50"
              >
                Вийти на всіх інших пристроях
              </button>
            )}
          </footer>
        ) : null}
      </section>
    </dialog>
  );
}
