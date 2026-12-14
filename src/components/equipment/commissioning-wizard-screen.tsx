"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Cable,
  Check,
  ClipboardCheck,
  Cpu,
  LoaderCircle,
  RadioTower,
  Save,
  ShieldCheck,
  Unplug,
} from "lucide-react";

import { SecurityGate } from "@/components/dashboard/security-gate";
import { Rs485AdapterFinder } from "@/components/equipment/rs485-adapter-finder";
import { Rs485AddressSearch } from "@/components/equipment/rs485-address-search";
import { QuickDeviceSetup } from "@/components/equipment/quick-device-setup";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import type { RefrigerationEquipment } from "@/data/refrigeration";
import {
  CommissioningRepositoryError,
  createCommissioningIdempotencyKey,
  type CommissioningActivationAttempt,
  type CommissioningActivationPlan,
  type CommissioningConnection,
  type CommissioningConnectionInventory,
  type CommissioningPreflightAttempt,
  type CommissioningRepository,
  type CommissioningSession,
  type CommissioningSessionWrite,
  type SupportedDeviceProfile,
} from "@/features/equipment/commissioning-repository";
import { activationStateText, bindingKindText } from "@/features/equipment/commissioning-operator-copy";
import {
  rememberWizardStep,
  takeRememberedWizardStep,
} from "@/features/equipment/commissioning-wizard-memory";
import { factoryUnitId } from "@/features/equipment/factory-unit-id";
import { createEquipmentRegistryRuntime } from "@/features/equipment/runtime";
import {
  CONNECTION_FAILURE_POLLS,
  reconcileLiveConnection,
  reconcileLiveConnectionTolerant,
  useLiveConnections,
} from "@/features/equipment/use-live-connections";
import {
  confirmLeaveIfUnsaved,
  isLeaveConfirmed,
  useUnsavedChanges,
} from "@/features/navigation/unsaved-changes";
import { useDashboardSecurity } from "@/hooks/use-dashboard-security";

const steps = [
  { label: "Пристрій", icon: Cpu },
  { label: "Підключення", icon: Cable },
  { label: "Профіль", icon: RadioTower },
  { label: "Прив'язка до обладнання", icon: Unplug },
  { label: "Перевірка чернетки", icon: ClipboardCheck },
] as const;

const emptyDraft: CommissioningSessionWrite = {
  deviceClass: "temperature-controller",
  manufacturer: "",
  model: "",
  profileId: null,
  nodeId: null,
  busId: null,
  stableTransportIdentifier: null,
  unitId: null,
  ipAddress: null,
  targetEquipmentKey: null,
};

export function CommissioningWizardScreen({ commissioningId }: { commissioningId: string | null }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const security = useDashboardSecurity();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [advanced, setAdvanced] = useState(
    Boolean(commissioningId) || Boolean(searchParams.get("target")) || searchParams.get("advanced") === "1",
  );
  const [unsupportedChoice, setUnsupportedChoice] = useState(false);
  const [profiles, setProfiles] = useState<SupportedDeviceProfile[]>([]);
  const [connections, setConnections] = useState<CommissioningConnectionInventory | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionRepository, setConnectionRepository] = useState<CommissioningRepository | null>(null);
  const [equipment, setEquipment] = useState<RefrigerationEquipment[]>([]);
  const [session, setSession] = useState<CommissioningSession | null>(null);
  const [loadedRepository, setLoadedRepository] = useState<CommissioningRepository | null>(null);
  const [draft, setDraft] = useState<CommissioningSessionWrite>(emptyDraft);
  // #1923: input of the operator that is not on the server yet. Only the operator's own edits count: the
  // adapter list poll changes the draft too, and that must never raise a question when the operator leaves.
  const [edited, setEdited] = useState(false);
  /** The operator changed the draft. */
  const editDraft = useCallback<Dispatch<SetStateAction<CommissioningSessionWrite>>>((update) => {
    setEdited(true);
    setDraft(update);
  }, []);
  /** The draft now equals what the server holds (loaded, saved, cancelled or refreshed). */
  const syncDraft = useCallback((next: CommissioningSessionWrite) => {
    setEdited(false);
    setDraft(next);
  }, []);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [addressSearchBusy, setAddressSearchBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preflight, setPreflight] = useState<CommissioningPreflightAttempt | null>(null);
  const [preflightLoadKey, setPreflightLoadKey] = useState<string | null>(null);
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [preflightError, setPreflightError] = useState<string | null>(null);
  const [activationPlan, setActivationPlan] = useState<CommissioningActivationPlan | null>(null);
  const [activation, setActivation] = useState<CommissioningActivationAttempt | null>(null);
  const [activationLoadKey, setActivationLoadKey] = useState<string | null>(null);
  const [activationBusy, setActivationBusy] = useState(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);
  const preflightIdempotencyKey = useRef<string | null>(null);
  const activationIdempotencyKey = useRef<string | null>(null);
  const organizationId = security.membership?.organizationId ?? null;
  const runtime = useMemo(
    () => createEquipmentRegistryRuntime({ organizationId: organizationId ?? undefined }),
    [organizationId],
  );
  const repository = runtime.commissioningRepository;
  const activeRepository = useRef(repository);
  const canManage = security.membership?.permissions.includes("equipment.manage") ?? false;

  // #1923: the sidebar, the top bar and the back link ask before the operator's unsaved input is dropped
  const unsavedInput = edited && canManage;
  useUnsavedChanges(unsavedInput);
  useEffect(() => {
    if (!unsavedInput) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      // #2208: the question was already answered on Back
      if (isLeaveConfirmed()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [unsavedInput]);

  useLayoutEffect(() => {
    activeRepository.current = repository;
  }, [repository]);

  // #1923: a single slow or failed poll must not abort a running address scan or clear the selection.
  // Counters live outside state updaters (StrictMode may run an updater twice) and belong to one repository.
  const connectionFailures = useRef(0);
  const adapterMissingPolls = useRef(0);
  const pollRepository = useRef(repository);
  const draftRef = useRef(draft);
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const pollFor = (current: typeof repository) => {
    if (pollRepository.current !== current) {
      pollRepository.current = current;
      connectionFailures.current = 0;
      adapterMissingPolls.current = 0;
    }
  };
  const receiveConnections = (inventory: CommissioningConnectionInventory) => {
    pollFor(repository);
    connectionFailures.current = 0;
    setConnections((previous) =>
      JSON.stringify(previous) === JSON.stringify(inventory) ? previous : inventory,
    );
    setConnectionError(null);
    setConnectionRepository(repository);
    const seen = draftRef.current;
    const next = reconcileLiveConnectionTolerant(seen, inventory, adapterMissingPolls.current);
    adapterMissingPolls.current = next.missingPolls;
    if (next.draft !== seen) {
      // clear only the connection the decision was made about (the operator may have picked another since)
      setDraft((current) =>
        current.busId === seen.busId && current.stableTransportIdentifier === seen.stableTransportIdentifier
          ? reconcileLiveConnection(current, inventory)
          : current,
      );
    }
  };
  // #1923: an unfinished quick add survives a reload or Back instead of being created a second time; it is
  // restored inside the initial load below, so initialization can never overwrite it
  const quickKey = organizationId ? `nexolab.quick-commissioning.${organizationId}` : null;
  const [resumedQuickId, setResumedQuickId] = useState<string | null>(null);
  useLiveConnections(
    repository,
    security.state === "ready" && Boolean(organizationId && runtime.equipmentRepository),
    receiveConnections,
    (cause) => {
      pollFor(repository);
      connectionFailures.current += 1;
      // keep the last good adapter list (and any running scan) through short outages, but never show a list
      // that another organization's repository supplied
      if (connectionFailures.current >= CONNECTION_FAILURE_POLLS || connectionRepository !== repository) {
        setConnections(null);
      }
      setConnectionError(message(cause));
      setConnectionRepository(repository);
    },
  );

  useEffect(() => {
    if (security.state !== "ready" || !organizationId || !repository || !runtime.equipmentRepository) return;
    const controller = new AbortController();
    const target = normalize(searchParams.get("target"));
    const quickMode = !commissioningId && !target && searchParams.get("advanced") !== "1";
    const storageKey = `nexolab.quick-commissioning.${organizationId}`;
    void Promise.all([
      repository.listProfiles(controller.signal),
      runtime.equipmentRepository.list().catch(() => []),
      commissioningId
        ? repository.getSession(commissioningId, controller.signal)
        : quickMode
          ? restoreQuickSession(repository, storageKey, controller.signal)
          : Promise.resolve(null),
    ])
      .then(([loadedProfiles, loadedEquipment, loadedSession]) => {
        if (controller.signal.aborted) return;
        setResumedQuickId(!commissioningId && loadedSession ? loadedSession.id : null);
        setProfiles(loadedProfiles);
        setEquipment(loadedEquipment.filter((item) => item.lifecycleStatus !== "retired"));
        setSession(loadedSession);
        setUnsupportedChoice(Boolean(loadedSession?.lifecycle === "unsupported" && !loadedSession.profileId));
        if (loadedSession) {
          syncDraft(sessionToWrite(loadedSession));
        } else {
          syncDraft({ ...emptyDraft, targetEquipmentKey: target });
          idempotencyKey.current = null;
        }
        // #2199: a record that was saved a moment ago on another step reopens on that step, once
        setStep(loadedSession ? takeRememberedWizardStep(loadedSession.id, steps.length) : 0);
        setError(null);
        setLoadedRepository(repository);
        setLoadState("ready");
        setBusy(false);
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setProfiles([]);
        setEquipment([]);
        setSession(null);
        setUnsupportedChoice(false);
        syncDraft(emptyDraft);
        setLoadedRepository(repository);
        setLoadState("error");
        setBusy(false);
        setError(message(cause));
      });
    return () => controller.abort();
  }, [
    commissioningId,
    organizationId,
    repository,
    runtime.equipmentRepository,
    searchParams,
    security.state,
    syncDraft,
  ]);

  useEffect(() => {
    if (security.state !== "ready" || !organizationId || !repository || !commissioningId) return;
    const controller = new AbortController();
    const operationRepository = repository;
    const loadKey = `${organizationId}:${commissioningId}`;
    void repository
      .getLatestPreflight(commissioningId, controller.signal)
      .then((attempt) => {
        if (!controller.signal.aborted && activeRepository.current === operationRepository) {
          setPreflight(attempt);
          setPreflightError(null);
          setPreflightLoadKey(loadKey);
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || activeRepository.current !== operationRepository) return;
        setPreflight(null);
        setPreflightError(
          cause instanceof CommissioningRepositoryError && cause.status === 404 ? null : message(cause),
        );
        setPreflightLoadKey(loadKey);
      });
    return () => controller.abort();
  }, [commissioningId, organizationId, repository, security.state]);

  useEffect(() => {
    if (
      security.state !== "ready" ||
      !organizationId ||
      !repository ||
      !commissioningId ||
      !session ||
      session.id !== commissioningId
    )
      return;
    const controller = new AbortController();
    const operationRepository = repository;
    const loadKey = `${organizationId}:${commissioningId}`;
    const sessionProfile = profiles.find((item) => item.id === session.profileId) ?? null;
    if (sessionProfile?.activationSupported !== true) return () => controller.abort();
    void Promise.allSettled([
      repository.getActivationPlan(commissioningId, controller.signal),
      repository.getLatestActivation(commissioningId, controller.signal),
    ]).then(([planResult, activationResult]) => {
      if (controller.signal.aborted || activeRepository.current !== operationRepository) return;
      setActivationPlan(planResult.status === "fulfilled" ? planResult.value : null);
      setActivation(activationResult.status === "fulfilled" ? activationResult.value : null);
      const failures = [
        planResult.status === "rejected" ? planResult.reason : null,
        activationResult.status === "rejected" ? activationResult.reason : null,
      ].filter((cause) => !expectedActivationAbsence(cause));
      setActivationError(failures.length ? message(failures[0]) : null);
      setActivationLoadKey(loadKey);
    });
    return () => controller.abort();
  }, [commissioningId, organizationId, profiles, repository, security.state, session]);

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

  if (security.mode === "demo" || !security.membership) {
    return (
      <Unavailable message="Введення в експлуатацію доступне лише після входу в локальну систему NEXOLAB." />
    );
  }

  if (!repository || !runtime.equipmentRepository) {
    return (
      <Unavailable message={runtime.error ?? "Локальний API чернеток комісіонування не налаштований."} />
    );
  }

  const loadIsCurrent = loadedRepository === repository;
  const visibleLoadState = loadIsCurrent ? loadState : "loading";
  const visibleSession = loadIsCurrent ? session : null;
  const visibleConnections = connectionRepository === repository ? connections : null;
  const visibleConnectionError = connectionRepository === repository ? connectionError : null;
  const cancelled = visibleSession?.lifecycle === "cancelled";
  const currentPreflightLoadKey =
    visibleSession && organizationId ? `${organizationId}:${visibleSession.id}` : null;
  const visiblePreflight = preflightLoadKey === currentPreflightLoadKey ? preflight : null;
  const visiblePreflightError = preflightLoadKey === currentPreflightLoadKey ? preflightError : null;
  const visibleActivationPlan = activationLoadKey === currentPreflightLoadKey ? activationPlan : null;
  const visibleActivation = activationLoadKey === currentPreflightLoadKey ? activation : null;
  const visibleActivationError = activationLoadKey === currentPreflightLoadKey ? activationError : null;
  const workflowLocked =
    visibleSession?.lifecycle === "pending_activation" || visibleSession?.lifecycle === "active";

  const selectProfile = (profileId: string) => {
    if (profileId === "unsupported") {
      setUnsupportedChoice(true);
      setStep(0);
      editDraft((current) => ({ ...current, profileId: null, manufacturer: "", model: "" }));
      return;
    }
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) return;
    setUnsupportedChoice(false);
    editDraft((current) => ({
      ...current,
      profileId: profile.id,
      deviceClass: profile.deviceClass,
      manufacturer: profile.manufacturer,
      model: profile.models[0] ?? "",
      unitId: factoryUnitId(profile.id) ?? (current.profileId === profile.id ? current.unitId : null),
    }));
  };

  const save = async () => {
    if (cancelled || workflowLocked || !canManage) return;
    if (!draft.deviceClass.trim() || !draft.manufacturer.trim() || !draft.model.trim()) {
      setError("Вкажіть клас, виробника і модель пристрою.");
      setStep(0);
      return;
    }
    setBusy(true);
    setError(null);
    const operationRepository = repository;
    try {
      const saved = visibleSession
        ? await repository.updateSession(visibleSession.id, normalizedDraft(draft), visibleSession.version)
        : await repository.createSession(normalizedDraft(draft), ensureIdempotencyKey(idempotencyKey));
      if (activeRepository.current !== operationRepository) return;
      setSession(saved);
      setUnsupportedChoice(saved.lifecycle === "unsupported" && !saved.profileId);
      syncDraft(sessionToWrite(saved));
      if (!commissioningId) {
        rememberWizardStep(saved.id, step);
        router.replace(`/equipment/onboarding/${encodeURIComponent(saved.id)}`);
      }
    } catch (cause: unknown) {
      if (activeRepository.current !== operationRepository) return;
      setError(message(cause));
    } finally {
      if (activeRepository.current === operationRepository) setBusy(false);
    }
  };

  const completeDiscoveryOnlyOnboarding = async () => {
    if (cancelled || workflowLocked || !canManage) return;
    const currentProfile = profiles.find((item) => item.id === draft.profileId) ?? null;
    if (!currentProfile || currentProfile.activationSupported || unsupportedChoice) return;
    if (!draft.deviceClass.trim() || !draft.manufacturer.trim() || !draft.model.trim()) {
      setError("Вкажіть клас, виробника і модель пристрою.");
      setStep(0);
      return;
    }

    setBusy(true);
    setPreflightBusy(true);
    setError(null);
    setPreflightError(null);
    const operationRepository = repository;
    try {
      const saved = visibleSession
        ? await repository.updateSession(visibleSession.id, normalizedDraft(draft), visibleSession.version)
        : await repository.createSession(normalizedDraft(draft), ensureIdempotencyKey(idempotencyKey));
      if (activeRepository.current !== operationRepository) return;
      setSession(saved);
      syncDraft(sessionToWrite(saved));
      if (!commissioningId) {
        rememberWizardStep(saved.id, step);
        router.replace(`/equipment/onboarding/${encodeURIComponent(saved.id)}`);
      }

      if (saved.lifecycle === "verified") return;
      if (saved.lifecycle !== "ready_for_preflight") {
        setError("Заповніть підключення, адресу Modbus і вітрину перед перевіркою читанням.");
        return;
      }

      const result = await repository.runPreflight(
        saved.id,
        saved.version,
        ensureIdempotencyKey(preflightIdempotencyKey),
      );
      const refreshed = await repository.getSession(saved.id);
      if (activeRepository.current !== operationRepository) return;
      setSession(refreshed);
      syncDraft(sessionToWrite(refreshed));
      setPreflight(result);
      setPreflightLoadKey(`${organizationId}:${saved.id}`);
      preflightIdempotencyKey.current = null;
      if (result.result !== "passed" || refreshed.lifecycle !== "verified") {
        setPreflightError("Перевірка лише читанням не пройдена. Контролер не додано до реєстру.");
      }
    } catch (cause: unknown) {
      if (activeRepository.current !== operationRepository) return;
      setPreflightError(message(cause));
    } finally {
      if (activeRepository.current === operationRepository) {
        setBusy(false);
        setPreflightBusy(false);
      }
    }
  };

  const cancel = async () => {
    if (!visibleSession || cancelled || workflowLocked || !canManage) return;
    setBusy(true);
    setError(null);
    const operationRepository = repository;
    try {
      const saved = await repository.cancelSession(visibleSession.id, visibleSession.version);
      if (activeRepository.current !== operationRepository) return;
      setSession(saved);
      syncDraft(sessionToWrite(saved));
    } catch (cause: unknown) {
      if (activeRepository.current !== operationRepository) return;
      setError(message(cause));
    } finally {
      if (activeRepository.current === operationRepository) setBusy(false);
    }
  };

  const runPreflight = async () => {
    if (!visibleSession || visibleSession.lifecycle !== "ready_for_preflight" || !canManage) return;
    setPreflightBusy(true);
    setPreflightError(null);
    const operationRepository = repository;
    try {
      const result = await repository.runPreflight(
        visibleSession.id,
        visibleSession.version,
        ensureIdempotencyKey(preflightIdempotencyKey),
      );
      const refreshed = await repository.getSession(visibleSession.id);
      let plan: CommissioningActivationPlan | null = null;
      let planError: string | null = null;
      const currentProfile = profiles.find((item) => item.id === visibleSession.profileId) ?? null;
      if (result.result === "passed" && currentProfile?.activationSupported === true) {
        try {
          plan = await repository.getActivationPlan(visibleSession.id);
        } catch (cause: unknown) {
          planError = message(cause);
        }
      }
      if (activeRepository.current !== operationRepository) return;
      setSession(refreshed);
      syncDraft(sessionToWrite(refreshed));
      setPreflight(result);
      setPreflightLoadKey(`${organizationId}:${visibleSession.id}`);
      setActivationPlan(plan);
      setActivationLoadKey(`${organizationId}:${visibleSession.id}`);
      setActivationError(planError);
      preflightIdempotencyKey.current = null;
    } catch (cause: unknown) {
      if (activeRepository.current !== operationRepository) return;
      setPreflightError(message(cause));
    } finally {
      if (activeRepository.current === operationRepository) setPreflightBusy(false);
    }
  };

  const runActivation = async () => {
    const currentProfile = profiles.find((item) => item.id === visibleSession?.profileId) ?? null;
    if (
      !visibleSession ||
      !["verified", "activation_failed", "rolled_back"].includes(visibleSession.lifecycle) ||
      !canManage ||
      currentProfile?.activationSupported !== true
    )
      return;
    setActivationBusy(true);
    setActivationError(null);
    const operationRepository = repository;
    try {
      const result = await repository.runActivation(
        visibleSession.id,
        visibleSession.version,
        ensureIdempotencyKey(activationIdempotencyKey),
      );
      if (activeRepository.current !== operationRepository) return;
      setActivation(result);
      setActivationPlan(result.plan);
      setActivationLoadKey(`${organizationId}:${visibleSession.id}`);
      activationIdempotencyKey.current = null;
      const refreshed = await repository.getSession(visibleSession.id);
      if (activeRepository.current !== operationRepository) return;
      setSession(refreshed);
      syncDraft(sessionToWrite(refreshed));
    } catch (cause: unknown) {
      if (activeRepository.current !== operationRepository) return;
      setActivationError(message(cause));
    } finally {
      if (activeRepository.current === operationRepository) setActivationBusy(false);
    }
  };

  const selectedProfile = profiles.find((profile) => profile.id === draft.profileId) ?? null;
  const discoveryOnlyVerified =
    visibleSession?.lifecycle === "verified" && selectedProfile?.activationSupported === false;
  const selectedEquipment = equipment.find((item) => item.id === draft.targetEquipmentKey) ?? null;
  const unsupported =
    unsupportedChoice ||
    (!draft.profileId && (visibleSession?.lifecycle === "unsupported" || draft.manufacturer !== ""));

  return (
    <div className="min-h-screen bg-[#06142a] text-slate-100">
      <Sidebar
        security={security}
        open={sidebarOpen}
        activeItem="Обладнання"
        onClose={() => setSidebarOpen(false)}
        onSelect={() => undefined}
      />
      <div className="platform-content min-h-screen">
        <Topbar
          title={advanced ? "Налаштування підключення" : "Додати прилад"}
          onMenuOpen={() => setSidebarOpen(true)}
          showCreateSession={false}
          securitySession={security.session}
          selectedMembership={security.membership}
          onOrganizationChange={security.selectOrganization}
          onSignOut={() => void security.signOut().then(() => router.replace("/login"))}
        />
        <main className="p-3 sm:p-4 xl:p-5">
          <div className="mx-auto max-w-[1900px]">
            <header className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.07] bg-[#091a31]/85 p-3">
              <Link
                href="/equipment?section=connections"
                aria-label="Назад до підключень"
                onClick={(event) => {
                  if (!confirmLeaveIfUnsaved()) event.preventDefault();
                }}
                className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 text-slate-400 hover:text-white focus:ring-2 focus:ring-cyan-300 focus:outline-none"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
              <div className="min-w-0 flex-1">
                <p className="text-[9px] tracking-[0.16em] text-cyan-300 uppercase">Прилади та підключення</p>
                <h1 className="truncate text-base font-semibold text-white sm:text-lg">
                  {visibleSession ? `${visibleSession.manufacturer} ${visibleSession.model}` : "Новий прилад"}
                </h1>
              </div>
              <span className="rounded-full border border-amber-400/20 bg-amber-400/[0.07] px-3 py-1 text-[10px] text-amber-100">
                {visibleSession?.lifecycle === "active"
                  ? "Моніторинг активний (лише читання)"
                  : visibleSession?.lifecycle === "pending_activation"
                    ? "Очікує активації"
                    : visibleSession?.lifecycle === "verified" &&
                        selectedProfile?.activationSupported === false
                      ? "Перевірено · моніторинг вимкнено"
                      : "Моніторинг не активовано"}
              </span>
            </header>

            {visibleLoadState === "loading" ? (
              <div
                role="status"
                className="grid min-h-[420px] place-items-center rounded-3xl border border-white/[0.07] bg-[#08182e]/80 text-sm text-slate-400"
              >
                <span className="flex items-center gap-2">
                  <LoaderCircle className="h-4 w-4 animate-spin text-cyan-300" /> Завантаження чернетки…
                </span>
              </div>
            ) : null}
            {visibleLoadState === "error" ? <Unavailable message={error ?? "Чернетка недоступна."} /> : null}
            {visibleLoadState === "ready" && !advanced ? (
              <>
                {resumedQuickId && visibleSession?.id === resumedQuickId ? (
                  <p
                    role="status"
                    className="mx-auto mb-3 max-w-4xl rounded-xl border border-cyan-300/20 bg-cyan-400/[0.06] p-3 text-sm text-cyan-100"
                  >
                    Продовжуємо незавершене додавання приладу «
                    {visibleSession.displayName ?? visibleSession.model}». Виправте дані, якщо потрібно, або
                    почніть новий прилад.
                  </p>
                ) : null}
                <QuickDeviceSetup
                  key={`${organizationId}:${resumedQuickId ?? "new"}`}
                  initialSession={
                    resumedQuickId && visibleSession?.id === resumedQuickId ? visibleSession : null
                  }
                  repository={repository}
                  profiles={profiles}
                  inventory={visibleConnections}
                  inventoryError={visibleConnectionError}
                  draft={draft}
                  onDraft={editDraft}
                  onEdited={() => setEdited(true)}
                  hasUnsavedInput={unsavedInput}
                  onInventory={receiveConnections}
                  onSaved={(saved) => {
                    setSession(saved);
                    syncDraft(sessionToWrite(saved));
                    if (quickKey) {
                      // finished only when monitoring runs, or when the model cannot be activated and is verified
                      const savedProfile = profiles.find((item) => item.id === saved.profileId);
                      const finished =
                        saved.lifecycle === "active" ||
                        (saved.lifecycle === "verified" && savedProfile?.activationSupported === false);
                      if (!finished && QUICK_RESUMABLE.has(saved.lifecycle))
                        rememberQuickSession(quickKey, saved.id);
                      else forgetQuickSession(quickKey);
                    }
                  }}
                  onAdvanced={() => setAdvanced(true)}
                  onNew={() => {
                    if (quickKey) forgetQuickSession(quickKey);
                    setResumedQuickId(null);
                    setSession(null);
                    // the operator asked for an empty form: nothing of the previous one is left to lose
                    setEdited(false);
                  }}
                  canManage={canManage}
                />
              </>
            ) : null}
            {visibleLoadState === "ready" && advanced ? (
              <div className="grid gap-4 xl:grid-cols-[250px_minmax(0,1fr)_330px]">
                <aside className="rounded-3xl border border-white/[0.07] bg-[#08182e]/80 p-3 xl:sticky xl:top-24 xl:self-start">
                  <p className="px-2 pb-2 text-[9px] tracking-[0.16em] text-slate-500 uppercase">
                    Етапи чернетки
                  </p>
                  <nav aria-label="Етапи комісіонування" className="space-y-1">
                    {steps.map((item, index) => {
                      const Icon = item.icon;
                      const navigationBlocked = unsupported && index > 0;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          aria-current={step === index ? "step" : undefined}
                          disabled={navigationBlocked}
                          onClick={() => {
                            if (!navigationBlocked) setStep(index);
                          }}
                          className={`flex min-h-11 w-full items-center gap-3 rounded-xl border px-3 text-left text-xs transition focus:ring-2 focus:ring-cyan-300 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${step === index ? "border-cyan-300/20 bg-cyan-400/10 text-cyan-100" : "border-transparent text-slate-500 hover:bg-white/[0.035] hover:text-slate-200"}`}
                        >
                          <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg border border-white/[0.08] text-[9px]">
                            {index + 1}
                          </span>
                          <Icon className="h-4 w-4 shrink-0" /> {item.label}
                        </button>
                      );
                    })}
                  </nav>
                </aside>

                <section className="rounded-3xl border border-white/[0.07] bg-[#08182e]/80 p-4 sm:p-6">
                  {cancelled ? (
                    <div
                      role="status"
                      className="mb-5 flex items-start gap-2 rounded-xl border border-slate-400/20 bg-slate-400/[0.06] p-3 text-sm text-slate-300"
                    >
                      <Ban className="mt-0.5 h-4 w-4 shrink-0" /> Чернетку скасовано. Вона збережена для
                      аудиту та доступна лише для перегляду.
                    </div>
                  ) : null}
                  {error ? (
                    <div
                      role="alert"
                      className="mb-5 flex items-start gap-2 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-3 text-sm text-rose-200"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
                    </div>
                  ) : null}
                  <WizardStep
                    step={step}
                    draft={draft}
                    setDraft={editDraft}
                    profiles={profiles}
                    connections={visibleConnections}
                    connectionError={visibleConnectionError}
                    connectionRepository={connectionRepository === repository ? repository : null}
                    searchRunning={addressSearchBusy}
                    onSearchRunningChange={setAddressSearchBusy}
                    onConnectionsChanged={receiveConnections}
                    equipment={equipment}
                    selectedProfile={selectedProfile}
                    selectedEquipment={selectedEquipment}
                    unsupported={unsupported}
                    disabled={cancelled || workflowLocked || discoveryOnlyVerified || busy || !canManage}
                    onSelectProfile={selectProfile}
                  />

                  {visibleSession ? (
                    <>
                      {selectedProfile?.activationSupported === false && !visiblePreflight ? null : (
                        <PreflightPanel
                          session={visibleSession}
                          attempt={visiblePreflight}
                          busy={preflightBusy || addressSearchBusy}
                          error={visiblePreflightError}
                          canManage={canManage}
                          onRun={() => void runPreflight()}
                        />
                      )}
                      <ActivationPanel
                        session={visibleSession}
                        profile={selectedProfile}
                        plan={visibleActivationPlan}
                        attempt={visibleActivation}
                        busy={activationBusy || addressSearchBusy}
                        error={visibleActivationError}
                        canManage={canManage}
                        onRun={() => void runActivation()}
                      />
                    </>
                  ) : null}

                  {step === steps.length - 1 &&
                  selectedProfile?.activationSupported === false &&
                  !unsupported ? (
                    <div className="mt-5 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.04] p-3 text-xs leading-5 text-slate-300">
                      <span className="font-semibold text-cyan-100">Що станеться:</span> система збереже
                      чернетку, виконає безпечну перевірку лише читанням і після успіху покаже контролер у
                      реєстрі та на вибраній вітрині. Моніторинг, опитування і запис параметрів залишаться
                      вимкненими.
                    </div>
                  ) : null}

                  <div className="mt-7 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-5">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={step === 0}
                        onClick={() => setStep((value) => Math.max(0, value - 1))}
                        className={secondaryButton}
                      >
                        Назад
                      </button>
                      {step < steps.length - 1 ? (
                        <button
                          type="button"
                          disabled={unsupported}
                          onClick={() => {
                            if (!unsupported) setStep((value) => Math.min(steps.length - 1, value + 1));
                          }}
                          className={secondaryButton}
                        >
                          Далі
                        </button>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      {visibleSession &&
                      !cancelled &&
                      !workflowLocked &&
                      !discoveryOnlyVerified &&
                      canManage ? (
                        <button
                          type="button"
                          disabled={busy || preflightBusy || addressSearchBusy}
                          onClick={() => {
                            // #2100: the draft stays only for audit after cancelling
                            if (
                              !window.confirm("Скасувати чернетку підключення? Продовжити її буде неможливо.")
                            )
                              return;
                            void cancel();
                          }}
                          className="rounded-xl border border-rose-400/20 px-4 py-2 text-xs text-rose-200 hover:bg-rose-400/[0.07] disabled:opacity-50"
                        >
                          Скасувати чернетку
                        </button>
                      ) : null}
                      {!cancelled &&
                      !workflowLocked &&
                      !discoveryOnlyVerified &&
                      canManage &&
                      visibleSession?.lifecycle !== "verified" ? (
                        <button
                          type="button"
                          disabled={busy || preflightBusy || addressSearchBusy}
                          onClick={() => void save()}
                          className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-white/[0.05] disabled:opacity-50"
                        >
                          <Save className="h-4 w-4" />{" "}
                          {busy && !preflightBusy ? "Збереження…" : "Зберегти чернетку"}
                        </button>
                      ) : null}
                      {step === steps.length - 1 &&
                      !unsupported &&
                      selectedProfile?.activationSupported === false &&
                      !cancelled &&
                      !workflowLocked &&
                      canManage ? (
                        visibleSession?.lifecycle === "verified" ? (
                          <Link
                            href="/equipment"
                            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-400"
                          >
                            <Check className="h-4 w-4" /> Додано до реєстру · відкрити
                          </Link>
                        ) : (
                          <button
                            type="button"
                            disabled={busy || preflightBusy || addressSearchBusy}
                            onClick={() => void completeDiscoveryOnlyOnboarding()}
                            className="inline-flex items-center gap-2 rounded-xl bg-blue-500 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-400 disabled:opacity-50"
                          >
                            {preflightBusy ? (
                              <LoaderCircle className="h-4 w-4 animate-spin" />
                            ) : (
                              <ShieldCheck className="h-4 w-4" />
                            )}
                            {preflightBusy ? "Перевірка…" : "Перевірити та додати до реєстру"}
                          </button>
                        )
                      ) : null}
                    </div>
                  </div>
                </section>

                <CommissioningSummary
                  session={visibleSession}
                  draft={draft}
                  profile={selectedProfile}
                  equipment={selectedEquipment}
                  unsupported={unsupported}
                  preflight={visiblePreflight}
                />
              </div>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}

function WizardStep({
  step,
  draft,
  setDraft,
  profiles,
  connections,
  connectionError,
  connectionRepository,
  searchRunning,
  onSearchRunningChange,
  onConnectionsChanged,
  equipment,
  selectedProfile,
  selectedEquipment,
  unsupported,
  disabled,
  onSelectProfile,
}: {
  step: number;
  draft: CommissioningSessionWrite;
  setDraft: React.Dispatch<React.SetStateAction<CommissioningSessionWrite>>;
  profiles: SupportedDeviceProfile[];
  connections: CommissioningConnectionInventory | null;
  connectionError: string | null;
  connectionRepository: CommissioningRepository | null;
  searchRunning: boolean;
  onSearchRunningChange: (running: boolean) => void;
  onConnectionsChanged: (inventory: CommissioningConnectionInventory) => void;
  equipment: RefrigerationEquipment[];
  selectedProfile: SupportedDeviceProfile | null;
  selectedEquipment: RefrigerationEquipment | null;
  unsupported: boolean;
  disabled: boolean;
  onSelectProfile: (profileId: string) => void;
}) {
  if (step === 0)
    return (
      <DeviceStep
        draft={draft}
        setDraft={setDraft}
        profiles={profiles}
        disabled={disabled}
        onSelectProfile={onSelectProfile}
      />
    );
  if (step === 1)
    return (
      <ConnectionStep
        draft={draft}
        setDraft={setDraft}
        inventory={connections}
        inventoryError={connectionError}
        repository={connectionRepository}
        searchRunning={searchRunning}
        onSearchRunningChange={onSearchRunningChange}
        onInventoryChanged={onConnectionsChanged}
        profile={selectedProfile}
        disabled={disabled}
      />
    );
  if (step === 2) return <ProfileStep profile={selectedProfile} unsupported={unsupported} />;
  if (step === 3)
    return <BindingStep draft={draft} setDraft={setDraft} equipment={equipment} disabled={disabled} />;
  return (
    <ReviewStep
      draft={draft}
      profile={selectedProfile}
      equipment={selectedEquipment}
      unsupported={unsupported}
    />
  );
}

function DeviceStep({
  draft,
  setDraft,
  profiles,
  disabled,
  onSelectProfile,
}: {
  draft: CommissioningSessionWrite;
  setDraft: React.Dispatch<React.SetStateAction<CommissioningSessionWrite>>;
  profiles: SupportedDeviceProfile[];
  disabled: boolean;
  onSelectProfile: (profileId: string) => void;
}) {
  const custom = !draft.profileId;
  return (
    <StepFrame
      eyebrow="Крок 1"
      title="Ідентифікуйте пристрій"
      description="Оберіть лише репозиторно підтримувану сім’ю або збережіть невідому модель як unsupported."
    >
      <label className={labelClass}>
        Підтримуваний профіль
        <select
          disabled={disabled}
          value={draft.profileId ?? (draft.manufacturer ? "unsupported" : "")}
          onChange={(event) => onSelectProfile(event.target.value)}
          className={inputClass}
        >
          <option value="">Оберіть пристрій</option>
          {profiles.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.displayName}
            </option>
          ))}
          <option value="unsupported">Інша / невідома модель</option>
        </select>
      </label>
      {custom ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={labelClass}>
            Виробник
            <input
              disabled={disabled}
              value={draft.manufacturer}
              onChange={(event) => setDraft((current) => ({ ...current, manufacturer: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className={labelClass}>
            Модель
            <input
              disabled={disabled}
              value={draft.model}
              onChange={(event) => setDraft((current) => ({ ...current, model: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className={labelClass}>
            Клас пристрою
            <input
              disabled={disabled}
              value={draft.deviceClass}
              onChange={(event) => setDraft((current) => ({ ...current, deviceClass: event.target.value }))}
              className={inputClass}
            />
          </label>
        </div>
      ) : null}
    </StepFrame>
  );
}

function ConnectionStep({
  draft,
  setDraft,
  inventory,
  inventoryError,
  repository,
  searchRunning,
  onSearchRunningChange,
  onInventoryChanged,
  profile,
  disabled,
}: {
  draft: CommissioningSessionWrite;
  setDraft: React.Dispatch<React.SetStateAction<CommissioningSessionWrite>>;
  inventory: CommissioningConnectionInventory | null;
  inventoryError: string | null;
  repository: CommissioningRepository | null;
  searchRunning: boolean;
  onSearchRunningChange: (running: boolean) => void;
  onInventoryChanged: (inventory: CommissioningConnectionInventory) => void;
  profile: SupportedDeviceProfile | null;
  disabled: boolean;
}) {
  const field = (key: keyof CommissioningSessionWrite, value: string | number | null) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const selected = inventory?.connections.find((item) => item.busId === draft.busId) ?? null;
  const chooseConnection = (busId: string) => {
    const connection = inventory?.connections.find((item) => item.busId === busId && item.present) ?? null;
    setDraft((current) => ({
      ...current,
      nodeId: connection ? (inventory?.nodeId ?? null) : null,
      busId: connection?.busId ?? null,
      stableTransportIdentifier: connection?.stableTransportIdentifier ?? null,
    }));
  };
  return (
    <StepFrame
      eyebrow="Крок 2"
      title="Підключення RS-485"
      description="Оберіть фізичний RS-485 адаптер із фактичного локального інвентарю. Система сама підставить Node, логічний Bus ID і стабільний transport identity."
    >
      <div className="grid gap-3">
        {repository ? (
          <Rs485AdapterFinder
            repository={repository}
            disabled={disabled || searchRunning}
            onInventoryChanged={onInventoryChanged}
            onSelect={chooseConnection}
          />
        ) : null}
        <label className={labelClass}>
          RS-485 підключення
          <select
            aria-label="RS-485 підключення"
            disabled={disabled || searchRunning || !inventory}
            value={draft.busId ?? ""}
            onChange={(event) => chooseConnection(event.target.value)}
            className={inputClass}
          >
            <option value="">Оберіть підключення</option>
            {inventory?.connections
              .filter((connection) => connection.present)
              .map((connection) => (
                <option
                  key={connection.busId}
                  value={connection.busId}
                  disabled={
                    !connection.availableForPreflight && connection.availableForIsolatedSearch !== true
                  }
                >
                  {connectionLabel(connection)}
                </option>
              ))}
          </select>
        </label>
        {selected ? (
          <div className="rounded-2xl border border-cyan-300/10 bg-cyan-400/[0.03] p-4">
            <dl className="grid gap-3 text-xs sm:grid-cols-2">
              <SummaryRow label="Вузол" value={inventory?.nodeId ?? "—"} />
              <SummaryRow
                label="Статус"
                value={
                  selected.ownership === "production_bus"
                    ? "Робоча шина · доступна"
                    : "Вільний адаптер · лише для підключення"
                }
              />
              <SummaryRow label="Шина" value={selected.busId} />
              <SummaryRow
                label="Параметри порту"
                value={
                  selected.serial
                    ? `${selected.serial.baudrate} 8${selected.serial.parity}${selected.serial.stopbits}`
                    : "Буде взято з профілю пристрою"
                }
              />
            </dl>
            <p className="mt-3 rounded-xl border border-white/[0.06] bg-black/10 p-3 font-mono text-[10px] leading-5 break-all text-slate-400">
              {selected.stableTransportIdentifier}
            </p>
          </div>
        ) : inventoryError ? (
          <p
            role="alert"
            className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-xs leading-5 text-amber-100"
          >
            Локальний інвентар RS-485 недоступний. Вибір адаптера та обмежена перевірка лише читанням
            заблоковані, але профіль і чернетку можна переглядати або зберігати. {inventoryError}
          </p>
        ) : (
          <p className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-xs leading-5 text-amber-100">
            Оберіть адаптер. Ручне введення шляху `/dev/ttyUSB*`, вузла або шини навмисно вимкнене.
          </p>
        )}
        <label className={labelClass}>
          Адреса приладу (Modbus Unit ID)
          <input
            aria-label="Адреса приладу (Modbus Unit ID)"
            disabled={disabled || searchRunning}
            type="number"
            min={1}
            max={247}
            value={draft.unitId ?? ""}
            onChange={(event) => field("unitId", event.target.value ? Number(event.target.value) : null)}
            className={inputClass}
          />
        </label>
        {repository &&
        selected &&
        (selected.availableForReadSearch === true || selected.availableForIsolatedSearch === true) &&
        inventory &&
        profile ? (
          <Rs485AddressSearch
            repository={repository}
            connection={{
              nodeId: inventory.nodeId,
              busId: selected.busId,
              stableTransportIdentifier: selected.stableTransportIdentifier,
            }}
            disabled={disabled}
            profiles={[profile]}
            serial={selected.serial}
            knownAddress={draft.unitId}
            onSelect={(unitId) => field("unitId", unitId)}
            onRunningChange={onSearchRunningChange}
          />
        ) : null}
      </div>
      <p className="mt-4 rounded-xl border border-cyan-300/10 bg-cyan-400/[0.035] p-3 text-xs leading-5 text-slate-400">
        Перелік підключень читається локально без сканування Modbus. Вибір адаптера не змінює Device Agent,
        робочу схему підключень чи параметри контролера. Опитування виконується лише після окремої обмеженої
        перевірки, яка тільки читає.
      </p>
    </StepFrame>
  );
}

function connectionLabel(connection: CommissioningConnection): string {
  const name = connection.stableTransportIdentifier.split("/").at(-1) ?? connection.stableTransportIdentifier;
  const compact = name
    .replace(/^usb-/, "")
    .replace(/-if\d+-port\d+$/, "")
    .replaceAll("_", " ");
  return connection.ownership === "production_bus"
    ? `${connection.busId} · production · ${compact}`
    : `${compact} · вільний commissioning адаптер`;
}

function ProfileStep({
  profile,
  unsupported,
}: {
  profile: SupportedDeviceProfile | null;
  unsupported: boolean;
}) {
  return (
    <StepFrame
      eyebrow="Крок 3"
      title="Профіль можливостей"
      description="Каталог містить лише підтримувані профілі читання даних."
    >
      {profile ? (
        <div className="rounded-2xl border border-cyan-300/15 bg-cyan-400/[0.04] p-4">
          <div className="flex items-center gap-2">
            <Check className="h-4 w-4 text-emerald-300" />
            <h3 className="font-semibold text-white">{profile.displayName}</h3>
          </div>
          <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2">
            {/* #1923 P3: no internal profile id, version or capability code for the operator */}
            <SummaryRow label="Протокол" value="Modbus RTU" />
            <SummaryRow label="Підтримка" value={CAPABILITY_TEXT[profile.capabilityStatus]} />
            <SummaryRow
              label="Активація"
              value={
                profile.activationSupported
                  ? "Моніторинг лише читанням після перевірки"
                  : "Вимкнено — лише пошук і перевірка"
              }
            />
          </dl>
          <p className="mt-4 text-xs leading-5 text-slate-400">{profile.evidenceNote}</p>
          {!profile.activationSupported ? (
            <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] p-3 text-xs leading-5 text-amber-100">
              Цей профіль дозволяє лише пошук і перевірку читанням. Робоче опитування та активація недоступні
              до окремого пакета робіт.
            </p>
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-rose-400/20 bg-rose-400/[0.05] p-4 text-sm text-rose-100">
          <p className="font-semibold">Не підтримується — потрібен профіль</p>
          <p className="mt-2 text-xs leading-5 text-rose-100/70">
            Невідома модель може залишитися чернеткою, але не переходить до перевірки чи активації.
          </p>
        </div>
      )}
      {unsupported && profile ? null : null}
    </StepFrame>
  );
}

function BindingStep({
  draft,
  setDraft,
  equipment,
  disabled,
}: {
  draft: CommissioningSessionWrite;
  setDraft: React.Dispatch<React.SetStateAction<CommissioningSessionWrite>>;
  equipment: RefrigerationEquipment[];
  disabled: boolean;
}) {
  return (
    <StepFrame
      eyebrow="Крок 4"
      title="Прив'язка до обладнання"
      description="Прилад може працювати самостійно; прив’язка до обладнання необов’язкова."
    >
      <label className={labelClass}>
        Назва приладу
        <input
          aria-label="Назва приладу"
          disabled={disabled}
          value={draft.displayName ?? ""}
          maxLength={255}
          onChange={(event) => setDraft((current) => ({ ...current, displayName: event.target.value }))}
          className={inputClass}
        />
      </label>
      <label className={labelClass}>
        Цільове обладнання
        <select
          disabled={disabled}
          value={draft.targetEquipmentKey ?? ""}
          onChange={(event) =>
            setDraft((current) => ({ ...current, targetEquipmentKey: normalize(event.target.value) }))
          }
          className={inputClass}
        >
          <option value="">Самостійний прилад</option>
          {equipment.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · {item.code}
            </option>
          ))}
        </select>
      </label>
    </StepFrame>
  );
}

function ReviewStep({
  draft,
  profile,
  equipment,
  unsupported,
}: {
  draft: CommissioningSessionWrite;
  profile: SupportedDeviceProfile | null;
  equipment: RefrigerationEquipment | null;
  unsupported: boolean;
}) {
  return (
    <StepFrame
      eyebrow="Крок 5"
      title="Перевірка чернетки"
      description="Перевірте введене перед збереженням і запустіть перевірку лише читанням, коли чернетка готова."
    >
      <dl className="grid gap-3 sm:grid-cols-2">
        <SummaryRow label="Пристрій" value={`${draft.manufacturer || "—"} ${draft.model || ""}`} />
        <SummaryRow label="Профіль" value={profile?.displayName ?? "Не підтримується — потрібен профіль"} />
        <SummaryRow label="Вузол / шина" value={`${draft.nodeId ?? "—"} / ${draft.busId ?? "—"}`} />
        <SummaryRow label="Адреса приладу" value={draft.unitId?.toString() ?? "—"} />
        <SummaryRow label="Стабільний шлях адаптера" value={draft.stableTransportIdentifier ?? "—"} />
        <SummaryRow label="Цільове обладнання" value={equipment?.name ?? "Не вибрано"} />
      </dl>
      <div
        className={`mt-5 rounded-xl border p-3 text-xs leading-5 ${unsupported ? "border-rose-400/20 bg-rose-400/[0.05] text-rose-100" : "border-amber-400/20 bg-amber-400/[0.05] text-amber-100"}`}
      >
        {unsupported
          ? "Цей прилад не підтримується: чернетку буде збережено, але перевірку запустити не можна."
          : profile?.activationSupported === false
            ? "Збереження лише записує план підключення для пошуку й перевірки читанням. Робоче опитування для цього профілю вимкнене."
            : "Збереження лише записує план підключення. Опитування воно не вмикає."}
      </div>
    </StepFrame>
  );
}

function PreflightPanel({
  session,
  attempt,
  busy,
  error,
  canManage,
  onRun,
}: {
  session: CommissioningSession;
  attempt: CommissioningPreflightAttempt | null;
  busy: boolean;
  error: string | null;
  canManage: boolean;
  onRun: () => void;
}) {
  const ready = session.lifecycle === "ready_for_preflight";
  const stale = attempt !== null && attempt.sessionVersion !== session.version;
  const evidence = attempt?.evidence ?? null;
  return (
    <section className="mt-7 rounded-2xl border border-cyan-300/10 bg-cyan-400/[0.025] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[9px] tracking-[0.16em] text-cyan-300 uppercase">Безпечна перевірка</p>
          <h3 className="mt-1 flex items-center gap-2 font-semibold text-white">
            <ShieldCheck className="h-4 w-4 text-cyan-300" /> Перевірка підключення лише читанням
          </h3>
          <p className="mt-2 max-w-2xl text-xs leading-5 text-slate-400">
            Точні вузол, шина, стабільний адаптер, адреса і профіль. Дозволене лише визначене профілем
            читання.
          </p>
        </div>
        <button
          type="button"
          disabled={!ready || busy || !canManage}
          onClick={onRun}
          className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-[#04111f] hover:bg-cyan-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? "Безпечна перевірка…" : "Запустити безпечну перевірку"}
        </button>
      </div>
      {!ready ? (
        <p className="mt-3 rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-xs text-amber-100">
          Спочатку збережіть повну конфігурацію підтримуваного приладу, готову до перевірки.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs text-rose-200">
          {error}
        </p>
      ) : null}
      <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
        <EvidenceStatus
          label="Програмно перевірено"
          state="passed"
          detail="Фіксований профіль лише для читання; команди запису недоступні."
        />
        <EvidenceStatus
          label={attempt ? evidenceLabel(attempt.evidenceLevel) : "Обладнання не перевірено"}
          state={attempt?.result === "passed" && !stale ? "passed" : "neutral"}
          detail={
            stale
              ? "Докази належать попередній версії налаштування."
              : (attempt?.code ?? "Перевірку на обладнанні ще не завершено.")
          }
        />
        <EvidenceStatus
          label="Запис Modbus"
          state={evidence?.modbusWrites === "none" ? "passed" : "neutral"}
          detail={evidence?.modbusWrites === "none" ? "немає" : "Збережених доказів ще немає"}
        />
        <EvidenceStatus
          label="Запис в обладнання"
          state={evidence?.hardwareWrites === "none" ? "passed" : "neutral"}
          detail={evidence?.hardwareWrites === "none" ? "немає" : "Збережених доказів ще немає"}
        />
      </div>
      {evidence?.checks.length ? (
        <div className="mt-4 space-y-2">
          {evidence.checks.map((check) => (
            <EvidenceStatus
              key={check.key}
              label={check.key.replaceAll("_", " ")}
              state={check.state}
              detail={check.detail}
            />
          ))}
        </div>
      ) : null}
      {evidence?.observations.length ? (
        <div className="mt-4 rounded-xl border border-white/[0.06] p-3">
          <p className="text-[9px] tracking-[0.12em] text-slate-500 uppercase">Observed semantics</p>
          <div className="mt-2 space-y-1 text-xs text-slate-300">
            {evidence.observations.map((item) => (
              <p key={item.key}>
                {item.key}: {item.semantic ?? "unverified engineering value"} · {item.quality}
              </p>
            ))}
          </div>
        </div>
      ) : null}
      {evidence?.warnings.length ? (
        <ul className="mt-4 space-y-1 text-xs leading-5 text-amber-100/80">
          {evidence.warnings.map((warning) => (
            <li key={warning}>• {warning}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ActivationPanel({
  session,
  profile,
  plan,
  attempt,
  busy,
  error,
  canManage,
  onRun,
}: {
  session: CommissioningSession;
  profile: SupportedDeviceProfile | null;
  plan: CommissioningActivationPlan | null;
  attempt: CommissioningActivationAttempt | null;
  busy: boolean;
  error: string | null;
  canManage: boolean;
  onRun: () => void;
}) {
  if (profile?.activationSupported !== true) return null;
  const canActivate =
    plan !== null &&
    ["verified", "activation_failed", "rolled_back"].includes(session.lifecycle) &&
    canManage;
  const state = attempt?.state ?? session.lifecycle;
  const visible =
    plan !== null ||
    attempt !== null ||
    ["verified", "pending_activation", "active", "activation_failed", "rolled_back"].includes(
      session.lifecycle,
    );
  if (!visible) return null;
  return (
    <section className="mt-5 rounded-2xl border border-emerald-300/10 bg-emerald-400/[0.025] p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[9px] tracking-[0.16em] text-emerald-300 uppercase">Контрольована активація</p>
          <h3 className="mt-1 flex items-center gap-2 font-semibold text-white">
            <RadioTower className="h-4 w-4 text-emerald-300" /> Увімкнення моніторингу лише читанням
          </h3>
          <p className="mt-2 max-w-2xl text-xs leading-5 text-slate-400">
            Увімкнути моніторинг можна лише після поточної успішної перевірки. Збережені налаштування ще не
            означають «Онлайн». «Онлайн» означає: прилад відповідає, дані передаються, опитування заплановане
            й нове значення збережено.
          </p>
        </div>
        <button
          type="button"
          disabled={!canActivate || busy}
          onClick={onRun}
          className="rounded-xl bg-emerald-400 px-4 py-2 text-xs font-semibold text-[#04111f] hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? "Перевірка активації…" : "Увімкнути моніторинг (лише читання)"}
        </button>
      </div>
      <div className="mt-4 grid gap-2 text-xs sm:grid-cols-2">
        <EvidenceStatus
          label={`Стан: ${activationStateText(state)}`}
          state={
            state === "active"
              ? "passed"
              : state === "activation_failed" || state === "recovery_required"
                ? "failed"
                : "neutral"
          }
          detail={
            attempt?.completedAt ? `Завершено: ${attempt.completedAt}` : "Завершеної активації ще немає."
          }
        />
        <EvidenceStatus
          label="Безпека запису"
          state="passed"
          detail="Команди FC05/06/15/16, зміна параметрів контролера та запис в обладнання поза межами цього контракту."
        />
      </div>
      {plan ? (
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl border border-white/[0.06] p-3 text-xs text-slate-300">
            <p className="text-[9px] tracking-[0.12em] text-slate-500 uppercase">План увімкнення</p>
            <dl className="mt-2 space-y-1">
              <div>
                <dt className="inline text-slate-500">Профіль: </dt>
                {/* #1923 P3: the profile's name, never its internal id and version */}
                <dd className="inline">{profile?.id === plan.profileId ? profile.displayName : "—"}</dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Вузол / шина: </dt>
                <dd className="inline">
                  {plan.nodeId} / {plan.busId}
                </dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Адаптер: </dt>
                <dd className="inline break-all">{plan.stableTransportIdentifier}</dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Адреса приладу: </dt>
                <dd className="inline">{plan.unitId}</dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Опитування: </dt>
                <dd className="inline">
                  {plan.pollingMode === "read_only_fc03_fc04"
                    ? "FC03 + FC04"
                    : plan.pollingMode === "read_only_fc04"
                      ? "FC04"
                      : "FC03"}{" "}
                  — лише читання
                </dd>
              </div>
              <div>
                <dt className="inline text-slate-500">Прив’язка: </dt>
                <dd className="inline">{bindingKindText(plan.bindingKind)}</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-xl border border-rose-400/10 bg-rose-400/[0.025] p-3 text-xs">
            <p className="text-[9px] tracking-[0.12em] text-rose-200 uppercase">Не буде виконано</p>
            <ul className="mt-2 space-y-1 text-slate-400">
              {plan.willNotPerform.map((item) => (
                <li key={item}>• {item}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-xs text-amber-100">
          Для плану активації потрібна поточна успішна перевірка.
        </p>
      )}
      {plan?.warnings.length ? (
        <ul className="mt-3 space-y-1 text-xs leading-5 text-amber-100/80">
          {plan.warnings.map((warning) => (
            <li key={warning}>• {warning}</li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-xs text-rose-200">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function EvidenceStatus({
  label,
  state,
  detail,
}: {
  label: string;
  state: "passed" | "failed" | "neutral";
  detail: string;
}) {
  return (
    <div className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-[#06142a]/55 p-3">
      {state === "passed" ? (
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
      ) : (
        <AlertTriangle
          className={`mt-0.5 h-4 w-4 shrink-0 ${state === "failed" ? "text-rose-300" : "text-slate-500"}`}
        />
      )}
      <div>
        <p className="font-medium text-slate-200">{label}</p>
        <p className="mt-1 leading-5 text-slate-500">{detail}</p>
      </div>
    </div>
  );
}

const LIFECYCLE_LABELS: Record<CommissioningSession["lifecycle"], string> = {
  draft: "Чернетка",
  ready_for_preflight: "Готово до перевірки",
  verified: "Перевірено",
  pending_activation: "Очікує активації",
  active: "Активний",
  activation_failed: "Помилка активації",
  rolled_back: "Відкочено",
  blocked: "Заблоковано",
  unsupported: "Не підтримується",
  cancelled: "Скасовано",
};

function evidenceLabel(level: CommissioningPreflightAttempt["evidenceLevel"]): string {
  if (level === "hardware_verified") return "Обладнання перевірено";
  if (level === "partially_verified") return "Перевірено частково";
  if (level === "unsupported") return "Не підтримується";
  if (level === "unverified") return "Не перевірено";
  return "Обладнання не перевірено";
}

function StepFrame({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-[9px] tracking-[0.18em] text-cyan-300 uppercase">{eyebrow}</p>
      <h2 className="mt-2 text-xl font-semibold text-white">{title}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">{description}</p>
      <div className="mt-6 space-y-4">{children}</div>
    </div>
  );
}

function CommissioningSummary({
  session,
  draft,
  profile,
  equipment,
  unsupported,
  preflight,
}: {
  session: CommissioningSession | null;
  draft: CommissioningSessionWrite;
  profile: SupportedDeviceProfile | null;
  equipment: RefrigerationEquipment | null;
  unsupported: boolean;
  preflight: CommissioningPreflightAttempt | null;
}) {
  return (
    <aside className="rounded-3xl border border-white/[0.07] bg-[#08182e]/80 p-4 xl:sticky xl:top-24 xl:self-start">
      <p className="text-[9px] tracking-[0.16em] text-cyan-300 uppercase">Підсумок</p>
      <h2 className="mt-2 font-semibold text-white">Чернетка підключення</h2>
      <dl className="mt-5 space-y-3">
        <SummaryRow
          label="Стан"
          value={
            session
              ? LIFECYCLE_LABELS[session.lifecycle]
              : unsupported
                ? "Не підтримується після збереження"
                : "Не збережено"
          }
        />
        <SummaryRow label="Пристрій" value={`${draft.manufacturer || "—"} ${draft.model || ""}`} />
        <SummaryRow label="Профіль" value={profile?.displayName ?? "Потрібен профіль"} />
        <SummaryRow label="Підключення" value={`${draft.nodeId ?? "—"} · ${draft.busId ?? "—"}`} />
        <SummaryRow label="Прив’язка" value={equipment?.name ?? "Не вибрано"} />
      </dl>
      <div className="mt-5 rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[10px] leading-4 text-amber-100/80">
        Перевірка обладнання: {preflight ? evidenceLabel(preflight.evidenceLevel) : "не виконувалась"}
        <br />
        Активація збору даних:{" "}
        {profile?.activationSupported === false ? "вимкнена профілем" : "не виконувалась"}
        <br />
        Запис Modbus: відсутній
      </div>
    </aside>
  );
}

const CAPABILITY_TEXT: Record<SupportedDeviceProfile["capabilityStatus"], string> = {
  repository_supported: "Підтримується; на обладнанні ще не перевірено",
  repository_supported_hardware_evidenced: "Підтримується й перевірено на обладнанні",
};

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 border-b border-white/[0.06] pb-2">
      <dt className="text-[9px] tracking-[0.1em] text-slate-500 uppercase">{label}</dt>
      <dd className="mt-1 text-xs font-medium break-words text-slate-200">{value}</dd>
    </div>
  );
}

function Unavailable({ message: value }: { message: string }) {
  return (
    <main className="grid min-h-screen place-items-center bg-[#06142a] p-4 text-slate-100">
      <section className="max-w-lg rounded-3xl border border-rose-400/15 bg-[#091a31] p-6">
        <AlertTriangle className="h-6 w-6 text-rose-300" />
        <h1 className="mt-3 text-lg font-semibold">Комісіонування недоступне</h1>
        <p className="mt-2 text-sm leading-6 text-slate-400">{value}</p>
        <Link href="/equipment?section=connections" className="mt-5 inline-block text-sm text-cyan-300">
          До підключень
        </Link>
      </section>
    </main>
  );
}

/** Quick-add records that are saved but not finished; they are resumed instead of duplicated (#1923). */
const QUICK_RESUMABLE = new Set<CommissioningSession["lifecycle"]>([
  "draft",
  "ready_for_preflight",
  "verified",
  "pending_activation",
  "activation_failed",
  "rolled_back",
]);

async function restoreQuickSession(
  repository: { getSession(id: string, signal?: AbortSignal): Promise<CommissioningSession> },
  key: string,
  signal: AbortSignal,
): Promise<CommissioningSession | null> {
  let stored: string | null = null;
  try {
    stored = window.sessionStorage.getItem(key);
  } catch {
    stored = null;
  }
  if (!stored) return null;
  try {
    const session = await repository.getSession(stored, signal);
    if (QUICK_RESUMABLE.has(session.lifecycle)) return session;
  } catch {
    // gone or not readable: start fresh
  }
  forgetQuickSession(key);
  return null;
}

function rememberQuickSession(key: string, id: string): void {
  try {
    window.sessionStorage.setItem(key, id);
  } catch {
    // storage unavailable: the record still exists in the device list
  }
}

function forgetQuickSession(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // nothing to forget
  }
}

function sessionToWrite(session: CommissioningSession): CommissioningSessionWrite {
  return {
    displayName: session.displayName ?? null,
    deviceClass: session.deviceClass,
    manufacturer: session.manufacturer,
    model: session.model,
    profileId: session.profileId,
    nodeId: session.nodeId,
    busId: session.busId,
    stableTransportIdentifier: session.stableTransportIdentifier,
    unitId: session.unitId,
    ipAddress: session.ipAddress,
    targetEquipmentKey: session.targetEquipmentKey,
  };
}
function normalizedDraft(draft: CommissioningSessionWrite): CommissioningSessionWrite {
  return {
    ...draft,
    deviceClass: draft.deviceClass.trim(),
    manufacturer: draft.manufacturer.trim(),
    model: draft.model.trim(),
    profileId: normalize(draft.profileId),
    nodeId: normalize(draft.nodeId),
    busId: normalize(draft.busId),
    stableTransportIdentifier: normalize(draft.stableTransportIdentifier),
    ipAddress: normalize(draft.ipAddress),
    targetEquipmentKey: normalize(draft.targetEquipmentKey),
  };
}
function normalize(value: string | null): string | null {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}
function ensureIdempotencyKey(ref: React.MutableRefObject<string | null>): string {
  ref.current ??= createCommissioningIdempotencyKey();
  return ref.current;
}
function expectedActivationAbsence(cause: unknown): boolean {
  return (
    cause === null ||
    (cause instanceof CommissioningRepositoryError &&
      (cause.status === 404 ||
        cause.code === "commissioning_preflight_stale" ||
        cause.code === "commissioning_lifecycle_conflict"))
  );
}

function message(cause: unknown): string {
  if (
    cause instanceof CommissioningRepositoryError &&
    cause.code === "commissioning_session_version_conflict"
  )
    return "Чернетку вже змінено в іншій вкладці. Поверніться до списку та відкрийте актуальну версію.";
  return cause instanceof Error ? cause.message : "Операцію з чернеткою не виконано.";
}

const labelClass = "grid gap-1.5 text-xs font-medium text-slate-300";
const inputClass =
  "min-h-11 w-full rounded-xl border border-white/[0.09] bg-[#06142a]/80 px-3 text-sm text-slate-100 outline-none placeholder:text-slate-600 focus:border-cyan-300/40 focus:ring-2 focus:ring-cyan-300/20 disabled:cursor-not-allowed disabled:opacity-60";
const secondaryButton =
  "rounded-xl border border-white/[0.09] px-4 py-2 text-xs text-slate-300 hover:bg-white/[0.04] disabled:cursor-not-allowed disabled:opacity-40";
