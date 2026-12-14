"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, CheckCircle2, LoaderCircle, ShieldCheck } from "lucide-react";

import { useUnsavedChanges } from "@/features/navigation/unsaved-changes";
import { usePlatformAccount } from "@/components/dashboard/platform-account-boundary";
import {
  buildSessionTelemetrySelectionModel,
  resolveSelectedSessionBindings,
} from "@/features/test-sessions/telemetry-selection";
import { invalidateSessionListReadModels } from "@/features/test-sessions/use-session-list-read-model";
import { useLiveDashboardInventory } from "@/hooks/use-live-dashboard-inventory";
import {
  createIdempotencyKey,
  createOperatorCommand,
  createSessionApiClient,
  createSessionCredentialProvider,
} from "@/lib/sessions/api-client";
import { SessionClientError } from "@/lib/sessions/runtime-config";
import type { SessionBindingOption } from "@/lib/sessions/types";

import {
  EquipmentStep,
  GeneralStep,
  LimitsStep,
  MethodStep,
  ObjectStep,
  ReviewStep,
  SamplingStep,
  StagesStep,
} from "./wizard-steps";
import {
  createInitialWizardForm,
  isWizardStepValid,
  getWizardInvalidStep,
  sessionNodeId,
  wizardLimitRules,
  isWizardBindingValid,
  WIZARD_STEPS,
  type SessionWizardForm,
} from "./wizard-model";

import {
  readWizardDraft,
  saveWizardDraft,
  clearWizardDraft,
  wizardDraftKey,
  type WizardOperation,
} from "./session-wizard-draft";

type SelectionLoadStatus = "loading" | "ready" | "error";

function bindingIdentity(binding: SessionBindingOption): string {
  return [binding.node_id, binding.equipment_id, binding.channel_id, binding.metric, binding.unit]
    .map(encodeURIComponent)
    .join("|");
}

function sameSelection(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const rightSet = new Set(right);
  return left.every((value) => rightSet.has(value));
}

function sameBinding(left: SessionBindingOption, right: SessionBindingOption): boolean {
  return (
    bindingIdentity(left) === bindingIdentity(right) &&
    left.device_type === right.device_type &&
    left.analog_mode === right.analog_mode &&
    left.profile_version === right.profile_version &&
    left.register_key === right.register_key &&
    left.register_address === right.register_address
  );
}

export function SessionWizard({ onCreated }: { onCreated?: (sessionId: string) => void } = {}) {
  const router = useRouter();
  const account = usePlatformAccount();
  const beginAccountOperation = account?.beginOperation;
  const verifiedOrganizationId = account?.security.membership?.organizationId;
  const configuredOrganizationId =
    verifiedOrganizationId ?? process.env.NEXT_PUBLIC_NEXOLAB_ORGANIZATION_ID?.trim() ?? null;
  const hierarchyOrganizationId = configuredOrganizationId ?? "__current_organization__";
  const identityId = account?.security.session?.identity.id;
  const draftKey =
    identityId && verifiedOrganizationId ? wizardDraftKey(identityId, verifiedOrganizationId) : null;
  const [restored] = useState(() => readWizardDraft(draftKey));
  const [formFrozen, setFormFrozen] = useState(Boolean(restored?.operation.formSnapshot));
  const [storageFailed, setStorageFailed] = useState(false);
  useUnsavedChanges(Boolean(onCreated && storageFailed));
  const completed = useRef(false);
  const [step, setStep] = useState(restored?.step ?? 0);
  const selectionEnabled = step >= 3;
  const signedInIdentity = account?.security.session?.identity;
  const [form, setForm] = useState<SessionWizardForm>(
    () =>
      restored?.form ??
      createInitialWizardForm(signedInIdentity?.displayName ?? signedInIdentity?.email ?? null),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [createdSessionId, setCreatedSessionId] = useState<string | null>(
    restored?.operation.sessionId ?? null,
  );
  const [bindingOptions, setBindingOptions] = useState<SessionBindingOption[]>([]);
  const [bindingOptionsStatus, setBindingOptionsStatus] = useState<SelectionLoadStatus>("loading");
  const [bindingOptionsError, setBindingOptionsError] = useState<Error | null>(null);
  const [bindingOptionsRevision, setBindingOptionsRevision] = useState(0);
  const inventoryCredentials = useMemo(
    () => (verifiedOrganizationId ? createSessionCredentialProvider(verifiedOrganizationId) : undefined),
    [verifiedOrganizationId],
  );
  const inventory = useLiveDashboardInventory({
    enabled: selectionEnabled,
    organizationId: configuredOrganizationId,
    credentialProvider: inventoryCredentials,
    includeObserved: true,
  });
  const submission = useRef<AbortController | null>(null);
  const releaseSubmission = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      submission.current?.abort();
      releaseSubmission.current?.();
      releaseSubmission.current = null;
    },
    [beginAccountOperation],
  );
  const operation = useRef<WizardOperation>(
    restored?.operation ?? {
      bindingSnapshot: null,
      sessionId: null as string | null,
      selectionKeys: null as string[] | null,
      createKey: createIdempotencyKey("session-create"),
      bindingKeys: new Map<string, string>(),
      limitsKey: createIdempotencyKey("limit-version"),
      formSnapshot: null,
    },
  );
  const persist = (currentForm = form, currentStep = step) => {
    const saved = saveWizardDraft(draftKey, {
      form: currentForm,
      step: currentStep,
      operation: operation.current,
    });
    setStorageFailed(!saved);
    return saved;
  };
  useEffect(() => {
    if (!completed.current)
      setStorageFailed(!saveWizardDraft(draftKey, { form, step, operation: operation.current }));
  }, [draftKey, form, step]);

  useEffect(() => {
    if (!selectionEnabled) return;
    const controller = new AbortController();
    const sessionClient = createSessionApiClient({ organizationId: configuredOrganizationId });
    void sessionClient
      .listProductionBindingOptions(controller.signal)
      .then((options) => {
        if (controller.signal.aborted) return;
        setBindingOptions(options);
        setBindingOptionsError(null);
        setBindingOptionsStatus("ready");
      })
      .catch((nextError: unknown) => {
        if (controller.signal.aborted) return;
        setBindingOptionsError(
          nextError instanceof Error ? nextError : new Error("Не вдалося завантажити параметри сесії."),
        );
        setBindingOptionsStatus("error");
      });
    return () => controller.abort();
  }, [bindingOptionsRevision, configuredOrganizationId, selectionEnabled]);

  const selectionModel = useMemo(
    () => buildSessionTelemetrySelectionModel(hierarchyOrganizationId, inventory.items, bindingOptions),
    [bindingOptions, hierarchyOrganizationId, inventory.items],
  );
  const selectedBindings = useMemo(
    () => resolveSelectedSessionBindings(selectionModel, form.selectedTelemetryKeys),
    [form.selectedTelemetryKeys, selectionModel],
  );
  const selectionStatus: SelectionLoadStatus =
    inventory.status === "error" || bindingOptionsStatus === "error"
      ? "error"
      : inventory.status === "ready" && bindingOptionsStatus === "ready"
        ? "ready"
        : "loading";
  const selectionError = bindingOptionsError ?? inventory.error;
  const selectedKeyCount = new Set(form.selectedTelemetryKeys).size;
  const selectionReady =
    selectionStatus === "ready" && selectedBindings.length === selectedKeyCount && selectedKeyCount > 0;
  const stepValid = isWizardStepValid(step, form, selectedBindings) && (!selectionEnabled || selectionReady);
  const reviewBindings = formFrozen
    ? (restored?.operation.bindingSnapshot ?? selectedBindings)
    : selectedBindings;

  const update = <K extends keyof SessionWizardForm>(key: K, value: SessionWizardForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const retrySelection = () => {
    setBindingOptionsStatus("loading");
    setBindingOptionsError(null);
    inventory.retry();
    setBindingOptionsRevision((value) => value + 1);
  };

  const submit = async () => {
    if (submission.current) return;
    // A frozen snapshot is replayed unchanged with its idempotency keys: it was validated when it was frozen, and
    // re-validating it under newer rules (#1933: required personnel) would leave an interrupted creation with no
    // way to finish, because the frozen fields cannot be edited. The server validates the payload again.
    const invalidStep = operation.current.formSnapshot ? null : getWizardInvalidStep(form, selectedBindings);
    if (invalidStep !== null) {
      setStep(invalidStep);
      setError(
        new Error(`Перевірте дані кроку «${WIZARD_STEPS[invalidStep]}» перед створенням випробування.`),
      );
      return;
    }
    const uncertainCreateBeforeThisAttempt = Boolean(operation.current.formSnapshot);
    const controller = new AbortController();
    submission.current = controller;
    releaseSubmission.current = beginAccountOperation?.() ?? null;
    setSubmitting(true);
    setError(null);
    try {
      const sessionClient = createSessionApiClient({ organizationId: configuredOrganizationId });
      // Recheck before the first POST. Interrupted requests replay the original frozen payload and keys.
      if (!operation.current.bindingSnapshot) {
        if (!selectionReady) {
          setStep(3);
          throw new Error("Вибір каналів застарів або більше не дозволений для сесій. Оновіть вибір.");
        }
        let options: SessionBindingOption[];
        try {
          options = await sessionClient.listProductionBindingOptions(controller.signal);
        } catch (cause) {
          if (controller.signal.aborted) return;
          setStep(3);
          setBindingOptionsStatus("error");
          setBindingOptionsError(cause instanceof Error ? cause : new Error("Не вдалося перевірити канали."));
          return;
        }
        if (controller.signal.aborted) return;
        const current = buildSessionTelemetrySelectionModel(
          hierarchyOrganizationId,
          inventory.items,
          options,
        );
        const checked = resolveSelectedSessionBindings(current, form.selectedTelemetryKeys);
        if (
          checked.length !== selectedBindings.length ||
          !checked.every((binding, index) => sameBinding(binding, selectedBindings[index]))
        ) {
          setBindingOptions(options);
          update("selectedTelemetryKeys", []);
          setStep(3);
          throw new Error("Доступність або конфігурація каналів змінилася. Підтвердьте вибір знову.");
        }
      }

      if (operation.current.selectionKeys) {
        if (!sameSelection(operation.current.selectionKeys, form.selectedTelemetryKeys)) {
          throw new Error(
            "Чернетку вже створено з попереднім вибором каналів. Повторіть операцію з тим самим вибором.",
          );
        }
      } else {
        operation.current.selectionKeys = [...form.selectedTelemetryKeys];
      }

      const frozenBindings = operation.current.bindingSnapshot ?? selectedBindings;
      if (frozenBindings.length !== operation.current.selectionKeys.length) {
        throw new Error("Збережені канали більше не доступні в системі.");
      }

      if (!frozenBindings.every(isWizardBindingValid)) {
        if (!operation.current.formSnapshot) {
          operation.current.selectionKeys = null;
          setStep(3);
        }
        throw new Error("Параметри вибраних датчиків не відповідають контракту випробування. Оновіть вибір.");
      }
      operation.current.bindingSnapshot ??= structuredClone(frozenBindings);
      operation.current.formSnapshot ??= structuredClone(form);
      const submittedForm = operation.current.formSnapshot;
      if (!persist(submittedForm, 7)) {
        if (!uncertainCreateBeforeThisAttempt && !operation.current.sessionId) {
          operation.current.formSnapshot = null;
          operation.current.bindingSnapshot = null;
          operation.current.selectionKeys = null;
        }
        throw new Error(
          "Не вдалося зберегти стан створення. Перевірте доступ до сховища браузера й повторіть спробу.",
        );
      }
      setFormFrozen(true);
      let sessionId = operation.current.sessionId;

      if (!sessionId) {
        const created = await sessionClient.createSession(
          {
            session_number: submittedForm.sessionNumber.trim(),
            title: submittedForm.title.trim(),
            test_object: submittedForm.testObject.trim(),
            // #1938: the node of the selected channels, not a fixed "edge-01"
            node_id: sessionNodeId(frozenBindings) ?? "edge-01",
            customer: submittedForm.customer.trim(),
            model: submittedForm.model.trim(),
            serial_number: submittedForm.serialNumber.trim(),
            standard: submittedForm.standard.trim(),
            method: submittedForm.method.trim(),
            operator_id: submittedForm.operatorId.trim() || null,
            responsible_engineer_id: submittedForm.engineerId.trim() || null,
            metadata_payload: {
              // #1938: the device agent sets the polling cycle; this is the operator's expected interval only
              expected_data_interval: {
                seconds: submittedForm.samplingSeconds,
                acquisition: "device-agent",
              },
              stage_plan: submittedForm.stages,
              telemetry_selection_count: frozenBindings.length,
              created_by: "nexolab-dashboard-wizard-v2",
            },
            ...createOperatorCommand("Created from the NEXOLAB 8-step laboratory wizard"),
          },
          operation.current.createKey,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        sessionId = created.session.id;
        operation.current.sessionId = sessionId;
        setCreatedSessionId(sessionId);
        if (!persist(submittedForm, 7))
          throw new Error(
            "Не вдалося зберегти стан створення. Перевірте доступ до сховища браузера й повторіть спробу.",
          );
        invalidateSessionListReadModels(configuredOrganizationId);
      }

      for (const binding of frozenBindings) {
        const identity = bindingIdentity(binding);
        let idempotencyKey = operation.current.bindingKeys.get(identity);
        if (!idempotencyKey) {
          idempotencyKey = createIdempotencyKey("session-binding");
          operation.current.bindingKeys.set(identity, idempotencyKey);
        }
        if (!persist(submittedForm, 7))
          throw new Error(
            "Не вдалося зберегти стан створення. Перевірте доступ до сховища браузера й повторіть спробу.",
          );
        await sessionClient.addBinding(
          sessionId,
          {
            ...createOperatorCommand("Assigned selected validated telemetry point from wizard"),
            node_id: binding.node_id,
            equipment_id: binding.equipment_id,
            channel_id: binding.channel_id,
            metric: binding.metric,
            unit: binding.unit,
            ...(binding.analog_mode != null ? { analog_mode: binding.analog_mode } : {}),
            binding_metadata: {
              source: "nexolab-dashboard-wizard-v2",
              selection_mode: "telemetry-point-selector",
            },
          },
          idempotencyKey,
          controller.signal,
        );
        if (controller.signal.aborted) return;
      }

      if (!persist(submittedForm, 7))
        throw new Error(
          "Не вдалося зберегти стан створення. Перевірте доступ до сховища браузера й повторіть спробу.",
        );
      const limitRules = wizardLimitRules(submittedForm, frozenBindings);
      if (limitRules.length > 0) {
        await sessionClient.addLimitSet(
          sessionId,
          {
            ...createOperatorCommand("Created initial laboratory limit version from wizard"),
            limits: limitRules,
          },
          operation.current.limitsKey,
          controller.signal,
        );
      }
      if (controller.signal.aborted) return;

      completed.current = true;
      setStorageFailed(!clearWizardDraft(draftKey));
      if (onCreated) onCreated(sessionId);
      else router.push(`/sessions/${sessionId}`);
    } catch (nextError) {
      if (controller.signal.aborted) return;
      if (
        !operation.current.sessionId &&
        nextError instanceof SessionClientError &&
        ((nextError.status === 409 &&
          ["session_number_conflict", "session_create_conflict"].includes(nextError.code ?? "")) ||
          (!uncertainCreateBeforeThisAttempt && [401, 403, 422].includes(nextError.status ?? 0)))
      ) {
        operation.current = {
          sessionId: null,
          selectionKeys: null,
          bindingSnapshot: null,
          formSnapshot: null,
          createKey: createIdempotencyKey("session-create"),
          bindingKeys: new Map(),
          limitsKey: createIdempotencyKey("limit-version"),
        };
        setFormFrozen(false);
        setStep(0);
        persist(form, 0);
        setError(
          new Error(
            nextError.code === "session_number_conflict"
              ? "Такий номер випробування вже існує. Змініть номер у формі та повторіть створення."
              : nextError.status === 401 || nextError.status === 403
                ? "Сервер відхилив створення: потрібен чинний вхід і право створення випробувань. Дані форми збережено для редагування."
                : "Сервер відхилив створення. Перевірте дані форми та повторіть спробу.",
          ),
        );
        return;
      }
      if (operation.current.selectionKeys) {
        setForm((current) => ({
          ...current,
          selectedTelemetryKeys: [...(operation.current.selectionKeys ?? current.selectedTelemetryKeys)],
        }));
      }
      setError(nextError instanceof Error ? nextError : new Error("Не вдалося створити сесію."));
    } finally {
      if (submission.current === controller) {
        submission.current = null;
        releaseSubmission.current?.();
        releaseSubmission.current = null;
      }
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="panel h-fit p-4 xl:sticky xl:top-[98px]">
        <p className="px-2 text-[9px] font-semibold tracking-[0.18em] text-cyan-300 uppercase">
          Creation wizard
        </p>
        <div className="mt-4 space-y-1">
          {WIZARD_STEPS.map((label, index) => {
            const completed = index < step;
            const active = index === step;
            return (
              <button
                key={label}
                onClick={() => index <= step && setStep(index)}
                disabled={index > step || submitting || formFrozen}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-3 text-left transition ${
                  active
                    ? "border-blue-400/35 bg-blue-500/10 text-white"
                    : completed
                      ? "border-transparent text-emerald-300 hover:bg-white/[0.03]"
                      : "border-transparent text-slate-600"
                }`}
              >
                <span
                  className={`grid h-6 w-6 place-items-center rounded-full border text-[9px] ${
                    completed
                      ? "border-emerald-300/25 bg-emerald-400/10"
                      : "border-white/[0.08] bg-white/[0.025]"
                  }`}
                >
                  {completed ? <Check className="h-3.5 w-3.5" /> : index + 1}
                </span>
                <span className="text-[10px] font-semibold">{label}</span>
              </button>
            );
          })}
        </div>
        <div className="mt-5 rounded-2xl border border-cyan-300/10 bg-cyan-400/[0.035] p-4 text-[10px] leading-5 text-slate-400">
          <ShieldCheck className="mr-2 inline h-4 w-4 text-cyan-300" />
          Буде створено реальну чернетку; повтор не створить дубліката.
        </div>
      </aside>

      <section className="panel min-h-[680px]">
        <div className="border-b border-white/[0.055] p-5 sm:p-6">
          <p className="text-[9px] font-semibold tracking-[0.18em] text-cyan-300 uppercase">
            Крок {step + 1} з 8
          </p>
          <h1 className="mt-2 text-2xl font-semibold text-white">{WIZARD_STEPS[step]}</h1>
          <p className="mt-2 text-[11px] leading-5 text-slate-500">
            Конфігурація зберігається з версіями, а під час запуску фіксується її незмінна копія.
          </p>
        </div>

        <div className="p-5 sm:p-6">
          {restored && (
            <p role="status" className="mb-4 text-sm text-cyan-300">
              Відновлено незавершену форму. Продовжіть створення випробування.
            </p>
          )}
          {storageFailed && (
            <p role="alert" className="mb-4 text-sm text-amber-300">
              Чернетку не збережено. Перевірте доступ до сховища браузера й повторіть спробу.
            </p>
          )}
          {step === 0 && <GeneralStep form={form} update={update} />}
          {step === 1 && <ObjectStep form={form} update={update} />}
          {step === 2 && <MethodStep form={form} update={update} />}
          {step === 3 && (
            <EquipmentStep
              form={form}
              update={update}
              hierarchy={selectionModel.hierarchy}
              eligibleCount={selectionModel.eligibleInventoryCount}
              selectionStatus={selectionStatus}
              selectionError={selectionError}
              onRetry={retrySelection}
            />
          )}
          {step === 4 && <SamplingStep form={form} update={update} />}
          {step > 3 && !formFrozen && !selectionReady && (
            <p role="status" className="mb-4 text-sm text-amber-300">
              {selectionStatus === "loading"
                ? "Перевіряємо вибрані канали…"
                : "Поверніться до кроку «Обладнання» й оновіть вибір каналів."}
            </p>
          )}
          {step === 5 && selectionReady && (
            <LimitsStep form={form} update={update} bindings={selectedBindings} />
          )}
          {step === 6 && <StagesStep form={form} update={update} />}
          {step === 7 && (formFrozen || selectionReady) && (
            <ReviewStep form={form} bindings={reviewBindings} />
          )}

          {error && (
            <div className="mt-5 rounded-2xl border border-red-300/15 bg-red-400/[0.045] p-4">
              <p className="text-[10px] font-semibold text-red-200">Операцію не завершено</p>
              <p className="mt-1 text-[10px] leading-5 text-slate-400">{error.message}</p>
              {createdSessionId && (
                <p className="mt-2 font-mono text-[9px] text-cyan-300">
                  Чернетка {createdSessionId} уже існує; повтор використає той самий вибір каналів без
                  дублювання.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/[0.055] p-5 sm:p-6">
          <button
            className="secondary-button gap-2"
            disabled={step === 0 || submitting || formFrozen}
            onClick={() => setStep((value) => Math.max(0, value - 1))}
          >
            <ArrowLeft className="h-4 w-4" />
            Назад
          </button>
          {step < WIZARD_STEPS.length - 1 ? (
            <button
              className="primary-button gap-2 disabled:cursor-not-allowed disabled:opacity-40"
              disabled={!stepValid || submitting}
              onClick={() => setStep((value) => Math.min(WIZARD_STEPS.length - 1, value + 1))}
            >
              Далі
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              className="primary-button gap-2 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={submitting || selectedKeyCount === 0 || (!formFrozen && !selectionReady)}
              onClick={() => void submit()}
            >
              {submitting ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {createdSessionId ? "Повторити без дублювання" : "Створити чернетку"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
