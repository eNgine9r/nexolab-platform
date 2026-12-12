"use client";

import { useEffect, useState } from "react";

import { runtimeAuthProvider } from "@/features/security/auth-runtime";
import { exchangeGoogleSession, type GoogleSessionResult } from "@/features/security/local-auth";
import { replaceAfterLogin } from "@/features/security/login-navigation";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { LoginCard } from "./login-card";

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

  const primaryButton =
    "min-h-12 w-full rounded-xl bg-white px-5 text-sm font-semibold text-[#06142a] hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300";
  return (
    <LoginCard>
      <div className="mt-7 text-center">
        <h1 className="sr-only">Вхід через Google</h1>
        {failure ? (
          <div className="space-y-6">
            <p role="alert" className="text-base leading-6 text-slate-200">
              {messages[failure]}
            </p>
            {failure === "expired" || failure === "forbidden" ? (
              <form action="/auth/google/switch" method="post">
                <button type="submit" className={primaryButton}>
                  {failure === "expired" ? "Увійти знову" : "Вибрати інший обліковий запис"}
                </button>
              </form>
            ) : failure === "disabled" ? (
              <a href="/login" className="inline-flex min-h-12 items-center text-cyan-200 hover:underline">
                До сторінки входу
              </a>
            ) : (
              <button type="button" className={primaryButton} onClick={retry}>
                Спробувати ще раз
              </button>
            )}
          </div>
        ) : (
          <div role="status" className="text-sm text-slate-300">
            <div
              aria-hidden="true"
              className="mx-auto mb-4 h-0.5 w-28 rounded-full bg-cyan-300 motion-safe:animate-pulse"
            />
            Завершуємо вхід…
          </div>
        )}
      </div>
    </LoginCard>
  );
}
