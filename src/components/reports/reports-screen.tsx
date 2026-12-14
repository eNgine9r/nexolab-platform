"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { SecurityGate } from "@/components/dashboard/security-gate";
import { LoginCard } from "@/components/security/login-card";
import styles from "@/components/security/login-card.module.css";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { NO_REPORT_SESSION_TARGET, type ReportSessionTarget } from "@/lib/reports/session-navigation";

import { ReportsWorkspace } from "./reports-workspace";

export function ReportsScreen({ target = NO_REPORT_SESSION_TARGET }: { target?: ReportSessionTarget }) {
  const router = useRouter();
  const security = useDashboardSecurity();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  if (security.mode === "demo") {
    return (
      <LoginCard>
        <h1>Звіти доступні лише в робочому режимі</h1>
        <p className={styles.intro}>Підключіться до локальної системи NEXOLAB, щоб переглянути звіти.</p>
      </LoginCard>
    );
  }

  if (
    security.state === "loading" ||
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

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={security}
        open={sidebarOpen}
        activeItem="Звіти"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <Topbar
          title="Звіти"
          onMenuOpen={() => setSidebarOpen(true)}
          showCreateSession={false}
          securitySession={security.session}
          selectedMembership={security.membership}
          onOrganizationChange={security.selectOrganization}
          onSignOut={() => {
            void security.signOut().then(() => router.replace("/login"));
          }}
        />
        <main className="relative overflow-hidden p-3 sm:p-4 xl:p-5 2xl:p-6">
          <div className="pointer-events-none absolute -top-40 -right-24 h-[420px] w-[420px] rounded-full bg-blue-500/[0.07] blur-3xl" />
          <div className="pointer-events-none absolute bottom-0 left-1/4 h-[300px] w-[300px] rounded-full bg-cyan-400/[0.035] blur-3xl" />
          <div className="relative mx-auto max-w-[1800px]">
            <ReportsWorkspace
              key={`${security.membership?.organizationId ?? "reports"}:${JSON.stringify(target)}`}
              target={target}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
