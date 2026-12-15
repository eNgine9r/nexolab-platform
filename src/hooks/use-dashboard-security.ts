"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { isAccountOperationPending } from "@/features/security/account-operations";
import { isConnectionLoss } from "@/features/security/connection-loss";
import { gatewayAsksForSignIn, restartThroughGatewayOnce } from "@/features/security/gateway-sign-in";
import { googleLoginHref } from "@/features/security/login-navigation";
import { clearAllRefrigerationStructuralCaches } from "@/features/refrigeration/refrigeration-structural-cache";
import {
  createRuntimeCredentialProvider,
  runtimeSessionRestoreState,
  signOut as signOutRuntime,
} from "@/features/security/auth-runtime";
import {
  createAuthenticatedFetch,
  getSecurityCredentials,
  GOOGLE_HANDOFF_KEY,
  HttpSecuritySessionClient,
  SECURITY_CREDENTIALS_INVALIDATED_EVENT,
  SECURITY_CREDENTIALS_UPDATED_EVENT,
  SECURITY_SESSION_RECHECK_EVENT,
  SELECTED_ORGANIZATION_KEY,
  setSecurityCredentials,
  type SecurityMembership,
  type SecuritySession,
  type SecuritySessionDiagnostics,
  type SecuritySessionErrorCode,
  type SecuritySessionFailure,
} from "@/features/security/security-session";
import {
  clearAllMonitoringReadModels,
  clearMonitoringReadModelScope,
  invalidateMonitoringReadModel,
  readMonitoringReadModel,
} from "@/lib/monitoring-read-model-cache";
import { isSameOrigin } from "@/lib/runtime/public-endpoints";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";

const SECURITY_SESSION_CACHE_KEY = "security:session";
const SECURITY_SESSION_CACHE = { freshTtlMs: 5_000, staleTtlMs: 5_000, maxEntriesPerScope: 1 } as const;
// #2505: a lost connection is retried without a sign-in form and without erasing what the browser holds.
const CONNECTION_RETRY_MS = 15_000;
// A quick look at another tab is not a return from sleep.
const RESUME_AFTER_HIDDEN_MS = 30_000;

export type DashboardSecurityState = "demo" | "loading" | "ready" | "unauthenticated" | "forbidden" | "error";

export type DashboardSecurityErrorCode =
  | SecuritySessionErrorCode
  | "INVALID_CONFIGURATION"
  | "ORGANIZATION_NOT_AVAILABLE"
  | "SESSION_RESTORE_UNAVAILABLE"
  | "GATEWAY_SIGN_IN_REQUIRED";

export type DashboardSecurityModel = {
  mode: "demo" | "live";
  state: DashboardSecurityState;
  session: SecuritySession | null;
  membership: SecurityMembership | null;
  error: string | null;
  errorCode: DashboardSecurityErrorCode | null;
  diagnostics: SecuritySessionDiagnostics | null;
  selectOrganization: (organizationId: string) => void;
  retry: () => void;
  signOut: () => Promise<void>;
};

type Runtime =
  | {
      mode: "demo";
      apiBaseUrl: null;
      configuredOrganizationId: null;
      error: null;
    }
  | {
      mode: "live";
      apiBaseUrl: string | null;
      configuredOrganizationId: string | null;
      error: string | null;
    };

class SecuritySessionLoadError extends Error {
  readonly failure: SecuritySessionFailure;

  constructor(failure: SecuritySessionFailure) {
    super(failure.message);
    this.name = "SecuritySessionLoadError";
    this.failure = failure;
  }
}

function loadRuntime(): Runtime {
  // The production shell is prerendered without a browser origin. Wait for
  // the browser to resolve its own endpoints before reporting a runtime error.
  if (
    typeof window === "undefined" &&
    process.env.NEXT_PUBLIC_NEXOLAB_DATA_MODE?.trim() === "live" &&
    (isSameOrigin(process.env.NEXT_PUBLIC_NEXOLAB_API_BASE_URL) ||
      isSameOrigin(process.env.NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL))
  ) {
    return { mode: "live", apiBaseUrl: null, configuredOrganizationId: null, error: null };
  }
  try {
    const config = getTelemetryRuntimeConfig();
    if (config.mode === "demo") {
      return {
        mode: "demo",
        apiBaseUrl: null,
        configuredOrganizationId: null,
        error: null,
      };
    }
    return {
      mode: "live",
      apiBaseUrl: config.apiBaseUrl,
      configuredOrganizationId: process.env.NEXT_PUBLIC_NEXOLAB_ORGANIZATION_ID?.trim() || null,
      error: config.apiBaseUrl ? null : "NEXOLAB API URL is required for authenticated dashboard mode.",
    };
  } catch (error) {
    return {
      mode: "live",
      apiBaseUrl: null,
      configuredOrganizationId: null,
      error: error instanceof Error ? error.message : "Invalid dashboard security configuration.",
    };
  }
}

function storedOrganizationId(): string | null {
  try {
    return window.localStorage.getItem(SELECTED_ORGANIZATION_KEY)?.trim() || null;
  } catch {
    return null;
  }
}

function persistOrganizationId(organizationId: string): void {
  try {
    window.localStorage.setItem(SELECTED_ORGANIZATION_KEY, organizationId);
  } catch {
    // Storage is an optimization only; authorization remains server-side.
  }
}

function clearPersistedOrganizationId(): void {
  try {
    window.localStorage.removeItem(SELECTED_ORGANIZATION_KEY);
  } catch {
    // Storage cleanup is best effort; server-side authorization remains authoritative.
  }
}

function startGoogleHandoffOnce(): boolean {
  try {
    // An interrupted handoff can land back on this page. Write and verify
    // the tab marker before navigating, even in restricted browsers.
    const storage = window.sessionStorage;
    if (storage.getItem(GOOGLE_HANDOFF_KEY) !== null) return false;
    storage.setItem(GOOGLE_HANDOFF_KEY, "1");
    if (storage.getItem(GOOGLE_HANDOFF_KEY) !== "1") return false;
    // #2505: come back to the same page and chart, not to the overview.
    const { pathname, search, hash } = window.location;
    window.location.replace(googleLoginHref(`${pathname}${search}${hash}`));
    return true;
  } catch {
    // Without reliable tab storage, offer a user-initiated retry only.
    return false;
  }
}

function finishGoogleHandoff(): void {
  try {
    window.sessionStorage.removeItem(GOOGLE_HANDOFF_KEY);
  } catch {
    // A valid verified session still works without the navigation marker.
  }
}

function requestedOrganizationId(configuredOrganizationId: string | null): string | null {
  return storedOrganizationId() ?? getSecurityCredentials().organizationId ?? configuredOrganizationId;
}

function chooseMembership(
  session: SecuritySession,
  configuredOrganizationId: string | null,
): SecurityMembership | null {
  const requested = requestedOrganizationId(configuredOrganizationId);
  if (requested) {
    return session.memberships.find((item) => item.organizationId === requested) ?? null;
  }
  return session.memberships[0] ?? null;
}

function securitySessionScope(apiBaseUrl: string): string {
  return `security-session:${apiBaseUrl}`;
}

function clearRetainedReadModels(): void {
  clearAllMonitoringReadModels();
  clearAllRefrigerationStructuralCaches();
}

async function loadSecuritySession(client: HttpSecuritySessionClient): Promise<SecuritySession> {
  const result = await client.getSession();
  if (!result.ok) throw new SecuritySessionLoadError(result.error);
  return result.value;
}

export function useDashboardSecurity(): DashboardSecurityModel {
  const [runtime] = useState<Runtime>(loadRuntime);
  const [state, setState] = useState<DashboardSecurityState>(() =>
    runtime.mode === "demo" ? "demo" : runtime.error ? "error" : "loading",
  );
  const [session, setSession] = useState<SecuritySession | null>(null);
  const [membership, setMembership] = useState<SecurityMembership | null>(null);
  const [error, setError] = useState<string | null>(runtime.error);
  const [errorCode, setErrorCode] = useState<DashboardSecurityErrorCode | null>(() =>
    runtime.error ? "INVALID_CONFIGURATION" : null,
  );
  const [diagnostics, setDiagnostics] = useState<SecuritySessionDiagnostics | null>(null);
  const [generation, setGeneration] = useState(0);

  const clearFailure = useCallback(() => {
    setError(null);
    setErrorCode(null);
    setDiagnostics(null);
  }, []);

  // Re-run the check without replacing what is on screen: used when the page returns from the
  // background, from sleep or from a network outage.
  const recheck = useCallback(() => {
    if (runtime.mode === "demo" || !runtime.apiBaseUrl) return;
    invalidateMonitoringReadModel(securitySessionScope(runtime.apiBaseUrl), SECURITY_SESSION_CACHE_KEY);
    setGeneration((value) => value + 1);
  }, [runtime]);

  const retry = useCallback(() => {
    if (runtime.mode === "demo") return;
    if (!runtime.apiBaseUrl) {
      setState("error");
      setError(runtime.error ?? "Authenticated dashboard API is unavailable.");
      setErrorCode("INVALID_CONFIGURATION");
      setDiagnostics(null);
      return;
    }
    invalidateMonitoringReadModel(securitySessionScope(runtime.apiBaseUrl), SECURITY_SESSION_CACHE_KEY);
    setState("loading");
    clearFailure();
    setGeneration((value) => value + 1);
  }, [clearFailure, runtime]);

  useEffect(() => {
    if (runtime.mode === "demo") return;

    const handleCredentialInvalidation = () => {
      clearRetainedReadModels();
      clearPersistedOrganizationId();
      if (runtime.apiBaseUrl) {
        invalidateMonitoringReadModel(securitySessionScope(runtime.apiBaseUrl), SECURITY_SESSION_CACHE_KEY);
      }
      setSecurityCredentials({ accessToken: null, organizationId: null });
      setSession(null);
      setMembership(null);
      clearFailure();
      setState("unauthenticated");
      setGeneration((value) => value + 1);
    };

    const handleCredentialUpdate = () => {
      if (!runtime.apiBaseUrl) return;
      clearMonitoringReadModelScope(securitySessionScope(runtime.apiBaseUrl));
      setState("loading");
      clearFailure();
      setGeneration((value) => value + 1);
    };

    window.addEventListener(SECURITY_CREDENTIALS_INVALIDATED_EVENT, handleCredentialInvalidation);
    window.addEventListener(SECURITY_CREDENTIALS_UPDATED_EVENT, handleCredentialUpdate);
    return () => {
      window.removeEventListener(SECURITY_CREDENTIALS_INVALIDATED_EVENT, handleCredentialInvalidation);
      window.removeEventListener(SECURITY_CREDENTIALS_UPDATED_EVENT, handleCredentialUpdate);
    };
  }, [clearFailure, runtime.apiBaseUrl, runtime.mode]);

  const connectionLost = state === "error" && isConnectionLoss(errorCode, diagnostics?.httpStatus ?? null);

  useEffect(() => {
    if (runtime.mode === "demo" || !runtime.apiBaseUrl) return;

    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const hiddenFor = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      if (connectionLost || hiddenFor >= RESUME_AFTER_HIDDEN_MS) recheck();
    };
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // A page revived from the back-forward cache shows what the previous operator saw. Without
      // credentials in this tab nothing of it stays on screen while access is checked again.
      if (!getSecurityCredentials().accessToken) {
        clearRetainedReadModels();
        setSession(null);
        setMembership(null);
        clearFailure();
        setState("loading");
      }
      recheck();
    };
    const timer = connectionLost
      ? window.setInterval(() => {
          if (document.visibilityState === "visible") recheck();
        }, CONNECTION_RETRY_MS)
      : null;

    window.addEventListener("online", recheck);
    // #2505: a live stream that the server ended asks for the same check.
    window.addEventListener(SECURITY_SESSION_RECHECK_EVENT, recheck);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener("online", recheck);
      window.removeEventListener(SECURITY_SESSION_RECHECK_EVENT, recheck);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [clearFailure, connectionLost, recheck, runtime.apiBaseUrl, runtime.mode]);

  useEffect(() => {
    if (runtime.mode === "demo" || !runtime.apiBaseUrl) return;

    let cancelled = false;
    const credentialProvider = createRuntimeCredentialProvider(
      runtime.apiBaseUrl,
      runtime.configuredOrganizationId,
    );
    const authenticatedFetch = createAuthenticatedFetch(fetch.bind(globalThis), credentialProvider);
    const client = new HttpSecuritySessionClient({
      apiBaseUrl: runtime.apiBaseUrl,
      fetchImpl: authenticatedFetch,
    });

    void readMonitoringReadModel(
      securitySessionScope(runtime.apiBaseUrl),
      SECURITY_SESSION_CACHE_KEY,
      () => loadSecuritySession(client),
      SECURITY_SESSION_CACHE,
    )
      .then(async (nextSession) => {
        if (cancelled) return;
        const selected = chooseMembership(nextSession, runtime.configuredOrganizationId);
        if (!selected) {
          setSession(nextSession);
          setMembership(null);
          setError("Вибрана організація відсутня у перевіреній сесії користувача.");
          setErrorCode("ORGANIZATION_NOT_AVAILABLE");
          setDiagnostics(null);
          setState("forbidden");
          return;
        }

        const credentials = await credentialProvider();
        if (cancelled) return;
        setSecurityCredentials({
          accessToken: credentials.accessToken,
          organizationId: selected.organizationId,
        });
        persistOrganizationId(selected.organizationId);
        finishGoogleHandoff();
        setSession(nextSession);
        setMembership(selected);
        clearFailure();
        setState("ready");
      })
      .catch(async (nextError: unknown) => {
        if (cancelled) return;
        // #2505: what looks like a lost connection may be the entry gateway asking for its own
        // sign-in. One load of the same address lets it do so and return to this page and chart.
        const failure = nextError instanceof SecuritySessionLoadError ? nextError.failure : null;
        const unanswered =
          !failure ||
          isConnectionLoss(failure.code, failure.diagnostics?.httpStatus ?? null) ||
          ((failure.code === "GOOGLE_SIGN_IN_REQUIRED" || failure.code === "AUTHENTICATION_REQUIRED") &&
            runtimeSessionRestoreState() === "offline");
        if (unanswered && (await gatewayAsksForSignIn(runtime.apiBaseUrl))) {
          if (cancelled) return;
          setSession(null);
          setMembership(null);
          if (restartThroughGatewayOnce()) {
            setState("loading");
            return;
          }
          setError("Сеанс входу завершився.");
          setErrorCode("GATEWAY_SIGN_IN_REQUIRED");
          setDiagnostics(null);
          setState("unauthenticated");
          return;
        }
        if (cancelled) return;
        if (nextError instanceof SecuritySessionLoadError) {
          setSession(null);
          setMembership(null);
          const googleRequired = nextError.failure.code === "GOOGLE_SIGN_IN_REQUIRED";
          const signInRequired = googleRequired || nextError.failure.code === "AUTHENTICATION_REQUIRED";
          // A remembered browser that could not reach the server, or whose account has lost its
          // rights, is not asked to sign in: the first is retried, the second is a denial.
          const restore = signInRequired ? runtimeSessionRestoreState() : "idle";
          if (restore === "offline") {
            setError("Немає зв’язку із сервером моніторингу.");
            setErrorCode("SESSION_RESTORE_UNAVAILABLE");
            setDiagnostics(nextError.failure.diagnostics);
            setState("error");
            return;
          }
          if (restore === "forbidden") {
            setError("Цей обліковий запис не має доступу до моніторингу.");
            setErrorCode("ACCESS_DENIED");
            setDiagnostics(nextError.failure.diagnostics);
            setState("forbidden");
            return;
          }
          if (googleRequired && startGoogleHandoffOnce()) {
            setState("loading");
            return;
          }
          setError(nextError.failure.message);
          setErrorCode(nextError.failure.code);
          setDiagnostics(nextError.failure.diagnostics);
          setState(
            googleRequired || nextError.failure.code === "AUTHENTICATION_REQUIRED"
              ? "unauthenticated"
              : nextError.failure.code === "ACCESS_DENIED"
                ? "forbidden"
                : "error",
          );
          return;
        }
        setSession(null);
        setMembership(null);
        setError(nextError instanceof Error ? nextError.message : "Не вдалося перевірити захищену сесію.");
        setErrorCode("SESSION_API_ERROR");
        setDiagnostics(null);
        setState("error");
      });

    return () => {
      cancelled = true;
    };
  }, [clearFailure, generation, runtime]);

  const selectOrganization = useCallback(
    (organizationId: string) => {
      if (isAccountOperationPending() || !session) return;
      const selected = session.memberships.find((item) => item.organizationId === organizationId);
      if (!selected) {
        setError("Вибрана організація відсутня у перевіреній сесії користувача.");
        setErrorCode("ORGANIZATION_NOT_AVAILABLE");
        setDiagnostics(null);
        setState("forbidden");
        return;
      }
      clearRetainedReadModels();
      const credentials = getSecurityCredentials();
      setSecurityCredentials({
        accessToken: credentials.accessToken,
        organizationId: selected.organizationId,
      });
      persistOrganizationId(selected.organizationId);
      setMembership(selected);
      clearFailure();
      setState("ready");
    },
    [clearFailure, session],
  );

  const signOut = useCallback(async () => {
    if (isAccountOperationPending()) throw new Error("Дочекайтеся завершення операції з випробуванням.");
    clearRetainedReadModels();
    await signOutRuntime(runtime.apiBaseUrl);
    clearPersistedOrganizationId();
    setSecurityCredentials({ accessToken: null, organizationId: null });
    setSession(null);
    setMembership(null);
    clearFailure();
    setState(runtime.mode === "demo" ? "demo" : "unauthenticated");
  }, [clearFailure, runtime.apiBaseUrl, runtime.mode]);

  return useMemo(
    () => ({
      mode: runtime.mode,
      state,
      session,
      membership,
      error,
      errorCode,
      diagnostics,
      selectOrganization,
      retry,
      signOut,
    }),
    [
      diagnostics,
      error,
      errorCode,
      membership,
      retry,
      runtime.mode,
      selectOrganization,
      session,
      signOut,
      state,
    ],
  );
}
