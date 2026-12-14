"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AlertTriangle, LogIn } from "lucide-react";

import { LoginReturnLink } from "@/components/security/login-return-link";
import { SecurityGate } from "@/components/dashboard/security-gate";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import type {
  CredentialProviderFactory,
  ToolRunnerFactory,
} from "@/features/assistant/client/use-assistant-dialogue";
import { assistantEnabled, canUseAssistant } from "@/features/assistant/client/assistant-availability";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";

import { AssistantWorkspace } from "./assistant-workspace";

export { ASSISTANT_PERMISSIONS } from "@/features/assistant/client/assistant-availability";

/**
 * #2284 (AI-07): the «AI Асистент» page. Read-only: the assistant answers from NEXOLAB data with the user's own
 * credentials, and the API re-checks permissions on every read. Demo mode shows no assistant, so demo data is never
 * presented as an answer about real equipment.
 */
export function AssistantScreen({
  initialEquipmentId = null,
  createRunner,
  credentialProvider,
  runtimeFetch,
}: {
  initialEquipmentId?: string | null;
  /** Tests replace the tool runner; the page uses the read-only tools. */
  createRunner?: ToolRunnerFactory;
  /** Tests replace the credential provider; the page uses the runtime one. */
  credentialProvider?: CredentialProviderFactory;
  /** #2442: tests replace the same-origin fetch of the local model's routes. */
  runtimeFetch?: typeof fetch;
}) {
  const router = useRouter();
  const security = useDashboardSecurity();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // #2288: off unless the build turns it on; nothing is read while it is off
  if (!assistantEnabled()) {
    return (
      <AssistantGate
        title="AI Асистент вимкнено на цій установці"
        message="Асистента вмикає окрема збірка інтерфейсу після погодження власника. Моніторинг, графіки та звіти працюють як зазвичай."
      />
    );
  }

  if (security.mode === "demo") {
    return (
      <AssistantGate
        title="AI Асистент доступний лише після входу в локальну систему"
        message="Асистент відповідає лише за реальними даними NEXOLAB і не працює з демонстраційними значеннями."
      />
    );
  }

  // #2284 review: a token refreshed in another tab revalidates the same session (state «loading» with the session and
  // membership kept); the dialogue stays mounted. A new identity or organization changes the key and starts afresh, and
  // a failed revalidation shows the gate.
  const revalidating = security.state === "loading" && Boolean(security.session && security.membership);
  if (
    (security.state === "loading" && !revalidating) ||
    security.state === "unauthenticated" ||
    security.state === "forbidden" ||
    security.state === "error"
  ) {
    return (
      <SecurityGate
        state={security.state}
        error={security.error}
        errorCode={security.errorCode}
        diagnostics={security.diagnostics}
        onRetry={security.retry}
      />
    );
  }

  const permissions = security.membership?.permissions ?? [];
  if (!canUseAssistant(permissions)) {
    return (
      <AssistantGate
        title="Немає доступу до AI Асистента"
        message="Асистент читає обладнання й телеметрію з вашим доступом. Ваш доступ в організації не включає перегляд обладнання чи телеметрії, тому запити не виконуються."
      />
    );
  }

  // one dialogue per user and organization: a change of either starts afresh
  const scopeKey = `${security.session?.identity.id ?? "user"}:${security.membership?.organizationId ?? "org"}`;

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={security}
        open={sidebarOpen}
        activeItem="AI Асистент"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <Topbar
          title="AI Асистент"
          onMenuOpen={() => setSidebarOpen(true)}
          showCreateSession={false}
          securitySession={security.session}
          selectedMembership={security.membership}
          onOrganizationChange={security.selectOrganization}
          onSignOut={() => {
            void security.signOut().then(() => router.replace("/login"));
          }}
        />
        <main className="relative p-3 sm:p-4 xl:p-5 2xl:p-6">
          <AssistantWorkspace
            key={scopeKey}
            permissions={permissions}
            organizationId={security.membership?.organizationId ?? null}
            initialEquipmentId={initialEquipmentId}
            createRunner={createRunner}
            credentialProvider={credentialProvider}
            runtimeFetch={runtimeFetch}
          />
        </main>
      </div>
    </div>
  );
}

function AssistantGate({ title, message }: { title: string; message: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#06142a] p-4 text-slate-100">
      <section className="w-full max-w-lg rounded-3xl border border-amber-300/15 bg-[#091a31]/95 p-6">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-1 h-6 w-6 shrink-0 text-amber-300" aria-hidden="true" />
          <div>
            <p className="text-xs tracking-[0.2em] text-amber-300 uppercase">AI Асистент</p>
            <h1 className="mt-1 text-xl font-semibold text-white">{title}</h1>
          </div>
        </div>
        <p className="mt-5 text-sm leading-6 text-slate-400">{message}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-200 hover:border-cyan-300/30"
          >
            До огляду
          </Link>
          <LoginReturnLink className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-400">
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Змінити користувача
          </LoginReturnLink>
        </div>
      </section>
    </main>
  );
}
