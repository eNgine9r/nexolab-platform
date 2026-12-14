"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, LoaderCircle, Snowflake } from "lucide-react";

import { Sidebar } from "@/components/dashboard/sidebar";
import { RefrigerationAccountTopbar, useRefrigerationAccount } from "./refrigeration-security-boundary";
import { RefrigerationDetailScreen } from "@/components/refrigeration/refrigeration-detail-screen";
import type { RefrigerationEquipment } from "@/data/refrigeration";
import type { SchemeNavigation } from "@/features/equipment-layouts/scheme-navigation";
import { createRefrigerationEquipmentRuntime } from "@/features/refrigeration/equipment-repository-runtime";
import type { RefrigerationStructuralSnapshot } from "@/features/refrigeration/structural-snapshot-repository";

export function RefrigerationEquipmentRoute({
  equipmentId,
  initialEquipment,
  navigation,
}: {
  equipmentId: string;
  initialEquipment: RefrigerationEquipment | null;
  navigation?: SchemeNavigation;
}) {
  const account = useRefrigerationAccount();
  const organizationId = account?.security.membership?.organizationId;
  const runtime = useMemo(() => createRefrigerationEquipmentRuntime({ organizationId }), [organizationId]);
  const [equipment, setEquipment] = useState<RefrigerationEquipment | null>(
    runtime.mode === "demo" ? initialEquipment : null,
  );
  const [snapshot, setSnapshot] = useState<RefrigerationStructuralSnapshot | null>(null);
  const [loading, setLoading] = useState(
    runtime.repository !== null && (runtime.mode === "live" || initialEquipment === null),
  );
  const [error, setError] = useState<string | null>(runtime.error);

  useEffect(() => {
    const structural = runtime.structuralSnapshotRepository;
    const repository = runtime.repository;
    if (!structural && !repository) return;

    let active = true;

    const loadEquipmentFallback = async (primaryError?: unknown) => {
      if (!repository) {
        if (!active) return;
        setError(errorMessage(primaryError));
        setLoading(false);
        return;
      }

      try {
        const loadedEquipment = await repository.get(equipmentId);
        if (!active) return;
        if (loadedEquipment) {
          setEquipment(loadedEquipment);
          setError(null);
        } else {
          setError(errorMessage(primaryError));
        }
      } catch (reason: unknown) {
        if (!active) return;
        setError(errorMessage(reason, primaryError));
      } finally {
        if (active) setLoading(false);
      }
    };

    if (structural) {
      void structural
        .get(equipmentId)
        .then((loadedSnapshot) => {
          if (!active) return;
          setEquipment(loadedSnapshot.equipment);
          setSnapshot(loadedSnapshot);
          setError(null);
          setLoading(false);
        })
        .catch((reason: unknown) => {
          if (!active) return;
          void loadEquipmentFallback(reason);
        });
    } else {
      void loadEquipmentFallback();
    }

    return () => {
      active = false;
    };
  }, [equipmentId, runtime.repository, runtime.structuralSnapshotRepository]);

  if (equipment) {
    return (
      <RefrigerationDetailScreen equipment={equipment} initialSnapshot={snapshot} navigation={navigation} />
    );
  }

  return <EquipmentRouteState loading={loading} error={error} returnHref={navigation?.returnHref ?? null} />;
}

function errorMessage(reason?: unknown, fallback?: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (fallback instanceof Error) return fallback.message;
  return "Обладнання не знайдено.";
}

function EquipmentRouteState({
  loading,
  error,
  returnHref,
}: {
  loading: boolean;
  error: string | null;
  returnHref: string | null;
}) {
  const account = useRefrigerationAccount();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={account?.security}
        open={sidebarOpen}
        activeItem="Холодильне обладнання"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <RefrigerationAccountTopbar title="Холодильне обладнання" onMenuOpen={() => setSidebarOpen(true)} />
        <main className="grid min-h-[calc(100vh-72px)] place-items-center p-4">
          <section className="w-full max-w-md rounded-2xl border border-white/[0.08] bg-[#091a31]/90 p-8 text-center">
            {loading ? (
              <>
                <LoaderCircle className="mx-auto h-7 w-7 animate-spin text-cyan-300" />
                <h1 className="mt-4 text-sm font-semibold text-white">Завантаження обладнання</h1>
                <p className="mt-2 text-xs text-slate-500">Отримуємо паспорт і схему.</p>
              </>
            ) : (
              <>
                <Snowflake className="mx-auto h-8 w-8 text-slate-600" />
                <h1 className="mt-4 text-sm font-semibold text-white">Обладнання недоступне</h1>
                <p role="alert" className="mt-2 text-xs leading-5 text-slate-500">
                  {error ?? "Запис видалено або він не належить поточній організації."}
                </p>
                <Link
                  href={returnHref ?? "/refrigeration"}
                  className="mx-auto mt-5 inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2 text-xs text-slate-300 transition hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                >
                  <ArrowLeft className="h-4 w-4" />
                  До каталогу
                </Link>
              </>
            )}
          </section>
        </main>
      </div>
    </div>
  );
}
