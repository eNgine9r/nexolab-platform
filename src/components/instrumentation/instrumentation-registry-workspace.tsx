"use client";

import { formatOperationalTimestamp } from "@/features/display-time/format";
import { useDisplayTimeZone } from "@/hooks/use-display-time-zone";

import { AlertTriangle, CheckCircle2, Gauge, Plus, RefreshCw, Save } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";

import {
  InstrumentationRegistryRepositoryError,
  type InstrumentAcceptanceRecord,
  type InstrumentationRegistryRepository,
  type InstrumentRegistryRecord,
  type InstrumentWriteInput,
  type PressureReference,
  type RegistryLifecycleState,
  type SignalRegistryRecord,
  type SignalWriteInput,
} from "@/features/instrumentation/instrumentation-repository";
import {
  findSignalQuantity,
  SIGNAL_QUANTITIES,
  suggestSignalBusinessKey,
  unitForSignalQuantity,
} from "@/features/instrumentation/signal-quantity-options";

type InstrumentDetails = {
  instrumentId: string;
  signals: SignalRegistryRecord[];
  acceptance: InstrumentAcceptanceRecord[];
};

type InstrumentDraft = {
  inventoryKey: string;
  displayName: string;
  instrumentKind: string;
  manufacturer: string;
  model: string;
  serialNumber: string;
  pressureReference: PressureReference | "";
  lifecycleState: RegistryLifecycleState;
};

type SignalDraft = {
  businessKey: string;
  displayName: string;
  physicalQuantity: string;
  engineeringUnit: string;
  lifecycleState: RegistryLifecycleState;
};

/** #1923: lifecycle states and pressure references in words; the stored values stay as they are. */
const LIFECYCLE_TEXT: Record<RegistryLifecycleState, string> = {
  active: "Активний",
  inactive: "Неактивний",
  retired: "Виведений з обліку",
};

const PRESSURE_REFERENCE_TEXT: Record<PressureReference, string> = {
  absolute: "абсолютний",
  gauge: "надлишковий",
};

const emptyInstrumentDraft: InstrumentDraft = {
  inventoryKey: "",
  displayName: "",
  instrumentKind: "",
  manufacturer: "",
  model: "",
  serialNumber: "",
  pressureReference: "",
  lifecycleState: "active",
};

const emptySignalDraft: SignalDraft = {
  businessKey: "",
  displayName: "",
  physicalQuantity: "",
  engineeringUnit: "",
  lifecycleState: "active",
};

export function InstrumentationRegistryWorkspace({
  repository,
  canManage,
}: {
  repository: InstrumentationRegistryRepository | null;
  canManage: boolean;
}) {
  const [instruments, setInstruments] = useState<InstrumentRegistryRecord[]>([]);
  const [selectedInstrumentId, setSelectedInstrumentId] = useState<string | null>(null);
  const [details, setDetails] = useState<InstrumentDetails | null>(null);
  const [organizationSignals, setOrganizationSignals] = useState<{
    repository: InstrumentationRegistryRepository;
    instruments: InstrumentRegistryRecord[];
    keys: string[];
  } | null>(null);
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [loading, setLoading] = useState(repository !== null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [createInstrumentOpen, setCreateInstrumentOpen] = useState(false);
  const [instrumentDraft, setInstrumentDraft] = useState<InstrumentDraft>(emptyInstrumentDraft);
  const [signalDraft, setSignalDraft] = useState<SignalDraft>(emptySignalDraft);
  const [acceptanceValue, setAcceptanceValue] = useState<"accepted" | "rejected">("accepted");
  const [acceptanceLabel, setAcceptanceLabel] = useState("");
  const [acceptanceAt, setAcceptanceAt] = useState(() => localDateTimeValue(new Date()));

  const loadBase = useCallback(
    async (preferredInstrumentId?: string) => {
      if (!repository) return;
      setLoading(true);
      setError(null);
      try {
        const next = await repository.listInstruments();
        setInstruments(next);
        const preferred =
          preferredInstrumentId && next.some((item) => item.id === preferredInstrumentId)
            ? preferredInstrumentId
            : selectedInstrumentId && next.some((item) => item.id === selectedInstrumentId)
              ? selectedInstrumentId
              : (next[0]?.id ?? null);
        setSelectedInstrumentId(preferred);
        if (next.length === 0) {
          setDetails(null);
          setSelectedSignalId(null);
        }
      } catch (cause) {
        setError(readError(cause, "Не вдалося завантажити реєстр приладів."));
      } finally {
        setLoading(false);
      }
    },
    [repository, selectedInstrumentId],
  );

  const loadDetails = useCallback(
    async (instrumentId: string) => {
      if (!repository) return;
      setDetailsLoading(true);
      setError(null);
      try {
        const [signals, acceptance] = await Promise.all([
          repository.listSignals(instrumentId),
          repository.listAcceptanceHistory(instrumentId),
        ]);
        setDetails({ instrumentId, signals, acceptance });
        setSelectedSignalId((current) =>
          current && signals.some((item) => item.id === current) ? current : (signals[0]?.id ?? null),
        );
      } catch (cause) {
        setDetails(null);
        setSelectedSignalId(null);
        setError(readError(cause, "Не вдалося завантажити сигнали та історію придатності для розрахунків."));
      } finally {
        setDetailsLoading(false);
      }
    },
    [repository],
  );

  useEffect(() => {
    if (!repository) return;
    let active = true;
    const controller = new AbortController();

    void repository
      .listInstruments(controller.signal)
      .then((next) => {
        if (!active) return;
        setInstruments(next);
        setSelectedInstrumentId((current) =>
          current && next.some((item) => item.id === current) ? current : (next[0]?.id ?? null),
        );
        if (next.length === 0) {
          setDetails(null);
          setSelectedSignalId(null);
        }
      })
      .catch((cause) => {
        if (!active || controller.signal.aborted) return;
        setError(readError(cause, "Не вдалося завантажити реєстр приладів."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [repository]);

  useEffect(() => {
    if (!repository || !selectedInstrumentId) return;
    let active = true;
    const controller = new AbortController();

    void Promise.resolve()
      .then(() => {
        if (active) setDetailsLoading(true);
      })
      .then(() =>
        Promise.all([
          repository.listSignals(selectedInstrumentId, controller.signal),
          repository.listAcceptanceHistory(selectedInstrumentId, controller.signal),
        ]),
      )
      .then(([signals, acceptance]) => {
        if (!active) return;
        setDetails({ instrumentId: selectedInstrumentId, signals, acceptance });
        setSelectedSignalId((current) =>
          current && signals.some((item) => item.id === current) ? current : (signals[0]?.id ?? null),
        );
      })
      .catch((cause) => {
        if (!active || controller.signal.aborted) return;
        setDetails(null);
        setSelectedSignalId(null);
        setError(readError(cause, "Не вдалося завантажити сигнали та історію придатності для розрахунків."));
      })
      .finally(() => {
        if (active) setDetailsLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [repository, selectedInstrumentId]);

  useEffect(() => {
    if (!repository || !canManage) return;
    let active = true;
    const controller = new AbortController();

    async function loadOrganizationSignals() {
      const keys: string[] = [];
      for (const instrument of instruments) {
        const signals = await repository!.listSignals(instrument.id, controller.signal);
        if (!active) return;
        keys.push(...signals.map((item) => item.businessKey));
      }
      if (active) setOrganizationSignals({ repository: repository!, instruments, keys });
    }

    void loadOrganizationSignals().catch((cause) => {
      if (!active || controller.signal.aborted) return;
      setError(readError(cause, "Не вдалося перевірити ключі сигналів організації. Натисніть «Оновити»."));
    });

    return () => {
      active = false;
      controller.abort();
    };
  }, [repository, instruments, canManage]);

  const selectedInstrument = useMemo(
    () => instruments.find((item) => item.id === selectedInstrumentId) ?? null,
    [instruments, selectedInstrumentId],
  );
  const currentDetails = details?.instrumentId === selectedInstrumentId ? details : null;
  const organizationKeys =
    organizationSignals?.repository === repository && organizationSignals.instruments === instruments
      ? organizationSignals.keys
      : null;
  const suggestedBusinessKey =
    currentDetails && organizationKeys
      ? suggestSignalBusinessKey(signalDraft.physicalQuantity, organizationKeys)
      : "";
  const selectedSignal = useMemo(
    () => currentDetails?.signals.find((item) => item.id === selectedSignalId) ?? null,
    [currentDetails?.signals, selectedSignalId],
  );
  const filteredInstruments = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("uk-UA");
    if (!normalized) return instruments;
    return instruments.filter((item) =>
      [
        item.inventoryKey,
        item.displayName,
        item.instrumentKind,
        item.manufacturer ?? "",
        item.model ?? "",
        item.serialNumber ?? "",
      ]
        .join(" ")
        .toLocaleLowerCase("uk-UA")
        .includes(normalized),
    );
  }, [instruments, query]);

  if (!repository) {
    return (
      <PanelMessage
        title="Реєстр приладів недоступний"
        text="Реєстр не підключено до локального сервера. Демонстраційні значення не використовуються."
      />
    );
  }

  async function mutate(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
    } catch (cause) {
      setError(readError(cause, "Операцію реєстру приладів відхилено."));
    } finally {
      setBusy(false);
    }
  }

  async function createInstrument(event: FormEvent) {
    event.preventDefault();
    if (!canManage || !validInstrumentDraft(instrumentDraft)) return;
    await mutate(async () => {
      const created = await repository!.createInstrument(toInstrumentInput(instrumentDraft));
      setInstrumentDraft(emptyInstrumentDraft);
      setCreateInstrumentOpen(false);
      setNotice(`Прилад ${created.displayName} створено. Придатність для розрахунків ще не визначено.`);
      await loadBase(created.id);
    });
  }

  async function saveInstrument(record: InstrumentRegistryRecord, input: InstrumentWriteInput) {
    if (!canManage) return;
    await mutate(async () => {
      const updated = await repository!.updateInstrument(record.id, input, record.version);
      setNotice(`Прилад ${updated.displayName} оновлено.`);
      await loadBase(updated.id);
    });
  }

  async function createSignal(event: FormEvent) {
    event.preventDefault();
    const draft = { ...signalDraft, businessKey: signalDraft.businessKey.trim() || suggestedBusinessKey };
    if (
      !canManage ||
      !selectedInstrument ||
      detailsLoading ||
      !currentDetails ||
      !organizationKeys ||
      !validSignalDraft(draft)
    ) {
      return;
    }
    await mutate(async () => {
      const created = await repository!.createSignal(selectedInstrument.id, toSignalInput(draft));
      setOrganizationSignals((current) =>
        current ? { ...current, keys: [...current.keys, created.businessKey] } : null,
      );
      setSignalDraft(emptySignalDraft);
      setSelectedSignalId(created.id);
      setNotice(`Сигнал ${created.displayName} створено.`);
      await loadDetails(selectedInstrument.id);
    });
  }

  async function saveSignal(record: SignalRegistryRecord, input: SignalWriteInput) {
    if (!canManage || !selectedInstrument) return;
    await mutate(async () => {
      const updated = await repository!.updateSignal(selectedInstrument.id, record.id, input, record.version);
      setSelectedSignalId(updated.id);
      setNotice(`Сигнал ${updated.displayName} оновлено.`);
      await loadBase(selectedInstrument.id);
      await loadDetails(selectedInstrument.id);
    });
  }

  async function appendAcceptance(event: FormEvent) {
    event.preventDefault();
    if (!canManage || !selectedInstrument) return;
    await mutate(async () => {
      const appended = await repository!.appendAcceptance(selectedInstrument.id, {
        acceptedForCalculation: acceptanceValue === "accepted",
        effectiveFrom: parseLocalDateTime(acceptanceAt),
        stateLabel: acceptanceLabel.trim() || null,
      });
      setAcceptanceLabel("");
      setNotice(
        appended.acceptedForCalculation
          ? "Прилад визнано придатним для розрахунків. Це не є апаратною перевіркою чи калібруванням."
          : "Придатність для розрахунків відкликано з указаного часу набрання чинності.",
      );
      await loadDetails(selectedInstrument.id);
    });
  }

  return (
    <div className="space-y-4" data-testid="instrumentation-registry-workspace">
      <section className="rounded-3xl border border-cyan-300/10 bg-[#091a31]/90 p-5 shadow-2xl shadow-black/20 sm:p-6">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex items-start gap-3">
            <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-cyan-300/20 bg-cyan-400/10">
              <Gauge className="h-6 w-6 text-cyan-200" />
            </div>
            <div>
              <p className="text-xs tracking-[0.22em] text-cyan-300 uppercase">
                Налаштування · інженерний реєстр
              </p>
              <h1 className="mt-1 text-2xl font-semibold text-white">Метрологічний реєстр сигналів</h1>
              <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-400">
                Опис вимірювальних приладів і їхніх сигналів (величина, одиниця, придатність для розрахунків).
                Тут прилад не підключається і показників не дає: щоб підключити прилад і бачити його
                показники, відкрийте{" "}
                <a href="/equipment?section=connections" className="text-cyan-300 underline">
                  Обладнання → Підключення
                </a>
                .
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadBase(selectedInstrumentId ?? undefined)}
            disabled={loading || busy}
            className={secondaryButtonClass}
          >
            <RefreshCw className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"} />
            Оновити
          </button>
        </div>

        {!canManage ? (
          <div className="mt-4 rounded-xl border border-slate-400/15 bg-slate-400/[0.05] p-3 text-xs text-slate-300">
            Режим перегляду. Створювати й змінювати записи може лише користувач із правом керування
            обладнанням.
          </div>
        ) : null}
        {error ? <Notice tone="error" text={error} /> : null}
        {notice ? <Notice tone="success" text={notice} /> : null}
      </section>

      <section className="grid gap-4 2xl:grid-cols-[minmax(340px,0.75fr)_minmax(0,1.25fr)]">
        <div className="rounded-3xl border border-white/[0.08] bg-[#091a31]/90 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] tracking-[0.16em] text-slate-500 uppercase">Прилади реєстру</p>
              <h2 className="mt-1 text-lg font-semibold text-white">Реєстр приладів</h2>
            </div>
            {canManage ? (
              <button
                type="button"
                onClick={() => setCreateInstrumentOpen((value) => !value)}
                className={primaryButtonClass}
              >
                <Plus className="h-3.5 w-3.5" /> Новий прилад
              </button>
            ) : null}
          </div>
          <input
            aria-label="Пошук приладів"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Пошук за назвою, інвентарним номером, моделлю…"
            className="mt-3 w-full rounded-xl border border-white/10 bg-[#06142a] px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-cyan-300/40"
          />
          {createInstrumentOpen && canManage ? (
            <InstrumentCreateForm
              draft={instrumentDraft}
              setDraft={setInstrumentDraft}
              busy={busy}
              onSubmit={createInstrument}
            />
          ) : null}
          <div className="mt-3 grid gap-2">
            {!loading && filteredInstruments.length === 0 ? (
              <p className="rounded-xl border border-white/[0.06] p-4 text-sm text-slate-500">
                Приладів у реєстрі ще немає.
              </p>
            ) : null}
            {filteredInstruments.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === selectedInstrumentId}
                onClick={() => {
                  setSelectedInstrumentId(item.id);
                  setError(null);
                  setNotice(null);
                }}
                className={
                  item.id === selectedInstrumentId
                    ? "rounded-2xl border border-cyan-300/25 bg-cyan-400/[0.08] p-3 text-left"
                    : "rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3 text-left hover:border-white/15"
                }
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-white">{item.displayName}</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {item.inventoryKey} · {item.instrumentKind}
                    </p>
                  </div>
                  <StatusChip text={lifecycleLabel(item.lifecycleState)} />
                </div>
                <p className="mt-2 text-[10px] text-slate-600">
                  v{item.version}
                  {item.pressureReference ? ` · ${item.pressureReference}` : ""}
                </p>
              </button>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-4">
          {!selectedInstrument ? (
            <PanelMessage
              title={loading ? "Завантаження…" : "Виберіть прилад"}
              text="Сигнали й придатність для розрахунків показано для вибраного приладу."
            />
          ) : (
            <>
              <InstrumentEditor
                key={`${selectedInstrument.id}-v${selectedInstrument.version}`}
                instrument={selectedInstrument}
                canManage={canManage}
                busy={busy}
                onSave={saveInstrument}
              />

              <section className="rounded-3xl border border-white/[0.08] bg-[#091a31]/90 p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] tracking-[0.16em] text-slate-500 uppercase">Сигнали</p>
                    <h2 className="mt-1 text-lg font-semibold text-white">
                      Signals · {selectedInstrument.displayName}
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Фізична величина описує лише вимірювання; роль у холодильному контурі тут не задається.
                    </p>
                  </div>
                  {detailsLoading ? <span className="text-xs text-slate-500">Оновлення…</span> : null}
                </div>

                {canManage ? (
                  <SignalCreateForm
                    draft={signalDraft}
                    setDraft={setSignalDraft}
                    busy={busy || detailsLoading || !currentDetails || !organizationKeys}
                    suggestedBusinessKey={suggestedBusinessKey}
                    onSubmit={createSignal}
                  />
                ) : null}

                <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(220px,0.65fr)_minmax(0,1.35fr)]">
                  <div className="grid content-start gap-2">
                    {(currentDetails?.signals ?? []).length === 0 ? (
                      <p className="rounded-xl border border-white/[0.06] p-3 text-xs text-slate-500">
                        У цього приладу ще немає сигналів.
                      </p>
                    ) : null}
                    {(currentDetails?.signals ?? []).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        aria-pressed={item.id === selectedSignalId}
                        onClick={() => setSelectedSignalId(item.id)}
                        className={
                          item.id === selectedSignalId
                            ? "rounded-xl border border-cyan-300/25 bg-cyan-400/[0.07] p-3 text-left"
                            : "rounded-xl border border-white/[0.06] p-3 text-left"
                        }
                      >
                        <p className="text-xs font-medium text-white">{item.displayName}</p>
                        <p className="mt-1 text-[10px] text-slate-500">
                          {item.physicalQuantity} · {item.engineeringUnit} · v{item.version}
                        </p>
                      </button>
                    ))}
                  </div>
                  {selectedSignal ? (
                    <SignalEditor
                      key={`${selectedSignal.id}-v${selectedSignal.version}`}
                      signal={selectedSignal}
                      canManage={canManage}
                      busy={busy}
                      onSave={saveSignal}
                    />
                  ) : (
                    <div className="grid min-h-36 place-items-center rounded-xl border border-white/[0.06] text-xs text-slate-500">
                      Виберіть сигнал.
                    </div>
                  )}
                </div>
              </section>

              <AcceptanceSection
                history={currentDetails?.acceptance ?? []}
                canManage={canManage}
                busy={busy}
                value={acceptanceValue}
                setValue={setAcceptanceValue}
                label={acceptanceLabel}
                setLabel={setAcceptanceLabel}
                effectiveAt={acceptanceAt}
                setEffectiveAt={setAcceptanceAt}
                onSubmit={appendAcceptance}
              />
            </>
          )}
        </div>
      </section>
    </div>
  );
}

function InstrumentCreateForm({
  draft,
  setDraft,
  busy,
  onSubmit,
}: {
  draft: InstrumentDraft;
  setDraft: (value: InstrumentDraft) => void;
  busy: boolean;
  onSubmit: (event: FormEvent) => void;
}) {
  return (
    <form onSubmit={onSubmit} className="mt-4 rounded-2xl border border-cyan-300/12 bg-cyan-400/[0.03] p-3">
      <p className="text-xs font-medium text-white">Новий прилад</p>
      <InstrumentFields draft={draft} setDraft={setDraft} prefix="create" />
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-[10px] text-amber-200">
          Після створення прилад не стає придатним для розрахунків автоматично.
        </p>
        <button type="submit" disabled={busy || !validInstrumentDraft(draft)} className={primaryButtonClass}>
          Створити
        </button>
      </div>
    </form>
  );
}

function InstrumentEditor({
  instrument,
  canManage,
  busy,
  onSave,
}: {
  instrument: InstrumentRegistryRecord;
  canManage: boolean;
  busy: boolean;
  onSave: (record: InstrumentRegistryRecord, input: InstrumentWriteInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState<InstrumentDraft>(() => instrumentDraftFrom(instrument));

  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#091a31]/90 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] tracking-[0.16em] text-cyan-300 uppercase">Дані приладу</p>
          <h2 className="mt-1 text-xl font-semibold text-white">{instrument.displayName}</h2>
          <p className="mt-1 text-xs text-slate-500">
            {instrument.id} · canonical version {instrument.version}
          </p>
        </div>
        <StatusChip text={lifecycleLabel(instrument.lifecycleState)} />
      </div>

      {canManage ? (
        <form
          className="mt-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (validInstrumentDraft(draft))
              void onSave(instrument, toInstrumentInput(draft, instrument.metadata));
          }}
        >
          <InstrumentFields draft={draft} setDraft={setDraft} prefix="edit" />
          <div className="mt-3 flex justify-end">
            <button
              type="submit"
              disabled={busy || !validInstrumentDraft(draft)}
              className={primaryButtonClass}
            >
              <Save className="h-3.5 w-3.5" /> Зберегти прилад
            </button>
          </div>
        </form>
      ) : (
        <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          <Fact label="Інвентарний номер" value={instrument.inventoryKey} />
          <Fact label="Тип" value={instrument.instrumentKind} />
          <Fact
            label="Відлік тиску"
            value={
              instrument.pressureReference
                ? PRESSURE_REFERENCE_TEXT[instrument.pressureReference]
                : "Не задано"
            }
          />
          <Fact label="Виробник" value={instrument.manufacturer ?? "—"} />
          <Fact label="Модель" value={instrument.model ?? "—"} />
          <Fact label="Серійний номер" value={instrument.serialNumber ?? "—"} />
        </div>
      )}
    </section>
  );
}

function InstrumentFields({
  draft,
  setDraft,
  prefix,
}: {
  draft: InstrumentDraft;
  setDraft: (value: InstrumentDraft) => void;
  prefix: "create" | "edit";
}) {
  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      <Field label="Інвентарний номер">
        <input
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: інвентарний номер приладу`}
          value={draft.inventoryKey}
          onChange={(event) => setDraft({ ...draft, inventoryKey: event.target.value })}
          className={inputClass}
          required
        />
      </Field>
      <Field label="Назва">
        <input
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: назва приладу`}
          value={draft.displayName}
          onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
          className={inputClass}
          required
        />
      </Field>
      <Field label="Тип приладу">
        <input
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: тип приладу`}
          value={draft.instrumentKind}
          onChange={(event) => setDraft({ ...draft, instrumentKind: event.target.value })}
          placeholder="pressure_transmitter"
          className={inputClass}
          required
        />
      </Field>
      <Field label="Виробник">
        <input
          value={draft.manufacturer}
          onChange={(event) => setDraft({ ...draft, manufacturer: event.target.value })}
          className={inputClass}
        />
      </Field>
      <Field label="Модель">
        <input
          value={draft.model}
          onChange={(event) => setDraft({ ...draft, model: event.target.value })}
          className={inputClass}
        />
      </Field>
      <Field label="Серійний номер">
        <input
          value={draft.serialNumber}
          onChange={(event) => setDraft({ ...draft, serialNumber: event.target.value })}
          className={inputClass}
        />
      </Field>
      <Field label="Відлік тиску">
        <select
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: відлік тиску приладу`}
          value={draft.pressureReference}
          onChange={(event) =>
            setDraft({ ...draft, pressureReference: event.target.value as PressureReference | "" })
          }
          className={inputClass}
        >
          <option value="">Не задано</option>
          <option value="gauge">надлишковий</option>
          <option value="absolute">абсолютний</option>
        </select>
      </Field>
      <Field label="Стан">
        <select
          value={draft.lifecycleState}
          onChange={(event) =>
            setDraft({ ...draft, lifecycleState: event.target.value as RegistryLifecycleState })
          }
          className={inputClass}
        >
          <option value="active">{LIFECYCLE_TEXT.active}</option>
          <option value="inactive">{LIFECYCLE_TEXT.inactive}</option>
          <option value="retired">{LIFECYCLE_TEXT.retired}</option>
        </select>
      </Field>
      <div className="rounded-xl border border-amber-400/15 bg-amber-400/[0.04] p-3 text-[10px] leading-5 text-amber-100">
        Відлік тиску (абсолютний чи надлишковий) задається явно. Сервер не прийме прив’язку тиску, якщо відлік
        не задано або він не підходить.
      </div>
    </div>
  );
}

function SignalCreateForm({
  draft,
  setDraft,
  busy,
  suggestedBusinessKey,
  onSubmit,
}: {
  draft: SignalDraft;
  setDraft: (value: SignalDraft) => void;
  busy: boolean;
  suggestedBusinessKey: string;
  onSubmit: (event: FormEvent) => void;
}) {
  const completeDraft = { ...draft, businessKey: draft.businessKey.trim() || suggestedBusinessKey };
  return (
    <form onSubmit={onSubmit} className="mt-4 rounded-2xl border border-white/[0.07] bg-[#06142a]/70 p-3">
      <p className="text-xs font-medium text-white">Новий сигнал</p>
      <SignalFields
        draft={draft}
        setDraft={setDraft}
        prefix="create"
        suggestedBusinessKey={suggestedBusinessKey}
      />
      <div className="mt-3 flex justify-end">
        <button
          type="submit"
          disabled={busy || !validSignalDraft(completeDraft)}
          className={primaryButtonClass}
        >
          <Plus className="h-3.5 w-3.5" /> Створити сигнал
        </button>
      </div>
    </form>
  );
}

function SignalEditor({
  signal,
  canManage,
  busy,
  onSave,
}: {
  signal: SignalRegistryRecord;
  canManage: boolean;
  busy: boolean;
  onSave: (record: SignalRegistryRecord, input: SignalWriteInput) => Promise<void>;
}) {
  const [draft, setDraft] = useState<SignalDraft>(() => signalDraftFrom(signal));

  if (!canManage) {
    return (
      <div className="rounded-xl border border-white/[0.06] p-4">
        <p className="text-sm font-medium text-white">{signal.displayName}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <Fact label="Ключ сигналу" value={signal.businessKey} />
          <Fact label="Фізична величина" value={signal.physicalQuantity} />
          <Fact label="Інженерна одиниця" value={signal.engineeringUnit} />
          <Fact label="Стан" value={LIFECYCLE_TEXT[signal.lifecycleState] ?? signal.lifecycleState} />
        </div>
      </div>
    );
  }

  return (
    <form
      className="rounded-xl border border-white/[0.06] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (validSignalDraft(draft)) void onSave(signal, toSignalInput(draft, signal.metadata));
      }}
    >
      <p className="text-xs text-cyan-300">Signal v{signal.version}</p>
      <SignalFields draft={draft} setDraft={setDraft} prefix="edit" />
      <div className="mt-3 flex justify-end">
        <button type="submit" disabled={busy || !validSignalDraft(draft)} className={primaryButtonClass}>
          <Save className="h-3.5 w-3.5" /> Зберегти сигнал
        </button>
      </div>
    </form>
  );
}

function SignalFields({
  draft,
  setDraft,
  prefix,
  suggestedBusinessKey = "",
}: {
  draft: SignalDraft;
  setDraft: (value: SignalDraft) => void;
  prefix: "create" | "edit";
  suggestedBusinessKey?: string;
}) {
  const labelPrefix = prefix === "create" ? "Новий сигнал" : "Редагування сигналу";
  const quantity = findSignalQuantity(draft.physicalQuantity);
  const [custom, setCustom] = useState(
    () =>
      Boolean(draft.physicalQuantity && !quantity) ||
      Boolean(draft.engineeringUnit && !quantity?.units.some((unit) => unit.value === draft.engineeringUnit)),
  );

  return (
    <div className="mt-3 grid gap-3 md:grid-cols-2">
      <Field label="Ключ сигналу">
        <input
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: ключ сигналу`}
          value={draft.businessKey.trim() ? draft.businessKey : suggestedBusinessKey}
          onChange={(event) => setDraft({ ...draft, businessKey: event.target.value })}
          className={inputClass}
          required
        />
      </Field>
      <Field label="Назва">
        <input
          aria-label={`${prefix === "create" ? "Новий" : "Зміна"}: назва сигналу`}
          value={draft.displayName}
          onChange={(event) => setDraft({ ...draft, displayName: event.target.value })}
          className={inputClass}
          required
        />
      </Field>
      <Field label="Фізична величина">
        <select
          aria-label={`${labelPrefix}: фізична величина`}
          value={custom ? "__custom__" : (quantity?.value ?? "")}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "__custom__") {
              setCustom(true);
              return;
            }
            setCustom(false);
            setDraft({
              ...draft,
              physicalQuantity: value,
              engineeringUnit: unitForSignalQuantity(value, draft.engineeringUnit),
            });
          }}
          className={inputClass}
        >
          <option value="">Оберіть величину</option>
          {SIGNAL_QUANTITIES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          <option value="__custom__">Інша величина / технічне введення</option>
        </select>
      </Field>
      {custom ? (
        <>
          <Field label="Ключ фізичної величини">
            <input
              aria-label={`${labelPrefix}: ключ величини`}
              value={draft.physicalQuantity}
              onChange={(event) => setDraft({ ...draft, physicalQuantity: event.target.value })}
              className={inputClass}
              required
            />
          </Field>
          <Field label="Ключ одиниці">
            <input
              aria-label={`${labelPrefix}: одиниця вимірювання`}
              value={draft.engineeringUnit}
              onChange={(event) => setDraft({ ...draft, engineeringUnit: event.target.value })}
              className={inputClass}
              required
            />
          </Field>
        </>
      ) : (
        <Field label="Одиниця вимірювання">
          <select
            aria-label={`${labelPrefix}: одиниця вимірювання`}
            value={draft.engineeringUnit}
            onChange={(event) => setDraft({ ...draft, engineeringUnit: event.target.value })}
            className={inputClass}
            disabled={!quantity}
            required
          >
            <option value="">Оберіть одиницю за даними приладу</option>
            {quantity?.units.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Стан">
        <select
          value={draft.lifecycleState}
          onChange={(event) =>
            setDraft({ ...draft, lifecycleState: event.target.value as RegistryLifecycleState })
          }
          className={inputClass}
        >
          <option value="active">{LIFECYCLE_TEXT.active}</option>
          <option value="inactive">{LIFECYCLE_TEXT.inactive}</option>
          <option value="retired">{LIFECYCLE_TEXT.retired}</option>
        </select>
      </Field>
      <div className="rounded-xl border border-cyan-300/10 bg-cyan-400/[0.03] p-3 text-[10px] leading-5 text-slate-400">
        Обирайте величину й одиницю за підтвердженими даними приладу. Вибір не перетворює покази й не змінює
        масштабування. Призначення сигналу в контурі перевіряється окремо; технічне введення зберігає
        нестандартні значення.
      </div>
    </div>
  );
}

function AcceptanceSection({
  history,
  canManage,
  busy,
  value,
  setValue,
  label,
  setLabel,
  effectiveAt,
  setEffectiveAt,
  onSubmit,
}: {
  history: InstrumentAcceptanceRecord[];
  canManage: boolean;
  busy: boolean;
  value: "accepted" | "rejected";
  setValue: (value: "accepted" | "rejected") => void;
  label: string;
  setLabel: (value: string) => void;
  effectiveAt: string;
  setEffectiveAt: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const displayTimeZone = useDisplayTimeZone();
  const current = [...history].reverse().find((item) => item.effectiveTo === null) ?? null;
  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#091a31]/90 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[10px] tracking-[0.16em] text-slate-500 uppercase">
            Придатність для розрахунків
          </p>
          <h2 className="mt-1 text-lg font-semibold text-white">Історія придатності для розрахунків</h2>
        </div>
        <StatusChip
          text={
            current
              ? current.acceptedForCalculation
                ? "Придатний для розрахунків"
                : "Непридатний"
              : "Придатність не визначено"
          }
        />
      </div>
      <div className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.05] p-3 text-xs leading-5 text-amber-100">
        <AlertTriangle className="mr-2 inline h-4 w-4" />
        Придатний для розрахунків ≠ відкалібрований ≠ перевірений на обладнанні. Ця дія лише визначає, чи
        використовуються покази приладу в розрахунках.
      </div>
      <div className="mt-3 grid gap-2">
        {history.length === 0 ? (
          <p className="text-xs text-slate-500">
            Історії придатності ще немає. Прилад не потрапить до розрахунків.
          </p>
        ) : null}
        {history.map((item) => (
          <div key={item.id} className="rounded-xl border border-white/[0.06] bg-[#06142a]/70 p-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-slate-200">
                Запис {item.revision} · {item.acceptedForCalculation ? "придатний" : "непридатний"}
              </p>
              <span className="text-[10px] text-slate-600">{item.stateLabel ?? "без позначки"}</span>
            </div>
            <p className="mt-1 text-[10px] text-slate-500">
              {formatTimestamp(item.effectiveFrom, displayTimeZone)} →{" "}
              {item.effectiveTo ? formatTimestamp(item.effectiveTo, displayTimeZone) : "поточний"}
            </p>
          </div>
        ))}
      </div>

      {canManage ? (
        <form onSubmit={onSubmit} className="mt-4 grid gap-3 md:grid-cols-3">
          <Field label="Придатність для розрахунків">
            <select
              value={value}
              onChange={(event) => setValue(event.target.value as "accepted" | "rejected")}
              className={inputClass}
            >
              <option value="accepted">Придатний для розрахунків</option>
              <option value="rejected">Непридатний</option>
            </select>
          </Field>
          <Field label="Позначка стану">
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="наприклад, погоджено лабораторією"
              className={inputClass}
            />
          </Field>
          <Field label="Діє з">
            <input
              type="datetime-local"
              value={effectiveAt}
              onChange={(event) => setEffectiveAt(event.target.value)}
              className={inputClass}
              required
            />
          </Field>
          <div className="flex justify-end md:col-span-3">
            <button type="submit" disabled={busy || !effectiveAt} className={primaryButtonClass}>
              <CheckCircle2 className="h-3.5 w-3.5" /> Додати запис придатності
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
      <p className="text-[10px] text-slate-500">{label}</p>
      <p className="mt-1 text-xs break-words text-slate-200">{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-xs text-slate-400">
      <span>{label}</span>
      {children}
    </label>
  );
}

function StatusChip({ text }: { text: string }) {
  return (
    <span className="rounded-full border border-white/[0.08] bg-white/[0.035] px-2.5 py-1 text-[10px] text-slate-300">
      {text}
    </span>
  );
}

function Notice({ tone, text }: { tone: "error" | "success"; text: string }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "mt-4 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-3 text-xs text-rose-200"
          : "mt-4 rounded-xl border border-emerald-400/20 bg-emerald-400/[0.06] p-3 text-xs text-emerald-200"
      }
    >
      {text}
    </div>
  );
}

function PanelMessage({ title, text }: { title: string; text: string }) {
  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#091a31]/90 p-8 text-center">
      <Gauge className="mx-auto h-6 w-6 text-slate-600" />
      <h2 className="mt-3 text-sm font-semibold text-white">{title}</h2>
      <p className="mt-2 text-xs text-slate-500">{text}</p>
    </section>
  );
}

function instrumentDraftFrom(record: InstrumentRegistryRecord): InstrumentDraft {
  return {
    inventoryKey: record.inventoryKey,
    displayName: record.displayName,
    instrumentKind: record.instrumentKind,
    manufacturer: record.manufacturer ?? "",
    model: record.model ?? "",
    serialNumber: record.serialNumber ?? "",
    pressureReference: record.pressureReference ?? "",
    lifecycleState: record.lifecycleState,
  };
}

function signalDraftFrom(record: SignalRegistryRecord): SignalDraft {
  return {
    businessKey: record.businessKey,
    displayName: record.displayName,
    physicalQuantity: record.physicalQuantity,
    engineeringUnit: record.engineeringUnit,
    lifecycleState: record.lifecycleState,
  };
}

function toInstrumentInput(
  draft: InstrumentDraft,
  metadata: InstrumentWriteInput["metadata"] = {},
): InstrumentWriteInput {
  return {
    inventoryKey: draft.inventoryKey.trim(),
    displayName: draft.displayName.trim(),
    instrumentKind: draft.instrumentKind.trim(),
    manufacturer: optionalText(draft.manufacturer),
    model: optionalText(draft.model),
    serialNumber: optionalText(draft.serialNumber),
    pressureReference: draft.pressureReference || null,
    lifecycleState: draft.lifecycleState,
    metadata,
  };
}

function toSignalInput(draft: SignalDraft, metadata: SignalWriteInput["metadata"] = {}): SignalWriteInput {
  return {
    businessKey: draft.businessKey.trim(),
    displayName: draft.displayName.trim(),
    physicalQuantity: draft.physicalQuantity.trim(),
    engineeringUnit: draft.engineeringUnit.trim(),
    lifecycleState: draft.lifecycleState,
    metadata,
  };
}

function validInstrumentDraft(draft: InstrumentDraft): boolean {
  return Boolean(draft.inventoryKey.trim() && draft.displayName.trim() && draft.instrumentKind.trim());
}

function validSignalDraft(draft: SignalDraft): boolean {
  return Boolean(
    draft.businessKey.trim() &&
    draft.displayName.trim() &&
    draft.physicalQuantity.trim() &&
    draft.engineeringUnit.trim(),
  );
}

function optionalText(value: string): string | null {
  const normalized = value.trim();
  return normalized || null;
}

function lifecycleLabel(value: RegistryLifecycleState): string {
  if (value === "active") return "Активний";
  if (value === "inactive") return "Неактивний";
  return "Виведений";
}

function localDateTimeValue(date: Date): string {
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function parseLocalDateTime(value: string): Date {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) {
    throw new Error("Вкажіть коректний час, з якого діє запис.");
  }
  return date;
}

function formatTimestamp(value: string, displayTimeZone: string): string {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? formatOperationalTimestamp(date, displayTimeZone, {
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      })
    : value;
}

function readError(cause: unknown, fallback: string): string {
  if (cause instanceof InstrumentationRegistryRepositoryError) {
    const versionHint =
      cause.actualVersion !== null
        ? ` Актуальна версія: ${cause.actualVersion}; очікувалась ${cause.expectedVersion ?? "—"}.`
        : "";
    return `${cause.message} (${cause.code}).${versionHint}`;
  }
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

const inputClass =
  "w-full rounded-xl border border-white/10 bg-[#06142a] px-3 py-2.5 text-sm text-slate-100 outline-none transition focus:border-cyan-300/40";
const primaryButtonClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-[#031021] disabled:cursor-not-allowed disabled:opacity-40";
const secondaryButtonClass =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.05] px-3.5 py-2 text-xs text-cyan-100 disabled:opacity-40";
