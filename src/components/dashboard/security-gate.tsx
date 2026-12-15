"use client";

import { LogIn, RotateCcw } from "lucide-react";

import { EntryStatus, LoginCard } from "@/components/security/login-card";
import styles from "@/components/security/login-card.module.css";
import { GoogleReturnLink, LoginReturnLink } from "@/components/security/login-return-link";
import type { SecuritySessionDiagnostics } from "@/features/security/security-session";
import { isConnectionLoss } from "@/features/security/connection-loss";
import { restartThroughGateway } from "@/features/security/gateway-sign-in";
import type { DashboardSecurityErrorCode } from "@/hooks/use-dashboard-security";

type SecurityGateState = "loading" | "unauthenticated" | "forbidden" | "error" | "signout-error";

type SecurityGateProps = {
  state: SecurityGateState;
  error: string | null;
  errorCode: DashboardSecurityErrorCode | null;
  diagnostics: SecuritySessionDiagnostics | null;
  onRetry: () => void;
};

function gateCopy(
  state: SecurityGateState,
  code: DashboardSecurityErrorCode | null,
  connectionLost: boolean,
) {
  if (state === "signout-error")
    return { title: "Не вдалося завершити вихід. Повторіть спробу.", detail: null };
  if (state === "loading") return { title: "Перевіряємо доступ", detail: null };
  if (state === "unauthenticated" && code === "GATEWAY_SIGN_IN_REQUIRED") {
    // #2505: the entry gateway has ended its own sign-in. The page comes back to this address.
    return {
      title: "Сеанс входу завершився",
      detail: "Підтвердьте вхід, щоб повернутися до цієї сторінки.",
    };
  }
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
  if (connectionLost) {
    // #2505: no answer is not a reason to sign in again, and the page retries by itself.
    return {
      title: "Немає зв’язку",
      detail:
        "Перевірте мережу лабораторії або інтернет. Спроба повториться автоматично, щойно зв’язок відновиться.",
    };
  }
  return {
    title: "Не вдалося перевірити доступ",
    detail: "Перевірте з’єднання з мережею лабораторії або інтернетом і спробуйте ще раз.",
  };
}

// Never put server text, hostnames or technical diagnostics on the entry screen.
export function SecurityGate({ state, errorCode, diagnostics, onRetry }: SecurityGateProps) {
  const connectionLost = state === "error" && isConnectionLoss(errorCode, diagnostics?.httpStatus ?? null);
  const { title, detail } = gateCopy(state, errorCode, connectionLost);
  const loading = state === "loading";
  const canSignIn = state === "unauthenticated" || state === "forbidden";

  return (
    <LoginCard>
      <EntryStatus title={title} pending={loading} detail={detail} />
      {!loading && (
        <div className={styles.actions}>
          {canSignIn &&
            (errorCode === "GATEWAY_SIGN_IN_REQUIRED" ? (
              <button type="button" onClick={restartThroughGateway} className={styles.primary}>
                <LogIn aria-hidden="true" className="size-5" />
                Продовжити
              </button>
            ) : errorCode === "GOOGLE_SIGN_IN_REQUIRED" ? (
              <GoogleReturnLink className={styles.primary}>
                <GoogleMark />
                Продовжити з Google
              </GoogleReturnLink>
            ) : (
              <LoginReturnLink className={styles.primary}>
                <LogIn aria-hidden="true" className="size-5" />
                {state === "forbidden" ? "Змінити обліковий запис" : "Увійти"}
              </LoginReturnLink>
            ))}
          <button type="button" onClick={onRetry} className={canSignIn ? styles.secondary : styles.primary}>
            <RotateCcw aria-hidden="true" className="size-4" />
            {connectionLost ? "Спробувати ще раз" : "Повторити перевірку"}
          </button>
        </div>
      )}
    </LoginCard>
  );
}

function GoogleMark() {
  return (
    <svg className="size-[21px] shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.37 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59A14.4 14.4 0 0 1 9.77 24c0-1.6.28-3.15.76-4.59l-7.98-6.19A23.99 23.99 0 0 0 0 24c0 3.88.93 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.46-4.92 2.31-8.16 2.31-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
