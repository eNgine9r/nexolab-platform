"use client";

import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Bot } from "lucide-react";

import { launcherHiddenOn } from "@/features/assistant/context/page-context";
import { assistantEnabled, canUseAssistant } from "@/features/assistant/client/assistant-availability";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";

import type { AssistantPanelProps } from "./assistant-panel";

/** The panel and its dialogue load only when the operator opens it. */
const AssistantPanel = lazy(() =>
  import("./assistant-panel").then((module) => ({ default: module.AssistantPanel })),
);

export const ASSISTANT_PANEL_ID = "nexolab-assistant-panel";

/**
 * #2441 (AI UX): the «AI Асистент» launcher of every authorised page. It is not shown on the sign-in pages, the public
 * Telegram report or the full assistant page; not while the build switch is off; not in demo mode; and not to a user
 * without the assistant's read permissions. Opening it reads nothing: the panel asks the API only when a question is
 * sent.
 */
export function AssistantLauncher(props: Pick<AssistantPanelProps, "createRunner" | "credentialProvider">) {
  const pathname = usePathname() ?? "/";
  if (!assistantEnabled() || launcherHiddenOn(pathname)) return null;
  return <AssistantLauncherGate {...props} />;
}

function AssistantLauncherGate(props: Pick<AssistantPanelProps, "createRunner" | "credentialProvider">) {
  const security = useDashboardSecurity();
  const [open, setOpen] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    // focus goes back to where the operator opened the panel
    launcher.current?.focus();
  }, []);

  if (security.mode !== "live") return null;
  // a token refreshed in another tab revalidates the same session; the panel stays as it is
  const revalidating = security.state === "loading" && Boolean(security.session && security.membership);
  if (security.state !== "ready" && !revalidating) return null;
  if (!canUseAssistant(security.membership?.permissions)) return null;
  // one dialogue per user and organization: a change of either starts afresh
  const scopeKey = `${security.session?.identity.id ?? "user"}:${security.membership?.organizationId ?? "org"}`;

  return (
    <>
      {/* always mounted, so closing the panel can return focus to it */}
      <button
        ref={launcher}
        type="button"
        className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 inline-flex items-center gap-2 rounded-full border border-cyan-300/30 bg-[#0b2340]/95 px-3 py-2 text-sm font-medium text-cyan-50 shadow-lg shadow-black/40 hover:bg-[#10305a] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300"
        aria-controls={ASSISTANT_PANEL_ID}
        aria-expanded={open}
        aria-label="Відкрити AI Асистента для цієї сторінки"
        data-testid="assistant-launcher"
        onClick={() => setOpen((current) => !current)}
      >
        <Bot className="h-4 w-4" aria-hidden="true" />
        <span className="max-sm:sr-only">AI Асистент</span>
      </button>
      {open ? (
        <Suspense
          fallback={
            <p
              role="status"
              className="fixed right-4 bottom-4 z-50 rounded-xl bg-[#0b2340] px-3 py-2 text-sm text-slate-200"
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
            onClose={close}
            {...props}
          />
        </Suspense>
      ) : null}
    </>
  );
}
