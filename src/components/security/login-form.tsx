"use client";

import { type FormEvent, useState } from "react";
import { Eye, EyeOff, LoaderCircle } from "lucide-react";

import { signInWithPassword } from "@/features/security/auth-runtime";
import { replaceAfterLogin, safeLocalReturnTo } from "@/features/security/login-navigation";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { LoginCard } from "./login-card";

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

export function LoginForm({ returnTo = "/" }: { returnTo?: string }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setPasswordVisible(false);
    setError(null);
    try {
      const runtime = getTelemetryRuntimeConfig();
      const apiBaseUrl = runtime.mode === "live" ? runtime.apiBaseUrl : null;
      const result = await signInWithPassword(apiBaseUrl, identifier, password);
      if (result.ok) {
        replaceAfterLogin(safeLocalReturnTo(returnTo));
        return;
      }
      setError(loginFailure("status" in result ? result.status : null));
    } catch {
      setError(loginFailure(null));
    }
    setSubmitting(false);
  }

  return (
    <LoginCard>
      <h1 className="mt-7 text-center text-2xl font-semibold tracking-tight text-white">Вхід оператора</h1>
      <form className="mt-6 space-y-5" onSubmit={submit}>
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
            className="min-h-12 w-full rounded-xl border border-slate-600 bg-[#06142a] px-3 text-white outline-none focus:border-cyan-300"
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
              className="min-h-12 w-full rounded-xl border border-slate-600 bg-[#06142a] pr-12 pl-3 text-white outline-none focus:border-cyan-300"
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
        {error ? (
          <p role="alert" className="text-sm text-rose-200">
            {error}
          </p>
        ) : null}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-white px-4 font-semibold text-[#06142a] hover:bg-cyan-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-60"
        >
          {submitting ? (
            <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" />
          ) : null}
          {submitting ? "Перевірка…" : "Увійти"}
        </button>
      </form>
    </LoginCard>
  );
}
