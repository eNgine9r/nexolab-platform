"use client";

import { type FormEvent, useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

import { signInWithPassword } from "@/features/security/auth-runtime";
import {
  deviceTrustNoticeText,
  INSECURE_ADDRESS_HINT,
  REMEMBER_HINT,
  SIGN_OUT_UNCONFIRMED,
  trustDaysLabel,
} from "@/features/security/device-trust-copy";
import {
  deviceTrustSupported,
  isSignOutUnconfirmed,
  loadDeviceTrustPolicy,
  settlePendingSignOut,
  type DeviceTrustNotice,
  type DeviceTrustPolicy,
} from "@/features/security/local-auth";
import { replaceAfterLogin, safeLocalReturnTo } from "@/features/security/login-navigation";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { LoginCard } from "./login-card";
import styles from "./login-card.module.css";
import { SignalLoader } from "./signal-loader";

function loginFailure(status: number | null) {
  switch (status) {
    case 401:
    case 422:
      return "Перевірте логін і пароль.";
    case 403:
      return "Цей обліковий запис не має доступу до моніторингу. Зверніться до адміністратора.";
    case 429:
      return "Забагато спроб входу. Спробуйте ще раз пізніше.";
    default:
      return "Не вдалося увійти. Спробуйте ще раз.";
  }
}

function localApiBaseUrl(): string | null {
  if (process.env.NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER?.trim().toLowerCase() !== "local") return null;
  try {
    const runtime = getTelemetryRuntimeConfig();
    return runtime.mode === "live" ? runtime.apiBaseUrl : null;
  } catch {
    return null;
  }
}

type RememberChoice = { policy: DeviceTrustPolicy; supported: boolean };

export function LoginForm({ returnTo = "/" }: { returnTo?: string }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // #2505: off by default and offered only when the server policy allows it.
  const [remember, setRemember] = useState(false);
  const [choice, setChoice] = useState<RememberChoice | null>(null);
  const [signOutUnconfirmed, setSignOutUnconfirmed] = useState(false);
  const [trustNotice, setTrustNotice] = useState<DeviceTrustNotice | null>(null);

  useEffect(() => {
    const apiBaseUrl = localApiBaseUrl();
    if (!apiBaseUrl) return;
    const controller = new AbortController();
    // The address is known only in the browser, after hydration.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      if (isSignOutUnconfirmed()) {
        setSignOutUnconfirmed(true);
        void settlePendingSignOut(apiBaseUrl).then((settled) => {
          if (settled && !controller.signal.aborted) setSignOutUnconfirmed(false);
        });
      }
      const policy = await loadDeviceTrustPolicy(apiBaseUrl, controller.signal);
      if (controller.signal.aborted || !policy?.enabled) return;
      setChoice({ policy, supported: deviceTrustSupported(apiBaseUrl) });
    });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setPasswordVisible(false);
    setError(null);
    try {
      const runtime = getTelemetryRuntimeConfig();
      const apiBaseUrl = runtime.mode === "live" ? runtime.apiBaseUrl : null;
      const result =
        remember && choice?.supported
          ? await signInWithPassword(apiBaseUrl, identifier, password, { rememberDevice: true })
          : await signInWithPassword(apiBaseUrl, identifier, password);
      if (result.ok) {
        const notice = "deviceTrustNotice" in result ? (result.deviceTrustNotice ?? null) : null;
        if (notice) {
          // Signed in, but not remembered: say why once, then continue on the operator's action.
          setTrustNotice(notice);
          setSubmitting(false);
          return;
        }
        replaceAfterLogin(safeLocalReturnTo(returnTo));
        return;
      }
      setError(loginFailure("status" in result ? result.status : null));
    } catch {
      setError(loginFailure(null));
    }
    setSubmitting(false);
  }

  if (trustNotice) {
    return (
      <LoginCard>
        <h1>Вхід виконано</h1>
        <p role="status" className={styles.intro}>
          {deviceTrustNoticeText(trustNotice)}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            onClick={() => replaceAfterLogin(safeLocalReturnTo(returnTo))}
          >
            Продовжити
          </button>
        </div>
      </LoginCard>
    );
  }

  return (
    <LoginCard>
      <h1>Вхід оператора</h1>
      <form className="mt-6 space-y-5 text-left" onSubmit={submit}>
        {signOutUnconfirmed ? (
          <p role="status" className={styles.notice}>
            {SIGN_OUT_UNCONFIRMED}
          </p>
        ) : null}
        <label className="block">
          <span className="mb-2 block text-sm text-slate-200">Логін або email</span>
          <input
            type="text"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
        </label>
        <div>
          <label htmlFor="operator-password" className="mb-2 block text-sm text-slate-200">
            Пароль
          </label>
          <div className="relative">
            <input
              id="operator-password"
              type={passwordVisible ? "text" : "password"}
              autoComplete="current-password"
              required
              minLength={8}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button
              type="button"
              aria-label={passwordVisible ? "Приховати пароль" : "Показати пароль"}
              aria-controls="operator-password"
              aria-pressed={passwordVisible}
              disabled={submitting}
              onClick={() => setPasswordVisible((visible) => !visible)}
              className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-xl text-slate-300 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300 disabled:opacity-50"
            >
              {passwordVisible ? (
                <EyeOff aria-hidden="true" className="size-5" />
              ) : (
                <Eye aria-hidden="true" className="size-5" />
              )}
            </button>
          </div>
        </div>
        {choice ? (
          <label className={styles.remember}>
            <input
              type="checkbox"
              checked={remember && choice.supported}
              disabled={submitting || !choice.supported}
              aria-describedby="remember-device-hint"
              onChange={(event) => setRemember(event.target.checked)}
            />
            <span>
              Запам’ятати цей пристрій на {trustDaysLabel(choice.policy.trustDays)}
              <span id="remember-device-hint" className={styles.hint}>
                {choice.supported ? REMEMBER_HINT : INSECURE_ADDRESS_HINT}
              </span>
            </span>
          </label>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-rose-200">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={submitting} className={styles.primary}>
          {submitting && <SignalLoader compact />}
          <span aria-live="polite">{submitting ? "Перевірка…" : "Увійти"}</span>
        </button>
      </form>
    </LoginCard>
  );
}
