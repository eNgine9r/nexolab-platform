"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Boxes, RotateCcw } from "lucide-react";

import { SecurityGate } from "@/components/dashboard/security-gate";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import { EquipmentLayoutsCatalog } from "@/components/equipment-layouts/equipment-layouts-catalog";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";
import { useEquipmentLayoutsCatalog } from "@/hooks/use-equipment-layouts-catalog";
import { hasPermission } from "@/features/security/security-session";

function EquipmentLayoutsModeGate({
  title,
  message,
  retry,
}: {
  title: string;
  message: string;
  retry?: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#06142a] p-4 text-slate-100">
      <section className="w-full max-w-lg rounded-3xl border border-cyan-400/15 bg-[#091a31]/95 p-6 shadow-2xl shadow-black/30">
        <div className="flex items-start gap-3">
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-cyan-300/20 bg-cyan-400/10">
            <Boxes className="h-6 w-6 text-cyan-300" />
          </div>
          <div>
            <p className="text-xs tracking-[0.2em] text-cyan-300 uppercase">Схеми обладнання</p>
            <h1 className="mt-1 text-xl font-semibold text-white">{title}</h1>
          </div>
        </div>
        <p className="mt-5 text-sm leading-6 text-slate-400">{message}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-200 hover:border-cyan-300/30"
          >
            Повернутися до огляду
          </Link>
          {retry ? (
            <button
              type="button"
              onClick={retry}
              className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-400"
            >
              <RotateCcw className="h-4 w-4" />
              Повторити
            </button>
          ) : null}
        </div>
      </section>
    </main>
  );
}

export function EquipmentLayoutsScreen() {
  const router = useRouter();
  const security = useDashboardSecurity();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const securityReady = security.mode === "live" && security.state === "ready";
  const catalog = useEquipmentLayoutsCatalog({
    enabled: securityReady && Boolean(security.membership),
    organizationId: security.membership?.organizationId ?? null,
  });

  if (security.mode === "demo") {
    return (
      <EquipmentLayoutsModeGate
        title="Каталог схем доступний лише в робочому режимі"
        message="Сторінка навмисно не підміняє реальні схеми демонстраційними. Для адміністратора: налаштуйте локальний Telemetry Service і NEXT_PUBLIC_NEXOLAB_DATA_MODE=live."
      />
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

  if (!security.membership) {
    return (
      <EquipmentLayoutsModeGate
        title="Організацію не вибрано"
        message="Для каталогу схем потрібне членство в організації. Дані обладнання та схем не запитувалися."
        retry={security.retry}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={security}
        open={sidebarOpen}
        activeItem="Схеми обладнання"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <Topbar
          title="Схеми обладнання"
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
            <EquipmentLayoutsCatalog
              state={catalog.state}
              items={catalog.items}
              error={catalog.error}
              onRetry={catalog.retry}
              canManageEquipment={Boolean(
                security.session &&
                hasPermission(security.session, security.membership.organizationId, "equipment.manage"),
              )}
              canEditDraft={Boolean(
                security.session &&
                hasPermission(security.session, security.membership.organizationId, "layout.draft.edit"),
              )}
            />
          </div>
        </main>
      </div>
    </div>
  );
}
