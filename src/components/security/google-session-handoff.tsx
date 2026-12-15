"use client";

import { useEffect, useState } from "react";

import { runtimeAuthProvider } from "@/features/security/auth-runtime";
import { deviceTrustNoticeText, REMEMBER_HINT, trustDaysLabel } from "@/features/security/device-trust-copy";
import {
  declineDeviceTrustOffer,
  deviceTrustOffer,
  exchangeGoogleSession,
  rememberThisDevice,
  type DeviceTrustNotice,
  type DeviceTrustPolicy,
  type GoogleSessionResult,
} from "@/features/security/local-auth";
import {
  clearGoogleReturnTo,
  replaceAfterLogin,
  resolveGoogleReturnTo,
} from "@/features/security/login-navigation";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { EntryStatus, LoginCard } from "./login-card";
import styles from "./login-card.module.css";

type Failure = Extract<GoogleSessionResult, { ok: false }>["reason"];
type Handoff = { result: GoogleSessionResult; apiBaseUrl: string | null };

const messages: Record<Failure, string> = {
  expired: "Час для входу минув. Увійдіть через Google ще раз.",
  forbidden:
    "Цей обліковий запис Google не має доступу до моніторингу. Виберіть інший або зверніться до адміністратора.",
  unavailable: "Не вдалося завершити вхід. Перевірте з’єднання та спробуйте ще раз.",
  disabled: "Вхід через Google тут недоступний.",
  limited: "Забагато спроб входу. Спробуйте ще раз пізніше.",
};

// #2505: back to the page and chart the operator was on. The address is a validated path inside
// this site, taken from the handoff link or kept by this tab across the Google round trip.
function continueAfterLogin(): void {
  const destination = resolveGoogleReturnTo(window.location.search);
  clearGoogleReturnTo();
  replaceAfterLogin(destination);
}

async function startHandoff(signal: AbortSignal): Promise<Handoff> {
  try {
    const runtime = getTelemetryRuntimeConfig();
    if (runtimeAuthProvider() === "local" && runtime.mode === "live") {
      return {
        result: await exchangeGoogleSession(runtime.apiBaseUrl, signal),
        apiBaseUrl: runtime.apiBaseUrl,
      };
    }
  } catch {
    // Configuration details are for the operator, never the sign-in screen.
  }
  return { result: { ok: false, reason: "disabled" }, apiBaseUrl: null };
}

export function GoogleSessionHandoff() {
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  // #2505: Google sign-in has no form, so the choice to remember this browser is offered once,
  // right after the first successful sign-in. It is off unless the operator ticks it.
  const [offer, setOffer] = useState<{ policy: DeviceTrustPolicy; apiBaseUrl: string } | null>(null);
  const [remember, setRemember] = useState(false);
  const [saving, setSaving] = useState(false);
  const [trustNotice, setTrustNotice] = useState<DeviceTrustNotice | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Strict Mode immediately cleans up the first effect. Only the surviving
    // mount should create a session, and a late response must not navigate.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      // Keep the address before anything can send this tab to Google and back.
      resolveGoogleReturnTo(window.location.search);
      const { result, apiBaseUrl } = await startHandoff(controller.signal);
      if (controller.signal.aborted) return;
      if (!result.ok) {
        setFailure(result.reason);
        return;
      }
      const policy = await deviceTrustOffer(apiBaseUrl);
      if (controller.signal.aborted) return;
      if (policy && apiBaseUrl) setOffer({ policy, apiBaseUrl });
      else continueAfterLogin();
    });
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setFailure(null);
    setAttempt((previous) => previous + 1);
  }

  async function proceed() {
    if (!offer || saving) return;
    if (!remember) {
      declineDeviceTrustOffer();
      continueAfterLogin();
      return;
    }
    setSaving(true);
    const notice = await rememberThisDevice(offer.apiBaseUrl).catch(() => "unavailable" as const);
    if (notice) {
      setTrustNotice(notice);
      setSaving(false);
      return;
    }
    continueAfterLogin();
  }

  if (trustNotice) {
    return (
      <LoginCard>
        <h1>Вхід виконано</h1>
        <p role="status" className={styles.intro}>
          {deviceTrustNoticeText(trustNotice)}
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} onClick={continueAfterLogin}>
            Продовжити
          </button>
        </div>
      </LoginCard>
    );
  }

  if (offer) {
    return (
      <LoginCard>
        <h1>Вхід виконано</h1>
        <div className="mt-6 text-left">
          <label className={styles.remember}>
            <input
              type="checkbox"
              checked={remember}
              disabled={saving}
              aria-describedby="remember-device-hint"
              onChange={(event) => setRemember(event.target.checked)}
            />
            <span>
              Запам’ятати цей пристрій на {trustDaysLabel(offer.policy.trustDays)}
              <span id="remember-device-hint" className={styles.hint}>
                {REMEMBER_HINT}
              </span>
            </span>
          </label>
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={saving} onClick={proceed}>
            <span aria-live="polite">{saving ? "Зберігаємо…" : "Продовжити"}</span>
          </button>
        </div>
      </LoginCard>
    );
  }

  return (
    <LoginCard>
      {failure ? (
        <>
          <h1>Вхід через Google</h1>
          <p role="alert" className={styles.intro}>
            {messages[failure]}
          </p>
          <div className={styles.actions}>
            {failure === "expired" || failure === "forbidden" ? (
              <form action="/auth/google/switch" method="post">
                <button type="submit" className={styles.primary}>
                  {failure === "expired" ? "Увійти знову" : "Вибрати інший обліковий запис"}
                </button>
              </form>
            ) : failure === "disabled" ? (
              <a href="/login" className={styles.primary}>
                До сторінки входу
              </a>
            ) : (
              <button type="button" className={styles.primary} onClick={retry}>
                Спробувати ще раз
              </button>
            )}
          </div>
        </>
      ) : (
        <EntryStatus title="Завершуємо вхід…" pending />
      )}
    </LoginCard>
  );
}
