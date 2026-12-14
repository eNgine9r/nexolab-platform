"use client";

import { startVisiblePolling } from "@/lib/visible-polling";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  CopyPlus,
  Eye,
  LineChart,
  Plus,
  Search,
  Snowflake,
  Thermometer,
  Trash2,
  Wifi,
  type LucideIcon,
} from "lucide-react";

import { Sidebar } from "@/components/dashboard/sidebar";
import { RefrigerationAccountTopbar, useRefrigerationAccount } from "./refrigeration-security-boundary";
import {
  CreateEquipmentDialog,
  DeleteEquipmentDialog,
  type EquipmentNodeOption,
} from "@/components/refrigeration/refrigeration-equipment-dialogs";
import { RefrigerationIconButton } from "@/components/refrigeration/refrigeration-icon-button";
import {
  refrigerationEquipment,
  type EquipmentLifecycleStatus,
  type EquipmentStatus,
  type RefrigerationEquipment,
} from "@/data/refrigeration";
import { hasPermission } from "@/features/security/security-session";
import type { ClimateChamber } from "@/features/refrigeration/climate-catalog-repository";
import type { RefrigerationControllerSummary } from "@/features/refrigeration/controller-binding-repository";
import { createEquipmentCopyDraft } from "@/features/refrigeration/equipment-copy";
import { embracoControlStateLabel } from "@/features/refrigeration/controller-monitoring";
import type { RefrigerationEquipmentCreateInput } from "@/features/refrigeration/equipment-repository";
import {
  createRefrigerationEquipmentRuntime,
  type RefrigerationEquipmentRuntime,
} from "@/features/refrigeration/equipment-repository-runtime";

const statusStyles: Record<EquipmentStatus, string> = {
  normal: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  warning: "border-amber-400/20 bg-amber-400/10 text-amber-300",
  alarm: "border-rose-400/20 bg-rose-400/10 text-rose-300",
  offline: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

const statusLabels: Record<EquipmentStatus, string> = {
  normal: "Норма",
  warning: "Увага",
  alarm: "Тривога",
  offline: "Немає зв’язку",
};

const lifecycleStyles: Record<EquipmentLifecycleStatus, string> = {
  active: "border-emerald-400/20 bg-emerald-400/10 text-emerald-200",
  maintenance: "border-amber-400/20 bg-amber-400/10 text-amber-200",
  retired: "border-slate-400/20 bg-slate-400/10 text-slate-300",
};

const lifecycleLabels: Record<EquipmentLifecycleStatus, string> = {
  active: "Активне",
  maintenance: "Обслуговування",
  retired: "Виведене",
};

type StatusFilter = "all" | EquipmentStatus;
type LifecycleFilter = "all" | EquipmentLifecycleStatus;
type ChamberFilter = "all" | string;
type Notice = { tone: "success" | "error"; message: string; action?: { href: string; label: string } } | null;
type CreateIntent = "create" | "duplicate";
type ControllerSummaryState = "loading" | "ready" | "error";

export function RefrigerationCatalogScreen({
  runtime: providedRuntime,
}: {
  runtime?: RefrigerationEquipmentRuntime;
} = {}) {
  const account = useRefrigerationAccount();
  const organizationId = account?.security.membership?.organizationId;
  const runtime = useMemo(
    () => providedRuntime ?? createRefrigerationEquipmentRuntime({ organizationId }),
    [providedRuntime, organizationId],
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [lifecycle, setLifecycle] = useState<LifecycleFilter>("all");
  const [chamber, setChamber] = useState<ChamberFilter>("all");
  const [items, setItems] = useState<RefrigerationEquipment[]>(
    runtime.mode === "demo" ? refrigerationEquipment : [],
  );
  const [summaryTime, setSummaryTime] = useState(() => Date.now());
  const catalogMutation = useRef(0);
  const [chambers, setChambers] = useState<ClimateChamber[]>([]);
  const [controllerSummaryResult, setControllerSummaryResult] = useState<{
    repository: RefrigerationEquipmentRuntime["controllerBindingRepository"];
    state: ControllerSummaryState;
    summaries: RefrigerationControllerSummary[];
  }>({ repository: null, state: "loading", summaries: [] });
  const [legacyNodeOptions, setLegacyNodeOptions] = useState<EquipmentNodeOption[]>([]);
  const [loading, setLoading] = useState(runtime.mode === "live" && runtime.repository !== null);
  const [liveCanManage, setLiveCanManage] = useState(false);
  const [notice, setNotice] = useState<Notice>(
    runtime.error ? { tone: "error", message: runtime.error } : null,
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [createIntent, setCreateIntent] = useState<CreateIntent>("create");
  const [createInitialValue, setCreateInitialValue] = useState<RefrigerationEquipmentCreateInput | null>(
    null,
  );
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RefrigerationEquipment | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const canManage =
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
      : liveCanManage);

  useEffect(() => {
    const repository = runtime.repository;
    if (!repository) return;
    let active = true;
    let loadingList = false;
    let initialError = false;
    let firstRequest = true;
    const load = async () => {
      if (loadingList) return;
      loadingList = true;
      const mutationAtStart = catalogMutation.current;
      try {
        const loaded = await repository.list();
        if (active && mutationAtStart === catalogMutation.current) {
          setItems(loaded);
          setSummaryTime(Date.now());
          if (firstRequest || initialError) {
            setNotice((current) => (current?.tone === "error" ? null : current));
            initialError = false;
          }
        }
      } catch (error) {
        if (active && firstRequest) {
          initialError = true;
          setNotice({
            tone: "error",
            message: error instanceof Error ? error.message : "Не вдалося завантажити каталог обладнання.",
          });
        }
      } finally {
        if (firstRequest && active) setLoading(false);
        firstRequest = false;
        loadingList = false;
      }
    };
    void load();
    // #1804: paused in a hidden tab
    const stopPolling = runtime.mode === "live" ? startVisiblePolling(load, 10_000) : undefined;
    const clock =
      runtime.mode === "live" ? window.setInterval(() => setSummaryTime(Date.now()), 1_000) : undefined;
    return () => {
      active = false;
      stopPolling?.();
      window.clearInterval(clock);
    };
  }, [runtime.mode, runtime.repository]);

  useEffect(() => {
    const repository = runtime.controllerBindingRepository;
    if (!repository) return;
    const controller = new AbortController();
    void repository
      .listSummaries(controller.signal)
      .then((summaries) => {
        if (!controller.signal.aborted) {
          setControllerSummaryResult({ repository, state: "ready", summaries });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setControllerSummaryResult({ repository, state: "error", summaries: [] });
        }
      });
    return () => controller.abort();
  }, [runtime.controllerBindingRepository]);

  useEffect(() => {
    const catalogRepository = runtime.climateCatalogRepository;
    if (!catalogRepository) return;
    let active = true;
    void catalogRepository
      .listChambers()
      .then((loaded) => {
        if (active) setChambers(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setNotice({
          tone: "error",
          message: error instanceof Error ? error.message : "Список кліматичних камер не завантажено.",
        });
      });
    return () => {
      active = false;
    };
  }, [runtime.climateCatalogRepository]);

  useEffect(() => {
    if (runtime.climateCatalogRepository) return;
    const lifecycleRepository = runtime.lifecycleRepository;
    if (!lifecycleRepository) return;
    let active = true;
    void lifecycleRepository
      .listNodes()
      .then((nodes) => {
        if (!active) return;
        setLegacyNodeOptions(nodes.map(({ nodeId, displayName, state }) => ({ nodeId, displayName, state })));
      })
      .catch((error: unknown) => {
        if (!active) return;
        setNotice({
          tone: "error",
          message: error instanceof Error ? error.message : "Список кліматичних камер не завантажено.",
        });
      });
    return () => {
      active = false;
    };
  }, [runtime.climateCatalogRepository, runtime.lifecycleRepository]);

  useEffect(() => {
    if (account) return;
    const sessionClient = runtime.sessionClient;
    if (runtime.mode !== "live" || !sessionClient) return;
    let active = true;
    void sessionClient.getSession().then((result) => {
      if (!active) return;
      setLiveCanManage(
        result.ok &&
          result.value.memberships.some(
            (membership) =>
              (runtime.organizationId === null || membership.organizationId === runtime.organizationId) &&
              membership.permissions.includes("equipment.manage"),
          ),
      );
    });
    return () => {
      active = false;
    };
  }, [account, runtime.mode, runtime.organizationId, runtime.sessionClient]);

  const nodeOptions = useMemo<EquipmentNodeOption[]>(
    () =>
      chambers.length
        ? chambers.map((item) => ({
            nodeId: item.nodeId,
            displayName: `${item.name} · ${item.code}`,
            state: item.status,
          }))
        : legacyNodeOptions,
    [chambers, legacyNodeOptions],
  );
  const chamberByNodeId = useMemo(() => new Map(chambers.map((item) => [item.nodeId, item])), [chambers]);
  const controllerSummaryState: ControllerSummaryState = runtime.controllerBindingRepository
    ? controllerSummaryResult.repository === runtime.controllerBindingRepository
      ? controllerSummaryResult.state
      : "loading"
    : runtime.mode === "demo"
      ? "ready"
      : "error";
  const controllerByEquipmentId = useMemo(
    () =>
      new Map(
        (controllerSummaryResult.repository === runtime.controllerBindingRepository
          ? controllerSummaryResult.summaries
          : []
        ).map((item) => [item.equipmentId, item]),
      ),
    [controllerSummaryResult, runtime.controllerBindingRepository],
  );

  const equipment = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase("uk-UA");
    return items
      .map((item) => equipmentAtTime(item, summaryTime))
      .filter((item) => {
        const chamberItem = item.nodeId ? chamberByNodeId.get(item.nodeId) : undefined;
        const searchText =
          `${item.name} ${item.code} ${item.location} ${item.laboratory ?? ""} ${item.zone ?? ""} ${item.nodeId ?? ""} ${chamberItem?.code ?? ""} ${chamberItem?.name ?? ""} ${item.model}`.toLocaleLowerCase(
            "uk-UA",
          );
        return (
          (normalizedQuery.length === 0 || searchText.includes(normalizedQuery)) &&
          (status === "all" || item.status === status) &&
          (lifecycle === "all" || item.lifecycleStatus === lifecycle) &&
          (chamber === "all" || item.nodeId === chamber)
        );
      });
  }, [chamber, chamberByNodeId, items, lifecycle, query, status, summaryTime]);

  const openCreate = () => {
    setCreateIntent("create");
    setCreateInitialValue(null);
    setCreateError(null);
    setCreateOpen(true);
  };

  const openDuplicate = (source: RefrigerationEquipment) => {
    setCreateIntent("duplicate");
    setCreateInitialValue(createEquipmentCopyDraft(source, items));
    setCreateError(null);
    setCreateOpen(true);
  };

  const createEquipment = async (input: RefrigerationEquipmentCreateInput) => {
    if (!runtime.repository) return;
    setCreateBusy(true);
    setCreateError(null);
    try {
      const created = await runtime.repository.create(input);
      catalogMutation.current += 1;
      setItems((current) => [...current.filter((item) => item.id !== created.id), created]);
      setCreateOpen(false);
      setCreateInitialValue(null);
      setNotice({
        tone: "success",
        message:
          createIntent === "duplicate"
            ? `${created.name} створено як незалежну копію.`
            : `${created.name} додано до каталогу.`,
        // #2036: the next step right away — open the new cabinet with «Додати датчики» open
        action: {
          href: `/refrigeration/${encodeURIComponent(created.id)}?add=sensors`,
          label: "Додати датчики →",
        },
      });
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Обладнання не створено.");
    } finally {
      setCreateBusy(false);
    }
  };

  const deleteEquipment = async () => {
    if (!runtime.repository || !deleteTarget) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await runtime.repository.remove(deleteTarget.id, deleteTarget.version);
      catalogMutation.current += 1;
      setItems((current) => current.filter((item) => item.id !== deleteTarget.id));
      setNotice({ tone: "success", message: `${deleteTarget.name} видалено з каталогу.` });
      setDeleteTarget(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Обладнання не видалено.");
    } finally {
      setDeleteBusy(false);
    }
  };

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
        <main className="p-4 xl:p-6">
          <div className="mx-auto max-w-[1800px]">
            <div className="mb-5 flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
              <div>
                <p className="text-[10px] font-semibold tracking-[0.2em] text-cyan-300 uppercase">
                  Пілотний моніторинг
                </p>
                <h1 className="mt-2 text-2xl font-semibold text-white">Холодильне обладнання</h1>
                <p className="mt-2 max-w-2xl text-sm text-slate-400">
                  Ваші холодильні вітрини, їхні датчики та температури.
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <label className="flex min-w-72 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.035] px-3 py-2.5">
                  <Search className="h-4 w-4 text-slate-500" />
                  <span className="sr-only">Пошук обладнання</span>
                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Пошук обладнання"
                    className="w-full bg-transparent text-sm outline-none placeholder:text-slate-600"
                  />
                </label>

                {chambers.length ? (
                  <select
                    aria-label="Фільтр за кліматичною камерою"
                    value={chamber}
                    onChange={(event) => setChamber(event.target.value)}
                    className={selectClass}
                  >
                    <option value="all">Усі кліматичні камери</option>
                    {chambers.map((item) => (
                      <option key={item.id} value={item.nodeId}>
                        {item.name} · {item.code}
                      </option>
                    ))}
                  </select>
                ) : null}

                <select
                  aria-label="Фільтр за станом"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as StatusFilter)}
                  className={selectClass}
                >
                  <option value="all">Усі стани</option>
                  <option value="normal">Норма</option>
                  <option value="warning">Попередження</option>
                  <option value="alarm">Тривога</option>
                  <option value="offline">Немає зв’язку</option>
                </select>

                <select
                  aria-label="Фільтр за станом експлуатації"
                  value={lifecycle}
                  onChange={(event) => setLifecycle(event.target.value as LifecycleFilter)}
                  className={selectClass}
                >
                  <option value="all">Будь-який стан експлуатації</option>
                  <option value="active">Активне</option>
                  <option value="maintenance">Обслуговування</option>
                  <option value="retired">Виведене</option>
                </select>

                {/* #1982: temperatures of several cabinets on one chart */}
                <Link href="/refrigeration/compare" className="secondary-button gap-2">
                  <LineChart className="h-4 w-4" />
                  Порівняти вітрини
                </Link>

                {canManage ? (
                  <button type="button" onClick={openCreate} className="primary-button gap-2">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Додати вітрину
                  </button>
                ) : null}
              </div>
            </div>

            {notice ? <NoticeBanner notice={notice} /> : null}

            {loading ? (
              <section
                className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3"
                aria-label="Завантаження обладнання"
              >
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="h-[418px] animate-pulse rounded-2xl border border-white/[0.06] bg-white/[0.025]"
                  />
                ))}
              </section>
            ) : equipment.length > 0 ? (
              <section
                className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3"
                aria-label="Перелік холодильного обладнання"
              >
                {equipment.map((item) => (
                  <EquipmentCard
                    key={item.id}
                    item={item}
                    chamberName={
                      item.nodeId
                        ? (chamberByNodeId.get(item.nodeId)?.name ?? `Кліматична камера ${item.nodeId}`)
                        : null
                    }
                    canManage={canManage}
                    controllerSummary={controllerByEquipmentId.get(item.id) ?? null}
                    controllerSummaryState={controllerSummaryState}
                    onDuplicate={() => openDuplicate(item)}
                    onDelete={() => {
                      setDeleteError(null);
                      setDeleteTarget(item);
                    }}
                  />
                ))}
              </section>
            ) : (
              <EmptyState catalogEmpty={items.length === 0} canManage={canManage} onCreate={openCreate} />
            )}
          </div>
        </main>
      </div>

      {createOpen ? (
        <CreateEquipmentDialog
          open
          busy={createBusy}
          error={createError}
          nodeOptions={nodeOptions}
          initialValue={createInitialValue}
          intent={createIntent}
          existingCodes={items.map((item) => item.code)}
          onClose={() => {
            if (!createBusy) {
              setCreateOpen(false);
              setCreateInitialValue(null);
            }
          }}
          onSubmit={createEquipment}
        />
      ) : null}

      <DeleteEquipmentDialog
        equipment={deleteTarget}
        busy={deleteBusy}
        error={deleteError}
        onClose={() => {
          if (!deleteBusy) setDeleteTarget(null);
        }}
        onConfirm={deleteEquipment}
      />
    </div>
  );
}

function equipmentAtTime(item: RefrigerationEquipment, now: number): RefrigerationEquipment {
  if (item.assignedSensors === undefined || item.onlineSensors === 0) return item;
  const validUntil = Date.parse(item.sensorSummaryValidUntil ?? "");
  if (!Number.isFinite(validUntil) || now >= validUntil) {
    return { ...item, onlineSensors: 0, averageTemperatureC: 0 };
  }
  return item.status === "offline" ? { ...item, status: "normal" } : item;
}

function EquipmentCard({
  item,
  chamberName,
  canManage,
  controllerSummary,
  controllerSummaryState,
  onDuplicate,
  onDelete,
}: {
  item: RefrigerationEquipment;
  chamberName: string | null;
  canManage: boolean;
  controllerSummary: RefrigerationControllerSummary | null;
  controllerSummaryState: ControllerSummaryState;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <article className="group overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a1b33]/85 shadow-[0_18px_45px_rgba(0,0,0,.18)] transition hover:-translate-y-0.5 hover:border-cyan-300/20">
      <div className="relative h-24 overflow-hidden border-b border-white/[0.07] bg-[radial-gradient(circle_at_50%_20%,rgba(34,211,238,.13),transparent_45%),linear-gradient(145deg,#0c2440,#071528)]">
        <div className="absolute inset-x-[12%] top-[16%] bottom-0 rounded-t-2xl border border-slate-500/30 bg-[linear-gradient(90deg,#101b26_0_3%,#23384a_3%_49%,#0f1a25_49%_52%,#23384a_52%_97%,#101b26_97%)] shadow-[0_0_40px_rgba(34,211,238,.06)]">
          {[22, 43, 64, 85].map((top) => (
            <div
              key={top}
              className="absolute right-[4%] left-[4%] h-px bg-cyan-200/25"
              style={{ top: `${top}%` }}
            />
          ))}
        </div>
        <div className="absolute top-3 left-3 flex max-w-[60%] items-center gap-2 rounded-full border border-cyan-300/15 bg-slate-950/65 px-3 py-1.5 text-[11px] leading-4 break-words text-cyan-200 backdrop-blur">
          <Snowflake className="h-3.5 w-3.5" />
          {item.type}
        </div>
        <span
          className={`absolute top-3 right-3 rounded-full border px-2.5 py-1 text-[11px] leading-4 font-medium backdrop-blur ${lifecycleStyles[item.lifecycleStatus]}`}
        >
          {lifecycleLabels[item.lifecycleStatus]}
        </span>
      </div>

      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base leading-6 font-semibold break-words text-white">
              {/* #2023: the cabinet name itself opens the cabinet */}
              <Link
                href={`/refrigeration/${item.id}`}
                tabIndex={-1}
                className="underline-offset-4 hover:text-cyan-100 hover:underline"
              >
                {item.name}
              </Link>
            </h2>
            <p className="mt-1 text-xs leading-5 break-words text-slate-300">{item.location}</p>
            {chamberName ? (
              <p className="mt-1 text-xs leading-5 break-words text-cyan-200/85">{chamberName}</p>
            ) : null}
          </div>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] leading-4 font-medium ${statusStyles[item.status]}`}
          >
            {statusLabels[item.status]}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-1.5 sm:gap-2">
          <Metric
            icon={Thermometer}
            label="Середня"
            value={
              item.onlineSensors > 0
                ? `${Intl.NumberFormat("uk-UA", { maximumFractionDigits: 1 }).format(item.averageTemperatureC)} °C`
                : "—"
            }
          />
          <Metric
            icon={Wifi}
            label="Датчики"
            value={`${item.onlineSensors} із ${item.assignedSensors ?? item.sensors.length} на зв’язку`}
          />
          <Metric icon={AlertTriangle} label="Тривоги" value={String(item.activeAlarms)} />
        </div>

        {controllerSummary ? (
          <ControllerStatusLine summary={controllerSummary} />
        ) : controllerSummaryState !== "ready" ? (
          <div
            role={controllerSummaryState === "error" ? "alert" : "status"}
            className="mt-3 rounded-xl border border-white/[0.06] bg-[#06142a]/65 px-3 py-2 text-xs leading-5 text-slate-300"
          >
            {controllerSummaryState === "loading"
              ? "Завантаження стану контролера…"
              : "Стан контролера недоступний"}
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-[#06142a]/65 px-3 py-2 text-xs leading-5">
            <span className="text-slate-500">○</span>
            <span className="font-medium text-slate-300">Контролер не підключено</span>
            {canManage && item.lifecycleStatus !== "retired" ? (
              <Link
                // #2036: the cabinet's Контролер tab binds a controller that already sends data in one step
                href={`/refrigeration/${encodeURIComponent(item.id)}?connect=controller`}
                className="ml-auto font-medium text-cyan-300 hover:text-cyan-200 focus:ring-2 focus:ring-cyan-300 focus:outline-none"
              >
                Підключити контролер →
              </Link>
            ) : null}
          </div>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-3">
          <div className="min-w-0 basis-full text-xs leading-5 break-words text-slate-400 sm:basis-auto">
            <span className="text-slate-300">
              {item.manufacturer} {item.model}
            </span>
            <br />
            {item.code}
          </div>
          <div className="flex items-center gap-2">
            {canManage ? (
              <>
                <RefrigerationIconButton label={`Копіювати ${item.name}`} onClick={onDuplicate} size="lg">
                  <CopyPlus className="h-4 w-4" />
                </RefrigerationIconButton>
                <RefrigerationIconButton
                  label={`Видалити ${item.name}`}
                  onClick={onDelete}
                  tone="danger"
                  size="lg"
                >
                  <Trash2 className="h-4 w-4" />
                </RefrigerationIconButton>
              </>
            ) : null}
            <Link
              href={`/refrigeration/${item.id}`}
              aria-label={`Відкрити ${item.name}`}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-blue-400/20 bg-blue-500/10 px-3 text-sm font-medium text-blue-100 transition hover:bg-blue-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              Відкрити
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}

function ControllerStatusLine({ summary }: { summary: RefrigerationControllerSummary }) {
  const capturedMs = summary.lastSeenAt === null ? NaN : Date.parse(summary.lastSeenAt);
  const hasObservedTelemetry = Number.isFinite(capturedMs);
  const state =
    !hasObservedTelemetry || summary.controlState === null
      ? "—"
      : embracoControlStateLabel(summary.controlState);
  const speed =
    !hasObservedTelemetry || summary.compressorSpeedRpm === null
      ? "—"
      : `${Math.round(summary.compressorSpeedRpm)} об/хв`;
  const recordedAt = hasObservedTelemetry
    ? new Intl.DateTimeFormat("uk-UA", {
        timeZone: "Europe/Kyiv",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      }).format(capturedMs)
    : null;

  return (
    <div
      data-testid={`controller-summary-${summary.equipmentId}`}
      className="mt-3 min-w-0 rounded-xl border border-white/[0.06] bg-[#06142a]/65 px-3 py-2.5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5">
        <span className="font-semibold text-slate-200">Збережений стан Embraco</span>
        <span className="break-words text-cyan-200">{state}</span>
        <span className="ml-auto text-slate-200 tabular-nums">{speed}</span>
      </div>
      {recordedAt ? (
        <p className="mt-1 text-[11px] leading-4 text-slate-400">
          Останній збережений запис:{" "}
          <time dateTime={summary.lastSeenAt ?? undefined}>{recordedAt} (Київ)</time>
        </p>
      ) : (
        <p className="mt-1 text-[11px] leading-4 text-slate-400">Збережені показники контролера відсутні</p>
      )}
    </div>
  );
}

function NoticeBanner({ notice }: { notice: Exclude<Notice, null> }) {
  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      className={`mb-4 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
        notice.tone === "success"
          ? "border-emerald-400/20 bg-emerald-400/10 text-emerald-200"
          : "border-rose-400/20 bg-rose-400/10 text-rose-200"
      }`}
    >
      {notice.tone === "success" ? (
        <CheckCircle2 className="h-4 w-4 shrink-0" />
      ) : (
        <AlertCircle className="h-4 w-4 shrink-0" />
      )}
      <span>{notice.message}</span>
      {notice.action ? (
        <Link
          href={notice.action.href}
          className="ml-auto shrink-0 font-semibold text-cyan-200 underline-offset-2 hover:underline focus:ring-2 focus:ring-cyan-300 focus:outline-none"
        >
          {notice.action.label}
        </Link>
      ) : null}
    </div>
  );
}

function EmptyState({
  catalogEmpty,
  canManage,
  onCreate,
}: {
  catalogEmpty: boolean;
  canManage: boolean;
  onCreate: () => void;
}) {
  return (
    <section className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-6 py-16 text-center">
      <Snowflake className="mx-auto h-8 w-8 text-slate-600" />
      <h2 className="mt-4 text-sm font-semibold text-slate-200">
        {catalogEmpty ? "Каталог холодильного обладнання порожній" : "Обладнання не знайдено"}
      </h2>
      <p className="mt-2 text-xs text-slate-500">
        {catalogEmpty ? "Додайте першу вітрину або холодильну камеру." : "Змініть пошук або активні фільтри."}
      </p>
      {catalogEmpty && canManage ? (
        <button type="button" onClick={onCreate} className="primary-button mx-auto mt-5 gap-2">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Додати першу вітрину
        </button>
      ) : null}
    </section>
  );
}

function Metric({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-white/[0.06] bg-white/[0.025] p-2.5 sm:p-3">
      <Icon className="h-4 w-4 text-cyan-300" />
      <p className="mt-2 text-[11px] leading-4 font-medium text-slate-300">{label}</p>
      <p className="mt-1 text-sm font-semibold break-words text-slate-100 tabular-nums">{value}</p>
    </div>
  );
}

const selectClass =
  "min-h-11 rounded-xl border border-white/10 bg-[#0a1c35] px-3 py-2.5 text-sm text-slate-300 outline-none focus:border-cyan-300/35";
