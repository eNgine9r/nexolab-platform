"use client";

import { useEffect, useState } from "react";

import { TEMPERATURE_REGISTRY_URL } from "@/features/acquisition/temperature-monitoring";
import { retiredChannelKeys } from "@/features/live-dashboards/retired-channels";
import { createRuntimeCredentialProvider } from "@/features/security/auth-runtime";
import { createAuthenticatedFetch } from "@/features/security/security-session";
import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";

const EMPTY: ReadonlySet<string> = new Set();

async function readRetiredChannels(organizationId: string, signal: AbortSignal) {
  const config = getTelemetryRuntimeConfig();
  if (config.mode !== "live" || !config.apiBaseUrl) return EMPTY;
  const credentials = await createRuntimeCredentialProvider(config.apiBaseUrl, organizationId)();
  if (signal.aborted || credentials.organizationId !== organizationId) return EMPTY;
  const authenticated = createAuthenticatedFetch(fetch.bind(globalThis), () => credentials);
  const get = async (path: string) => {
    const response = await authenticated(path, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Registry unavailable");
    return response.json();
  };
  const [registry, configuration] = await Promise.all([
    get(TEMPERATURE_REGISTRY_URL),
    get("/api/device-agent/xjp60d"),
  ]);
  return retiredChannelKeys(registry, configuration);
}

export function useRetiredDashboardChannels(organizationId: string | null) {
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<{
    organizationId: string;
    request: number;
    keys: ReadonlySet<string>;
  }>();
  useEffect(() => {
    if (!organizationId) return;
    const controller = new AbortController();
    const finish = (keys: ReadonlySet<string>) => {
      if (controller.signal.aborted) return;
      clearTimeout(timer);
      controller.abort();
      setResult({ organizationId, request, keys });
    };
    const timer = setTimeout(() => finish(EMPTY), 5000);
    void readRetiredChannels(organizationId, controller.signal).then(finish, () => finish(EMPTY));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [organizationId, request]);

  return {
    keys: !organizationId
      ? EMPTY
      : result?.organizationId === organizationId && result.request === request
        ? result.keys
        : null,
    retry: () => setRequest((value) => value + 1),
  };
}
