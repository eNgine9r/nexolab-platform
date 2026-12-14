"use client";

import { useEffect, useState } from "react";

import { runtimeAuthProvider } from "@/features/security/auth-runtime";
import { exchangeGoogleSession, type GoogleSessionResult } from "@/features/security/local-auth";
import { replaceAfterLogin } from "@/features/security/login-navigation";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { EntryStatus, LoginCard } from "./login-card";
import styles from "./login-card.module.css";

type Failure = Extract<GoogleSessionResult, { ok: false }>["reason"];

const messages: Record<Failure, string> = {
  expired: "Час для входу минув. Увійдіть через Google ще раз.",
  forbidden:
    "Цей обліковий запис Google не має доступу до моніторингу. Виберіть інший або зверніться до адміністратора.",
  unavailable: "Не вдалося завершити вхід. Перевірте з’єднання та спробуйте ще раз.",
  disabled: "Вхід через Google тут недоступний.",
  limited: "Забагато спроб входу. Спробуйте ще раз пізніше.",
};

async function startHandoff(signal: AbortSignal): Promise<GoogleSessionResult> {
  try {
    const runtime = getTelemetryRuntimeConfig();
    if (runtimeAuthProvider() === "local" && runtime.mode === "live") {
      return exchangeGoogleSession(runtime.apiBaseUrl, signal);
    }
  } catch {
    // Configuration details are for the operator, never the sign-in screen.
  }
  return { ok: false, reason: "disabled" };
}

export function GoogleSessionHandoff() {
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    // Strict Mode immediately cleans up the first effect. Only the surviving
    // mount should create a session, and a late response must not navigate.
    queueMicrotask(async () => {
      if (controller.signal.aborted) return;
      const result = await startHandoff(controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) replaceAfterLogin("/");
      else setFailure(result.reason);
    });
    return () => controller.abort();
  }, [attempt]);

  function retry() {
    setFailure(null);
    setAttempt((previous) => previous + 1);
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
