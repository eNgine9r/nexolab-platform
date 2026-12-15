"use client";

import { useState } from "react";
import { MonitorSmartphone } from "lucide-react";

import { getTelemetryRuntimeConfig } from "@/lib/telemetry/runtime-config";
import { MyDevicesDialog } from "./my-devices-dialog";

function localProvider(): boolean {
  return process.env.NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER?.trim().toLowerCase() === "local";
}

function localApiBaseUrl(): string | null {
  if (!localProvider()) return null;
  try {
    const runtime = getTelemetryRuntimeConfig();
    return runtime.mode === "live" ? runtime.apiBaseUrl : null;
  } catch {
    return null;
  }
}

/** #2505: «Мої пристрої» beside the account actions. Shown only for the local identity provider. */
export function MyDevicesButton({
  organizationId,
  disabled,
  onCurrentEnded,
}: {
  organizationId: string | null;
  disabled?: boolean;
  onCurrentEnded: () => void;
}) {
  const [apiBaseUrl, setApiBaseUrl] = useState<string | null>(null);
  if (!localProvider()) return null;

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setApiBaseUrl(localApiBaseUrl())}
        className="icon-button inline-grid shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-wait disabled:opacity-50 max-lg:min-h-11 max-lg:min-w-11"
        aria-label="Мої пристрої"
        title="Мої пристрої"
        aria-haspopup="dialog"
      >
        <MonitorSmartphone className="size-[17px]" aria-hidden="true" />
      </button>
      {apiBaseUrl ? (
        <MyDevicesDialog
          apiBaseUrl={apiBaseUrl}
          organizationId={organizationId}
          onClose={() => setApiBaseUrl(null)}
          onCurrentEnded={() => {
            setApiBaseUrl(null);
            onCurrentEnded();
          }}
        />
      ) : null}
    </>
  );
}
