"use client";

import { lazy, Suspense } from "react";
import { usePathname } from "next/navigation";
import { Bot } from "lucide-react";

import { assistantEnabled, canUseAssistant } from "@/features/assistant/client/assistant-availability";
import {
  closeAssistantPanel,
  toggleAssistantPanel,
  useAssistantPanelOpen,
} from "@/features/assistant/context/assistant-panel-store";
import { launcherHiddenOn } from "@/features/assistant/context/page-context";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";

import type { AssistantPanelProps } from "./assistant-panel";

/** The panel and its dialogue load only when the operator opens it. */
const AssistantPanel = lazy(() =>
  import("./assistant-panel").then((module) => ({ default: module.AssistantPanel })),
);

export const ASSISTANT_PANEL_ID = "nexolab-assistant-panel";

type RuntimeOverrides = Pick<AssistantPanelProps, "createRunner" | "credentialProvider">;

/**
 * Whether this user may use the assistant on this route: the build switch is on, the route is not a sign-in, public or
 * the full assistant page, the session is live and signed in, and the membership grants `dashboard.read` and
 * `telemetry.read`. Demo mode never shows it.
 */
function useAssistantHere() {
  const pathname = usePathname() ?? "/";
  const security = useDashboardSecurity();
  const switchedOn = assistantEnabled() && !launcherHiddenOn(pathname);
  // a token refreshed in another tab revalidates the same session; the assistant stays as it is
  const revalidating = security.state === "loading" && Boolean(security.session && security.membership);
  const signedIn = security.mode === "live" && (security.state === "ready" || revalidating);
  const allowed = switchedOn && signedIn && canUseAssistant(security.membership?.permissions);
  return { allowed, security };
}

/**
 * #2441 (AI UX): the «AI Асистент» button of the shared top bar. It sits with the page's own header actions, so it
 * never covers a control of the page (a floating corner button covered the Overview's save bar). Opening reads nothing.
 */
export function AssistantLauncherButton() {
  // the build switch is fixed for the life of the page: off means no hook, no session read, nothing rendered
  if (!assistantEnabled()) return null;
  return <LauncherButton />;
}

function LauncherButton() {
  const { allowed } = useAssistantHere();
  const open = useAssistantPanelOpen();
  if (!allowed) return null;
  return (
    <button
      type="button"
      className="icon-button inline-flex shrink-0 items-center justify-center gap-1.5 px-2.5 whitespace-nowrap max-lg:min-h-11 max-lg:min-w-11 xl:min-w-max"
      aria-controls={ASSISTANT_PANEL_ID}
      aria-expanded={open}
      aria-label="Відкрити AI Асистента для цієї сторінки"
      title="AI Асистент"
      data-testid="assistant-launcher"
      onClick={(event) => toggleAssistantPanel(event.currentTarget)}
    >
      <Bot className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
      <span className="text-xs font-medium max-xl:sr-only">AI Асистент</span>
    </button>
  );
}

/**
 * #2441 (AI UX): the panel of every authorised page, mounted once in the root layout and opened by the top bar's
 * button. Its dialogue belongs to one user and organization: a change of either starts afresh.
 */
export function AssistantPanelHost(props: RuntimeOverrides) {
  if (!assistantEnabled()) return null;
  return <PanelHost {...props} />;
}

function PanelHost(props: RuntimeOverrides) {
  const { allowed, security } = useAssistantHere();
  const open = useAssistantPanelOpen();
  if (!allowed || !open) return null;
  const scopeKey = `${security.session?.identity.id ?? "user"}:${security.membership?.organizationId ?? "org"}`;
  return (
    <Suspense
      fallback={
        <p
          role="status"
          className="fixed top-4 right-4 z-50 rounded-xl bg-[#0b2340] px-3 py-2 text-sm text-slate-200"
        >
          Відкриваю асистента…
        </p>
      }
    >
      <AssistantPanel
        key={scopeKey}
        id={ASSISTANT_PANEL_ID}
        organizationId={security.membership?.organizationId ?? null}
        permissions={security.membership?.permissions ?? []}
        onClose={closeAssistantPanel}
        {...props}
      />
    </Suspense>
  );
}
