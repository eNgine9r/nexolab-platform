"use client";

import { LoaderCircle, LockKeyhole, LogIn, RotateCcw, WifiOff } from "lucide-react";

import { LoginReturnLink } from "@/components/security/login-return-link";
import type { SecuritySessionDiagnostics } from "@/features/security/security-session";
import type { DashboardSecurityErrorCode } from "@/hooks/use-dashboard-security";

type SecurityGateState = "loading" | "unauthenticated" | "forbidden" | "error" | "signout-error";

type SecurityGateProps = {
  state: SecurityGateState;
  error: string | null;
  errorCode: DashboardSecurityErrorCode | null;
  diagnostics: SecuritySessionDiagnostics | null;
  onRetry: () => void;
};

function gateCopy(state: SecurityGateState, code: DashboardSecurityErrorCode | null) {
  if (state === "signout-error")
    return { title: "Не вдалося завершити вихід. Повторіть спробу.", detail: null };
  if (state === "loading") return { title: "Перевіряємо доступ", detail: null };
  if (state === "unauthenticated") {
    return {
      title: "Потрібен вхід до системи",
      detail:
        code === "GOOGLE_SIGN_IN_REQUIRED"
          ? "Щоб відкрити моніторинг, завершіть вхід через Google."
          : "Увійдіть, щоб відкрити моніторинг лабораторії.",
    };
  }
  if (state === "forbidden") {
    return {
      title: "Доступ обмежено",
      detail:
        code === "ORGANIZATION_NOT_AVAILABLE"
          ? "Вибрана лабораторія недоступна для цього облікового запису. Зверніться до адміністратора."
          : "Цей обліковий запис не має доступу до сторінки. Увійдіть з іншим обліковим записом або зверніться до адміністратора.",
    };
  }
  if (code === "SESSION_MIXED_CONTENT" || code === "INVALID_CONFIGURATION") {
    return {
      title: "Не вдалося відкрити моніторинг",
      detail: "Перевірте адресу сторінки. Якщо вона правильна, зверніться до адміністратора.",
    };
  }
  return {
    title: "Не вдалося перевірити доступ",
    detail: "Перевірте з’єднання з мережею лабораторії або інтернетом і спробуйте ще раз.",
  };
}

const primaryAction =
  "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white transition hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300";

// Never put server text, hostnames or technical diagnostics on the entry screen.
export function SecurityGate({ state, errorCode, onRetry }: SecurityGateProps) {
  const { title, detail } = gateCopy(state, errorCode);
  const loading = state === "loading";
  const canSignIn = state === "unauthenticated" || state === "forbidden";
  const Icon = loading ? LoaderCircle : canSignIn ? LockKeyhole : WifiOff;

  return (
    <main className="grid min-h-dvh place-items-center bg-[#06142a] p-5 text-center text-slate-100">
      <section aria-live="polite" className="w-full max-w-sm">
        <p className="text-xl font-semibold tracking-[0.24em] text-white">NEXOLAB</p>
        <div className="mx-auto mt-8 grid size-12 place-items-center rounded-2xl bg-cyan-400/10 text-cyan-200">
          <Icon aria-hidden="true" className={loading ? "size-6 motion-safe:animate-spin" : "size-6"} />
        </div>
        <h1 className="mt-4 text-xl font-semibold">{title}</h1>
        {detail && <p className="mt-2 text-sm leading-6 text-slate-300">{detail}</p>}
        {!loading && (
          <div className="mt-6 space-y-2">
            {canSignIn &&
              (errorCode === "GOOGLE_SIGN_IN_REQUIRED" ? (
                <a href="/login/google" className={primaryAction}>
                  Продовжити з Google
                </a>
              ) : (
                <LoginReturnLink className={primaryAction}>
                  <LogIn aria-hidden="true" className="size-4" />
                  {state === "forbidden" ? "Змінити обліковий запис" : "Увійти"}
                </LoginReturnLink>
              ))}
            <button
              type="button"
              onClick={onRetry}
              className={
                canSignIn
                  ? "inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm text-cyan-200 hover:underline focus-visible:outline-2 focus-visible:outline-cyan-300"
                  : primaryAction
              }
            >
              <RotateCcw aria-hidden="true" className="size-4" />
              Повторити перевірку
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
