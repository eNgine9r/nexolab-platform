"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import Link from "next/link";
import type { ReactNode } from "react";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import { AlertTriangle, ArrowLeft, FileText, RadioTower, SlidersHorizontal, X } from "lucide-react";

import { Sidebar } from "@/components/dashboard/sidebar";
import { RefrigerationAccountTopbar, useRefrigerationAccount } from "./refrigeration-security-boundary";
import { ControllerBindingPicker } from "@/components/refrigeration/controller-binding-picker";
import { EquipmentLifecyclePanel } from "@/components/refrigeration/equipment-lifecycle-panel";
import { EquipmentOutOfServicePanel } from "@/components/refrigeration/equipment-out-of-service-panel";
import { RefrigerationCircuitConfigurationWorkspace } from "@/components/refrigeration/refrigeration-circuit-configuration-workspace";
import { RefrigerationControllerDetail } from "@/components/refrigeration/refrigeration-controller-detail";
import { RefrigerationControllerHistory } from "@/components/refrigeration/refrigeration-controller-history";
import { RefrigerationControllerOverview } from "@/components/refrigeration/refrigeration-controller-overview";
import { CabinetEnergyMeters } from "@/components/refrigeration/cabinet-energy-meters";
import { CabinetSensorCharts } from "@/components/refrigeration/cabinet-sensor-charts";
import { autoChannelName, sensorLabel } from "@/features/charts/operator-names";
import { CabinetSensorsPanel } from "@/components/refrigeration/cabinet-sensors-panel";
import { RefrigerationThermodynamicsOverview } from "@/components/refrigeration/refrigeration-thermodynamics-overview";
import type { LayoutEditorMode } from "@/components/refrigeration/refrigeration-layout-editor";
import { SecurityAwareRefrigerationLayoutWorkspace } from "@/components/refrigeration/security-aware-layout-workspace";
import { createEquipmentRegistryRuntime } from "@/features/equipment/runtime";
import {
  loadCommissionedControllerAssociation,
  type CommissionedControllerAssociation,
} from "@/features/equipment/commissioned-controller-association";
import type {
  EquipmentLifecycleStatus,
  EquipmentStatus,
  RefrigerationEquipment,
  RefrigerationSensor,
  SensorSide,
  SensorStatus,
} from "@/data/refrigeration";
import type { AvailableSensor, SensorBinding } from "@/features/refrigeration/equipment-lifecycle-repository";
import { createRefrigerationEquipmentRuntime } from "@/features/refrigeration/equipment-repository-runtime";
import {
  attachPhysicalSensorInventory,
  channelWithCurrentReading,
} from "@/features/refrigeration/sensor-configuration";
import { useRefrigerationController } from "@/features/refrigeration/use-refrigeration-controller";
import type { RefrigerationStructuralSnapshot } from "@/features/refrigeration/structural-snapshot-repository";
import { hasPermission } from "@/features/security/security-session";
import type { SchemeNavigation } from "@/features/equipment-layouts/scheme-navigation";
import { confirmLeaveIfUnsaved } from "@/features/navigation/unsaved-changes";
import { useAssistantPageContext } from "@/features/assistant/context/page-context-store";
import {
  refrigerationTabStorageKey,
  useRefrigerationDetailTab,
  type RefrigerationDetailTab,
} from "@/features/refrigeration/use-refrigeration-detail-tab";

const equipmentStatusTone: Record<EquipmentStatus, string> = {
  normal: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  warning: "border-amber-400/20 bg-amber-400/10 text-amber-300",
  alarm: "border-rose-400/20 bg-rose-400/10 text-rose-300",
  offline: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

const equipmentStatusLabel: Record<EquipmentStatus, string> = {
  normal: "Норма",
  warning: "Увага",
  alarm: "Тривога",
  offline: "Немає зв’язку",
};

const lifecycleLabel: Record<EquipmentLifecycleStatus, string> = {
  active: "Активне",
  maintenance: "Обслуговування",
  retired: "Виведене з експлуатації",
};

const lifecycleTone: Record<EquipmentLifecycleStatus, string> = {
  active: "border-emerald-400/20 bg-emerald-400/10 text-emerald-200",
  maintenance: "border-amber-400/20 bg-amber-400/10 text-amber-200",
  retired: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

const sideOptions: ReadonlyArray<{ value: "all" | SensorSide; label: string }> = [
  { value: "all", label: "Усі" },
  { value: "front", label: "Передній фронт" },
  { value: "rear", label: "Задній фронт" },
];
const shelves = [1, 2, 3, 4] as const;

// #1956 (pilot monitoring): everyday tabs first; controller and refrigerant-circuit details are grouped as advanced
const DETAIL_TABS: readonly { id: RefrigerationDetailTab; label: string; advanced?: boolean }[] = [
  { id: "overview", label: "Огляд" },
  { id: "graphs", label: "Графіки" },
  { id: "scheme", label: "Схема" },
  { id: "controller", label: "Контролер", advanced: true },
  { id: "circuit", label: "Контур", advanced: true },
];

function buildBindingSensors(
  bindings: readonly SensorBinding[],
  channels: readonly AvailableSensor[],
): RefrigerationSensor[] {
  const latest = new Map(channels.map((sensor) => [sensor.channelId, sensor]));
  return bindings.map((binding) => {
    const telemetry = latest.get(binding.channelId);
    const [x, y] = defaultCoordinates(binding.side, binding.shelf, binding.position);
    return {
      id: binding.channelId,
      // #1852: scheme markers show the operator's name; the channel ID stays the identity. Without a reading the
      // metric is unknown, so no automatic name is guessed.
      label: telemetry
        ? sensorLabel(binding.label, { channelId: binding.channelId, metric: telemetry.metric })
        : binding.label,
      name: telemetry
        ? autoChannelName({ channelId: binding.channelId, metric: telemetry.metric })
        : binding.channelId,
      side: binding.side,
      shelf: binding.shelf,
      position: binding.position,
      x,
      y,
      temperatureC: telemetry?.latestValue ?? null,
      status: sensorStatus(telemetry?.quality),
      quality: telemetry ? telemetry.quality : null,
      unit: telemetry?.unit,
      updatedAt: telemetry?.capturedAt ?? binding.boundAt,
      trend:
        telemetry?.latestValue === null || telemetry?.latestValue === undefined
          ? []
          : [telemetry.latestValue],
    };
  });
}

export function RefrigerationDetailScreen({
  equipment: initialEquipment,
  initialSnapshot,
  navigation,
}: {
  equipment: RefrigerationEquipment;
  initialSnapshot?: RefrigerationStructuralSnapshot | null;
  navigation?: SchemeNavigation;
}) {
  const account = useRefrigerationAccount();
  const organizationId = account?.security.membership?.organizationId;
  const runtime = useMemo(() => createRefrigerationEquipmentRuntime({ organizationId }), [organizationId]);
  const equipmentRegistryRuntime = useMemo(
    () => createEquipmentRegistryRuntime({ organizationId }),
    [organizationId],
  );
  const tabOrganizationId =
    organizationId ?? runtime.organizationId ?? (runtime.mode === "demo" ? "demo" : null);
  const tabScope = tabOrganizationId
    ? refrigerationTabStorageKey(tabOrganizationId, initialEquipment.id)
    : null;
  const { activeTab, setActiveTab } = useRefrigerationDetailTab(
    tabScope,
    navigation?.schemeEntry
      ? "scheme"
      : navigation?.graphsEntry
        ? "graphs"
        : navigation?.addSensors
          ? "overview"
          : navigation?.connectController
            ? "controller"
            : undefined,
  );
  const controller = useRefrigerationController({
    equipmentId: initialEquipment.id,
    repository: runtime.controllerBindingRepository,
    telemetry: runtime.telemetryAdapter,
    historyEnabled: activeTab === "controller", // #2041: the controller history lives on Контролер
  });
  const [equipmentRecord, setEquipmentRecord] = useState(initialEquipment);
  const [bindings, setBindings] = useState<SensorBinding[]>(initialSnapshot?.bindings ?? []);
  const [channels, setChannels] = useState<AvailableSensor[]>(initialSnapshot?.channels ?? []);
  const [bindingsReady, setBindingsReady] = useState(Boolean(initialSnapshot));
  const [sampleTime, setSampleTime] = useState(() => Date.now());
  const [channelError, setChannelError] = useState<string | null>(null);
  const [chamberLabel, setChamberLabel] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [passportOpen, setPassportOpen] = useState(false);
  const [headerToolbarTarget, setHeaderToolbarTarget] = useState<HTMLDivElement | null>(null);
  const [side, setSide] = useState<"all" | SensorSide>("all");
  const [shelf, setShelf] = useState<number | "all">("all");
  const [selectedId, setSelectedId] = useState(initialEquipment.sensors[0]?.id ?? null);
  const [layoutMode, setLayoutMode] = useState<LayoutEditorMode>(navigation?.editRequested ? "edit" : "view");
  const [legacyCanManageEquipment, setCanManageEquipment] = useState(runtime.mode === "demo");
  const canManageEquipment =
    runtime.mode === "demo" ||
    (account
      ? Boolean(
          account.security.session &&
          account.security.membership &&
          hasPermission(
            account.security.session,
            account.security.membership.organizationId,
            "equipment.manage",
          ),
        )
      : legacyCanManageEquipment);
  const [bindingEpoch, setBindingEpoch] = useState(0);
  // #1962: a sensor used on another cabinet is explained by that cabinet's name
  const [equipmentNames, setEquipmentNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    const repository = runtime.equipmentRepository;
    if (!repository || !canManageEquipment) return;
    let active = true;
    void repository
      .list()
      .then((items) => {
        if (active) setEquipmentNames(new Map(items.map((item) => [item.id, item.name])));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [canManageEquipment, runtime.equipmentRepository]);
  const [commissionedAssociation, setCommissionedAssociation] =
    useState<CommissionedControllerAssociation | null>(null);
  const [commissionedAssociationLoading, setCommissionedAssociationLoading] = useState(false);
  const [commissionedAssociationError, setCommissionedAssociationError] = useState<string | null>(null);

  useEffect(() => {
    setEquipmentRecord(initialSnapshot?.equipment ?? initialEquipment);
    if (initialSnapshot) {
      setBindings(initialSnapshot.bindings);
      setChannels(initialSnapshot.channels);
      setBindingsReady(true);
    }
  }, [initialEquipment, initialSnapshot]);

  useEffect(() => {
    if (!passportOpen) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPassportOpen(false);
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [passportOpen]);

  useEffect(() => {
    const catalog = runtime.climateCatalogRepository;
    const chamberId = equipmentRecord.climateChamberId;
    if (!catalog || !chamberId) {
      setChamberLabel(chamberId ? null : "Місце не вказано");
      return;
    }
    let active = true;
    setChamberLabel(null);
    void catalog
      .listChambers()
      .then((items) => {
        if (!active) return;
        const chamber = items.find((item) => item.id === chamberId);
        setChamberLabel(chamber ? `${chamber.name} · ${chamber.code}` : "Кліматична камера");
      })
      .catch(() => {
        if (active) setChamberLabel("Кліматична камера");
      });
    return () => {
      active = false;
    };
  }, [equipmentRecord.climateChamberId, runtime]);

  useEffect(() => {
    const repository = equipmentRegistryRuntime.commissioningRepository;
    if (!repository) {
      setCommissionedAssociation(null);
      setCommissionedAssociationLoading(false);
      setCommissionedAssociationError(null);
      return;
    }
    const abort = new AbortController();
    setCommissionedAssociationLoading(true);
    setCommissionedAssociationError(null);
    void loadCommissionedControllerAssociation(repository, equipmentRecord.id, abort.signal)
      .then((association) => {
        if (!abort.signal.aborted) setCommissionedAssociation(association);
      })
      .catch((cause: unknown) => {
        if (abort.signal.aborted) return;
        setCommissionedAssociation(null);
        setCommissionedAssociationError(
          cause instanceof Error ? cause.message : "Не вдалося завантажити перевірену прив’язку контролера.",
        );
      })
      .finally(() => {
        if (!abort.signal.aborted) setCommissionedAssociationLoading(false);
      });
    return () => abort.abort();
  }, [equipmentRecord.id, equipmentRegistryRuntime.commissioningRepository]);

  useEffect(() => {
    if (account) return;
    if (runtime.mode === "demo") {
      setCanManageEquipment(true);
      return;
    }
    const client = runtime.sessionClient;
    if (!client) {
      setCanManageEquipment(false);
      return;
    }
    let active = true;
    void client.getSession().then((result) => {
      if (!active || !result.ok) return;
      const membership =
        result.value.memberships.find((item) => item.organizationId === runtime.organizationId) ??
        result.value.memberships[0];
      setCanManageEquipment(
        membership ? hasPermission(result.value, membership.organizationId, "equipment.manage") : false,
      );
    });
    return () => {
      active = false;
    };
  }, [account, runtime]);

  // #2089: the Графіки tab needs closed bindings too, so a renamed or re-placed sensor keeps its earlier readings
  const [bindingHistory, setBindingHistory] = useState<{
    source: readonly SensorBinding[];
    items: SensorBinding[];
  } | null>(null);
  useEffect(() => {
    const lifecycle = runtime.lifecycleRepository;
    if (activeTab !== "graphs" || !lifecycle || !bindings.length) return;
    let active = true;
    const source = bindings;
    void lifecycle.listBindings(equipmentRecord.id, true).then(
      (items) => {
        if (active) setBindingHistory({ source, items });
      },
      () => {
        // without the history the open bindings are used, as before
      },
    );
    return () => {
      active = false;
    };
  }, [activeTab, bindings, equipmentRecord.id, runtime.lifecycleRepository]);
  const chartBindings =
    bindingHistory && bindingHistory.source === bindings ? bindingHistory.items : bindings;

  const refreshChannelSamples = useCallback(async () => {
    const structural = runtime.structuralSnapshotRepository;
    const lifecycle = runtime.lifecycleRepository;
    const chamberId = equipmentRecord.climateChamberId;
    if (!structural && (!lifecycle || !chamberId)) return;

    try {
      const refreshed = structural
        ? (await (structural.refresh?.(equipmentRecord.id) ?? structural.get(equipmentRecord.id))).channels
        : await lifecycle!.listClimateChamberChannels(chamberId!);
      setChannels((current) => {
        const inventoryByChannel = new Map(
          current.map((channel) => [channel.channelId, channel.inventoryNumber ?? null]),
        );
        return refreshed.map((channel) => ({
          ...channel,
          inventoryNumber: channel.inventoryNumber ?? inventoryByChannel.get(channel.channelId) ?? null,
        }));
      });
    } catch {
      // The structural request owns the visible error state. A background picker refresh
      // must not replace usable cached options with an intermittent API error.
    }
  }, [equipmentRecord.climateChamberId, equipmentRecord.id, runtime]);

  const hasSectionChannels = channels.some((channel) => channel.inputNumber != null);
  const nextSampleExpiry = channels.reduce((next, channel) => {
    const deadline = Date.parse(channel.sampleValidUntil ?? "");
    return channel.latestValue !== null && channel.quality !== "stale" && deadline > sampleTime
      ? Math.min(next, deadline)
      : next;
  }, Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextSampleExpiry)) return;
    const deadline = window.setTimeout(
      () => setSampleTime(Date.now()),
      Math.max(0, nextSampleExpiry - Date.now()),
    );
    return () => window.clearTimeout(deadline);
  }, [nextSampleExpiry]);

  useEffect(() => {
    // #1954: the sensors on Огляд show current readings, so they refresh there for any channel kind
    if (!bindings.length || (activeTab === "scheme" ? !hasSectionChannels : activeTab !== "overview")) return;
    // #1804: never overlapping and paused in a hidden tab
    return startVisiblePolling(refreshChannelSamples, 10_000);
  }, [activeTab, bindings.length, hasSectionChannels, refreshChannelSamples]);

  useEffect(() => {
    const structural = runtime.structuralSnapshotRepository;
    const lifecycle = runtime.lifecycleRepository;
    const chamberId = equipmentRecord.climateChamberId;
    if (!structural && (!lifecycle || !chamberId)) {
      if (runtime.mode === "live") setBindingsReady(true);
      setChannelError(
        runtime.mode === "live" && !chamberId ? "Для обладнання не вибрано кліматичну камеру." : null,
      );
      return;
    }
    let active = true;
    setChannelError(null);
    const request = structural
      ? structural.get(equipmentRecord.id).then((snapshot) => ({
          equipment: snapshot.equipment,
          bindings: snapshot.bindings,
          channels: snapshot.channels,
        }))
      : Promise.all([
          lifecycle!.listBindings(equipmentRecord.id),
          lifecycle!.listClimateChamberChannels(chamberId!),
        ]).then(([loadedBindings, availableChannels]) => ({
          equipment: null,
          bindings: loadedBindings,
          channels: availableChannels,
        }));
    void request
      .then((loaded) => {
        if (!active) return;
        if (loaded.equipment) setEquipmentRecord(loaded.equipment);
        setBindings(loaded.bindings);
        setChannels(loaded.channels);
        setBindingsReady(true);

        const catalog = runtime.climateCatalogRepository;
        if (!catalog || !chamberId) return;
        void catalog
          .getEquipment(chamberId)
          .then((catalogEquipment) => {
            if (!active) return;
            setChannels((current) =>
              attachPhysicalSensorInventory(current, catalogEquipment.temperatureChannels),
            );
          })
          .catch(() => undefined);
      })
      .catch((cause) => {
        if (!active) return;
        setBindingsReady(true);
        setChannelError(
          cause instanceof Error ? cause.message : "Не вдалося оновити дані вітрини. Оновіть сторінку.",
        );
      });
    return () => {
      active = false;
    };
  }, [bindingEpoch, equipmentRecord.climateChamberId, equipmentRecord.id, runtime]);

  const currentChannels = useMemo(
    () => channels.map((channel) => channelWithCurrentReading(channel, sampleTime)),
    [channels, sampleTime],
  );
  const equipment = useMemo(() => {
    if (!bindingsReady) return equipmentRecord;
    return { ...equipmentRecord, sensors: buildBindingSensors(bindings, currentChannels) };
  }, [bindings, bindingsReady, currentChannels, equipmentRecord]);
  const visibleSensors = useMemo(
    () =>
      equipment.sensors.filter(
        (sensor) => (side === "all" || sensor.side === side) && (shelf === "all" || sensor.shelf === shelf),
      ),
    [equipment.sensors, shelf, side],
  );
  const activeSelectedId = visibleSensors.some((sensor) => sensor.id === selectedId)
    ? selectedId
    : (visibleSensors[0]?.id ?? null);
  const retired = equipment.lifecycleStatus === "retired";
  const visibleChamberLabel =
    chamberLabel ?? (equipment.climateChamberId ? "Кліматична камера" : "Місце не вказано");
  // #2441: the assistant panel on this page is about this cabinet (and the open tab)
  useAssistantPageContext({
    equipmentId: equipment.id,
    equipmentName: equipment.name,
    filters: { tab: activeTab },
  });

  // #2021: a sensor used on another cabinet is removed there first (current version of that cabinet); its history
  // stays with that cabinet, and this cabinet's series starts when the sensor is added here
  const moveSensorHere = async (channel: AvailableSensor) => {
    const lifecycle = runtime.lifecycleRepository;
    const structural = runtime.structuralSnapshotRepository;
    const otherId = channel.boundEquipmentId;
    if (!lifecycle || !otherId) throw new Error("перенесення недоступне");
    // #2021 review: slot and version come from ONE fresh read of the other cabinet, and the slot must still hold
    // exactly this sensor — the server unbinds by slot, so a replaced sensor must never be removed by mistake
    const fresh = structural?.refresh
      ? await structural.refresh(otherId).then((snapshot) => ({
          version: snapshot.equipment.version,
          bindings: snapshot.bindings,
        }))
      : null;
    if (!fresh) throw new Error("перенесення недоступне на цьому сервері");
    const current = fresh.bindings.find(
      (item) => item.unboundAt === null && item.channelId === channel.channelId,
    );
    if (!current) throw new Error("датчик уже прибрано з тієї вітрини; оновіть сторінку");
    await lifecycle.unbindSensor(otherId, current.slotKey, fresh.version);
    structural?.invalidate(otherId);
  };

  // #1950: bind a controller that already sends data, without the technical onboarding wizard
  const controllerBindingPicker = (
    <ControllerBindingPicker
      equipmentId={equipment.id}
      cabinetNodeId={equipment.transportNodeId}
      repository={runtime.controllerBindingRepository}
      telemetry={runtime.telemetryAdapter}
      equipmentNames={equipmentNames}
      onBound={controller.applyBinding}
    />
  );

  const filterMenu = (
    <LayoutFilterMenu
      side={side}
      shelf={shelf}
      visibleCount={visibleSensors.length}
      totalCount={equipment.sensors.length}
      onSideChange={setSide}
      onShelfChange={setShelf}
    />
  );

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
        <RefrigerationAccountTopbar title={equipment.name} onMenuOpen={() => setSidebarOpen(true)} />
        <main className="p-3 sm:p-4 xl:p-5">
          <div className="mx-auto max-w-[2100px]">
            <header className="mb-2 flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.07] bg-[#091a31]/85 p-3">
              <Link
                href={navigation?.returnHref ?? (navigation?.overviewReturn ? "/" : "/refrigeration")}
                onClick={(event) => {
                  if (!confirmLeaveIfUnsaved()) event.preventDefault();
                }}
                aria-label={
                  navigation?.returnHref
                    ? "Назад до каталогу схем"
                    : navigation?.overviewReturn
                      ? "Назад до Огляду"
                      : "Назад до обладнання"
                }
                title="Назад"
                className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[0.035] text-slate-400 hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>

              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h1 className="truncate text-base font-semibold text-white sm:text-lg">{equipment.name}</h1>
                  <span
                    className={clsx(
                      "rounded-full border px-2.5 py-1 text-[11px]",
                      equipmentStatusTone[equipment.status],
                    )}
                  >
                    {equipmentStatusLabel[equipment.status]}
                  </span>
                  {equipment.climateChamberId ? (
                    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-cyan-400/20 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200">
                      <RadioTower className="h-3 w-3 shrink-0" />
                      <span className="truncate">{visibleChamberLabel}</span>
                    </span>
                  ) : null}
                  {controller.binding ? (
                    <span
                      className={clsx(
                        "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px]",
                        controller.latest?.online
                          ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200"
                          : "border-slate-400/20 bg-slate-400/10 text-slate-300",
                      )}
                    >
                      <RadioTower className="h-3 w-3" />
                      {controller.latest?.online ? "Контролер на зв’язку" : "Контролер не на зв’язку"}
                    </span>
                  ) : null}
                </div>
              </div>

              <div
                // #2148: on a phone the scheme tools take their own line, so they do not cut the cabinet's name
                className={clsx(
                  "ml-auto flex shrink-0 items-center gap-1.5",
                  activeTab === "scheme" && "max-sm:basis-full max-sm:justify-end",
                )}
                aria-label="Дії сторінки обладнання"
              >
                <div
                  ref={setHeaderToolbarTarget}
                  className={clsx(
                    "w-[132px] shrink-0 items-center gap-1.5",
                    activeTab === "scheme" ? "flex" : "hidden",
                  )}
                />
                <button
                  type="button"
                  aria-label="Відкрити паспорт обладнання"
                  title="Паспорт обладнання"
                  onClick={() => setPassportOpen(true)}
                  className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-cyan-300/15 bg-cyan-400/[0.06] text-cyan-200 transition hover:border-cyan-300/30 hover:bg-cyan-400/10"
                >
                  <FileText className="h-4 w-4" />
                  <span
                    aria-hidden="true"
                    className={clsx(
                      "absolute right-1.5 bottom-1.5 h-2 w-2 rounded-full border border-[#091a31]",
                      equipment.lifecycleStatus === "active"
                        ? "bg-emerald-400"
                        : equipment.lifecycleStatus === "maintenance"
                          ? "bg-amber-400"
                          : "bg-slate-400",
                    )}
                  />
                </button>
              </div>
            </header>

            {retired ? (
              <div className="mb-2 flex items-center gap-2 rounded-xl border border-slate-400/15 bg-slate-400/[0.06] px-3 py-2 text-[10px] text-slate-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Лише перегляд: обладнання виведено з експлуатації.
              </div>
            ) : null}

            <EquipmentOutOfServicePanel
              variant="banner"
              equipment={equipment}
              repository={runtime.equipmentRepository}
              canManage={canManageEquipment}
              onEquipmentChange={setEquipmentRecord}
            />

            {channelError ? (
              <div
                role="alert"
                className="mb-2 flex items-center gap-2 rounded-xl border border-rose-400/20 bg-rose-400/[0.07] px-3 py-2 text-[10px] text-rose-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                {channelError}
              </div>
            ) : null}

            <nav
              aria-label="Розділи холодильного обладнання"
              className="mb-2 flex min-w-0 gap-1 overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#091a31]/85 p-1.5"
            >
              {DETAIL_TABS.map((tab, index) => (
                <Fragment key={tab.id}>
                  {tab.advanced && !DETAIL_TABS[index - 1]?.advanced ? (
                    <span className="flex shrink-0 items-center border-l border-white/[0.08] pr-1 pl-3 text-[10px] text-slate-600">
                      Розширене
                    </span>
                  ) : null}
                  <button
                    type="button"
                    aria-current={activeTab === tab.id ? "page" : undefined}
                    onClick={() => {
                      if (tab.id !== activeTab && !confirmLeaveIfUnsaved()) return;
                      setActiveTab(tab.id);
                    }}
                    className={clsx(
                      "min-h-9 shrink-0 rounded-xl px-3 text-xs font-medium transition",
                      activeTab === tab.id
                        ? "border border-cyan-300/20 bg-cyan-400/10 text-cyan-100"
                        : "border border-transparent text-slate-500 hover:bg-white/[0.035] hover:text-slate-200",
                    )}
                  >
                    {tab.label}
                  </button>
                </Fragment>
              ))}
            </nav>

            {activeTab === "overview" ? (
              <div className="grid min-w-0 gap-3 xl:gap-4 [&>*]:min-w-0">
                <CabinetSensorsPanel
                  equipment={equipmentRecord}
                  organizationId={organizationId}
                  bindings={bindings}
                  channels={currentChannels}
                  bindingsReady={bindingsReady}
                  canManage={canManageEquipment && !retired}
                  repository={runtime.sensorConfigurationRepository}
                  onEquipmentChange={setEquipmentRecord}
                  onBindingsChange={setBindings}
                  equipmentNames={equipmentNames}
                  onMoveSensor={moveSensorHere}
                  onRefreshChannels={refreshChannelSamples}
                  openPickerOnStart={navigation?.addSensors === true}
                  onOpenPassport={() => setPassportOpen(true)}
                  onSaved={() => setBindingEpoch((current) => current + 1)}
                />
                <CabinetEnergyMeters
                  equipmentId={equipment.id}
                  cabinetNodeId={equipment.transportNodeId}
                  repository={runtime.energyMeterBindingRepository ?? null}
                  telemetry={runtime.telemetryAdapter}
                  canManage={canManageEquipment && !retired}
                />
                <RefrigerationThermodynamicsOverview
                  equipmentId={equipment.id}
                  repository={runtime.thermodynamicsRepository}
                />
                <RefrigerationControllerOverview
                  controller={controller}
                  equipmentId={equipment.id}
                  canCommission={canManageEquipment && !retired}
                  bindingPicker={controllerBindingPicker}
                  commissionedAssociation={commissionedAssociation}
                  commissionedAssociationLoading={commissionedAssociationLoading}
                  commissionedAssociationError={commissionedAssociationError}
                />
              </div>
            ) : null}

            {activeTab === "scheme" ? (
              <SecurityAwareRefrigerationLayoutWorkspace
                equipment={equipmentRecord}
                visibleSensors={visibleSensors}
                selectedId={activeSelectedId}
                mode={layoutMode}
                onModeChange={setLayoutMode}
                onSelect={setSelectedId}
                bindings={bindings}
                availableSensors={currentChannels}
                sensorConfigurationRepository={runtime.sensorConfigurationRepository}
                onEquipmentChange={(updated) =>
                  // #2173: a late answer for the cabinet the operator already left must not replace this one
                  setEquipmentRecord((current) => (current.id === updated.id ? updated : current))
                }
                onConfigurationSaved={() => setBindingEpoch((current) => current + 1)}
                onRefreshChannels={refreshChannelSamples}
                onOpenChart={() => {
                  // #2276: the chart of the cabinet's sensors, from a marker's details
                  if (!confirmLeaveIfUnsaved()) return;
                  setActiveTab("graphs");
                }}
                forceReadOnly={retired}
                toolbarTools={filterMenu}
                toolbarTarget={headerToolbarTarget}
              />
            ) : null}

            {activeTab === "graphs" ? (
              <div className="grid min-w-0 gap-3 xl:gap-4 [&>*]:min-w-0">
                {/* #1955: the cabinet's sensors in the shared chart system — one chart, one period, one export.
                    #2041: the controller's own history (states, relays, alarms) lives on the Контролер tab. */}
                <CabinetSensorCharts
                  organizationId={organizationId}
                  bindings={chartBindings}
                  cabinetName={equipmentRecord.name}
                  equipmentId={equipmentRecord.id}
                />
                {controller.binding ? (
                  <p className="text-xs text-slate-400">
                    Робота контролера (стани, реле, тривоги, компресор) — на вкладці{" "}
                    <button
                      type="button"
                      className="font-medium text-cyan-300 underline-offset-2 hover:underline"
                      onClick={() => setActiveTab("controller")}
                    >
                      «Контролер»
                    </button>
                    .
                  </p>
                ) : null}
              </div>
            ) : null}
            {activeTab === "controller" ? (
              <div className="grid min-w-0 gap-3 xl:gap-4 [&>*]:min-w-0">
                <RefrigerationControllerDetail
                  controller={controller}
                  equipmentId={equipment.id}
                  canCommission={canManageEquipment && !retired}
                  bindingPicker={controllerBindingPicker}
                  commissionedAssociation={commissionedAssociation}
                  commissionedAssociationLoading={commissionedAssociationLoading}
                  commissionedAssociationError={commissionedAssociationError}
                />
                {/* #2041: the controller's history next to its card (was a second chart system on Графіки) */}
                {controller.binding ? (
                  <RefrigerationControllerHistory
                    controller={controller}
                    cabinetName={equipmentRecord.name}
                  />
                ) : null}
              </div>
            ) : null}

            {activeTab === "circuit" ? (
              <RefrigerationCircuitConfigurationWorkspace
                equipmentId={equipment.id}
                repository={runtime.circuitConfigurationRepository}
                canManage={canManageEquipment && !retired}
              />
            ) : null}
          </div>
        </main>
      </div>

      {passportOpen ? (
        <div
          className="fixed inset-0 z-[90] flex justify-end bg-[#020817]/75 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPassportOpen(false);
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="equipment-passport-title"
            className="flex h-full w-full max-w-3xl flex-col border-l border-cyan-300/15 bg-[#07182f] shadow-2xl shadow-black/50"
          >
            <header className="flex items-center gap-3 border-b border-white/[0.07] px-4 py-3">
              <div className="grid h-9 w-9 place-items-center rounded-xl border border-cyan-300/15 bg-cyan-400/[0.06] text-cyan-200">
                <FileText className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id="equipment-passport-title" className="truncate text-sm font-semibold text-white">
                  Паспорт обладнання
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span
                    className={clsx(
                      "rounded-full border px-2 py-0.5 text-[8px]",
                      lifecycleTone[equipment.lifecycleStatus],
                    )}
                  >
                    {lifecycleLabel[equipment.lifecycleStatus]}
                  </span>
                  <span className="text-[9px] text-slate-500">v{equipment.version}</span>
                </div>
              </div>
              <button
                type="button"
                aria-label="Закрити паспорт обладнання"
                onClick={() => setPassportOpen(false)}
                className="grid h-9 w-9 place-items-center rounded-xl border border-white/[0.08] text-slate-400 hover:border-cyan-300/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
              <EquipmentOutOfServicePanel
                variant="controls"
                equipment={equipment}
                repository={runtime.equipmentRepository}
                canManage={canManageEquipment}
                onEquipmentChange={setEquipmentRecord}
              />
              <EquipmentLifecyclePanel
                equipment={equipment}
                repository={runtime.equipmentRepository}
                lifecycleRepository={runtime.lifecycleRepository}
                climateCatalogRepository={runtime.climateCatalogRepository}
                canManage={canManageEquipment}
                onEquipmentChange={setEquipmentRecord}
                onBindingsChanged={() => setBindingEpoch((current) => current + 1)}
              />
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}

function LayoutFilterMenu({
  side,
  shelf,
  visibleCount,
  totalCount,
  onSideChange,
  onShelfChange,
}: {
  side: "all" | SensorSide;
  shelf: number | "all";
  visibleCount: number;
  totalCount: number;
  onSideChange: (value: "all" | SensorSide) => void;
  onShelfChange: (value: number | "all") => void;
}) {
  return (
    <details className="group relative">
      <summary
        aria-label="Фільтри розміщення датчиків"
        title="Фільтри датчиків"
        className="grid h-10 w-10 shrink-0 cursor-pointer list-none place-items-center rounded-xl border border-white/[0.08] bg-white/[0.035] text-slate-400 transition hover:border-cyan-300/20 hover:text-cyan-100 [&::-webkit-details-marker]:hidden"
      >
        <SlidersHorizontal className="h-4 w-4" />
      </summary>
      <div className="absolute top-12 right-0 z-[70] w-[min(92vw,420px)] rounded-2xl border border-cyan-300/15 bg-[#07182f]/98 p-3 shadow-2xl shadow-black/45 backdrop-blur-xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <span className="text-[10px] font-semibold text-white">Відображення датчиків</span>
          <span className="rounded-full border border-white/[0.07] px-2 py-0.5 text-[8px] text-slate-400">
            {visibleCount}/{totalCount}
          </span>
        </div>

        <FilterGroup label="Фронт">
          {sideOptions.map((option) => (
            <FilterButton
              key={option.value}
              active={side === option.value}
              onClick={() => onSideChange(option.value)}
            >
              {option.label}
            </FilterButton>
          ))}
        </FilterGroup>

        <FilterGroup label="Полиця">
          <FilterButton active={shelf === "all"} onClick={() => onShelfChange("all")}>
            Усі
          </FilterButton>
          {shelves.map((item) => (
            <FilterButton key={item} active={shelf === item} onClick={() => onShelfChange(item)}>
              {item}
            </FilterButton>
          ))}
        </FilterGroup>
      </div>
    </details>
  );
}

function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-2 first:mt-0">
      <p className="mb-1.5 text-[8px] tracking-[0.14em] text-slate-500 uppercase">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function FilterButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        "rounded-lg border px-2.5 py-1.5 text-[9px] transition",
        active
          ? "border-cyan-300/25 bg-cyan-400/15 text-cyan-100"
          : "border-white/[0.07] bg-white/[0.02] text-slate-500 hover:text-slate-200",
      )}
    >
      {children}
    </button>
  );
}

function defaultCoordinates(side: SensorSide, shelf: number, position: number): [number, number] {
  const x = 0.17 + (position - 1) * 0.13 + (side === "rear" ? 0.032 : -0.032);
  const y = 0.21 + (shelf - 1) * 0.205 + (side === "rear" ? 0.055 : 0);
  return [Math.min(0.94, Math.max(0.06, x)), Math.min(0.91, Math.max(0.08, y))];
}

function sensorStatus(quality: string | undefined): SensorStatus {
  if (quality === "good" || quality === "valid" || quality === "ok") return "normal";
  if (quality === "warning" || quality === "stale") return "warning";
  if (quality === "alarm" || quality === "critical") return "alarm";
  return "no-data";
}
