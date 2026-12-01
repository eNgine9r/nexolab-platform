"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { AlertTriangle, CopyPlus, Pencil, Plus, Trash2, X } from "lucide-react";

import { RefrigerationIconButton } from "@/components/refrigeration/refrigeration-icon-button";
import type { EquipmentLifecycleStatus, RefrigerationEquipment } from "@/data/refrigeration";
import type {
  RefrigerationEquipmentCreateInput,
  RefrigerationEquipmentUpdateInput,
} from "@/features/refrigeration/equipment-repository";
import {
  completeEquipmentInput,
  defaultSensorSource,
  editableDetailValue,
} from "@/features/refrigeration/simple-equipment-input";

export type EquipmentNodeOption = {
  nodeId: string;
  displayName: string;
  state: string;
};

type PassportDialogMode = "create" | "duplicate" | "edit";

const initialForm: RefrigerationEquipmentCreateInput = {
  code: "",
  name: "",
  location: "",
  laboratory: "",
  zone: "",
  nodeId: "",
  type: "Холодильна вітрина",
  manufacturer: "",
  model: "",
  serialNumber: "",
  temperatureClass: "",
  installedAt: "",
  servicedAt: "",
  lifecycleStatus: "active",
  totalSensors: 48,
};

export function CreateEquipmentDialog({
  open,
  busy,
  error,
  nodeOptions = [],
  initialValue,
  intent = "create",
  existingCodes = [],
  onClose,
  onSubmit,
}: {
  open: boolean;
  busy: boolean;
  error: string | null;
  nodeOptions?: EquipmentNodeOption[];
  initialValue?: RefrigerationEquipmentCreateInput | null;
  intent?: "create" | "duplicate";
  existingCodes?: readonly string[];
  onClose: () => void;
  onSubmit: (input: RefrigerationEquipmentCreateInput) => Promise<void>;
}) {
  if (!open) return null;
  return (
    <EquipmentPassportDialog
      key={intent}
      mode={intent}
      busy={busy}
      error={error}
      initialValue={initialValue ?? initialForm}
      nodeOptions={nodeOptions}
      existingCodes={existingCodes}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

export function EditEquipmentDialog({
  equipment,
  busy,
  error,
  nodeOptions,
  onClose,
  onSubmit,
}: {
  equipment: RefrigerationEquipment | null;
  busy: boolean;
  error: string | null;
  nodeOptions: EquipmentNodeOption[];
  onClose: () => void;
  onSubmit: (input: RefrigerationEquipmentUpdateInput) => Promise<void>;
}) {
  if (!equipment) return null;
  return (
    <EquipmentPassportDialog
      key={equipment.id}
      mode="edit"
      busy={busy}
      error={error}
      initialValue={equipmentToInput(equipment)}
      nodeOptions={nodeOptions}
      existingCodes={[]}
      onClose={onClose}
      onSubmit={onSubmit}
    />
  );
}

function EquipmentPassportDialog({
  mode,
  busy,
  error,
  initialValue,
  nodeOptions,
  existingCodes,
  onClose,
  onSubmit,
}: {
  mode: PassportDialogMode;
  busy: boolean;
  error: string | null;
  initialValue: RefrigerationEquipmentCreateInput;
  nodeOptions: EquipmentNodeOption[];
  existingCodes: readonly string[];
  onClose: () => void;
  onSubmit: (input: RefrigerationEquipmentCreateInput) => Promise<void>;
}) {
  // #1953: the only sensor source of a typical installation is preselected for a new cabinet
  const [form, setForm] = useState(() =>
    mode === "create" && !initialValue.nodeId
      ? { ...initialValue, nodeId: defaultSensorSource(nodeOptions) }
      : initialValue,
  );
  const [retirementConfirmed, setRetirementConfirmed] = useState(false);
  const titleId = useId();
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => nameField.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  const update = <K extends keyof RefrigerationEquipmentCreateInput>(
    key: K,
    value: RefrigerationEquipmentCreateInput[K],
  ) => {
    setForm((current) => ({ ...current, [key]: value }));
    if (key === "lifecycleStatus" && value !== "retired") {
      setRetirementConfirmed(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (form.lifecycleStatus === "retired" && !retirementConfirmed) return;
    // #1953: only the name is required; blank details the server still requires become «Не вказано»
    await onSubmit(completeEquipmentInput(form, { existingCodes, nowMs: Date.now() }));
  };

  const retirementBlocked = form.lifecycleStatus === "retired" && !retirementConfirmed;
  const title =
    mode === "create"
      ? "Нова вітрина"
      : mode === "duplicate"
        ? "Копія холодильного обладнання"
        : "Редагування паспорта";

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-white/10 bg-[#091a31] shadow-[0_32px_100px_rgba(0,0,0,.55)]"
      >
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.07] bg-[#091a31]/95 px-5 py-4 backdrop-blur">
          <div>
            <p className="text-[10px] font-semibold tracking-[0.18em] text-cyan-300 uppercase">
              Паспорт вітрини
            </p>
            <h2 id={titleId} className="mt-1 text-lg font-semibold text-white">
              {title}
            </h2>
          </div>
          <RefrigerationIconButton label="Закрити форму" onClick={onClose} disabled={busy}>
            <X className="h-4 w-4" />
          </RefrigerationIconButton>
        </header>

        <form onSubmit={submit} className="p-5">
          {mode === "duplicate" ? (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-blue-400/20 bg-blue-500/10 p-4 text-xs leading-5 text-blue-100">
              <CopyPlus className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Перенесено лише технічні параметри паспорта. Перевірте назву, код і розташування та введіть
                новий серійний номер. Датчики, фото, схеми, історія й аудит не копіюються.
              </span>
            </div>
          ) : null}

          <fieldset disabled={busy} className="disabled:opacity-45">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Назва" required>
                <input
                  ref={nameField}
                  required
                  value={form.name}
                  onChange={(event) => update("name", event.target.value)}
                  className={inputClass}
                  placeholder="Вітрина №108-01"
                />
              </Field>
              <Field label="Кліматична камера" hint="Звідки беруться показники датчиків">
                <select
                  value={form.nodeId}
                  onChange={(event) => update("nodeId", event.target.value)}
                  className={inputClass}
                >
                  <option value="">Без кліматичної камери</option>
                  {nodeOptions.map((node) => (
                    <option key={node.nodeId} value={node.nodeId} disabled={node.state !== "active"}>
                      {node.displayName}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <details
              className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.02] p-4"
              open={mode !== "create"}
            >
              <summary className="cursor-pointer text-xs font-semibold text-slate-200">
                Додаткові відомості (необов’язково)
              </summary>
              <p className="mt-2 text-[11px] leading-5 text-slate-500">
                Код створюється автоматично; незаповнені поля зберігаються як «Не вказано» і їх можна змінити
                пізніше.
              </p>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Код обладнання">
                  <input
                    value={form.code}
                    onChange={(event) => update("code", event.target.value)}
                    className={inputClass}
                    placeholder="CS-P1250-2026-108-01"
                  />
                </Field>
                <Field label="Тип">
                  <select
                    value={form.type}
                    onChange={(event) => update("type", event.target.value)}
                    className={inputClass}
                  >
                    <option>Холодильна вітрина</option>
                    <option>Холодильна камера</option>
                    <option>Морозильна вітрина</option>
                    <option>Інше холодильне обладнання</option>
                  </select>
                </Field>
                <Field label="Розташування" hint="Каталог і звіти">
                  <input
                    value={form.location}
                    onChange={(event) => update("location", event.target.value)}
                    className={inputClass}
                    placeholder="Лабораторія 1 · Зона C"
                  />
                </Field>
                <Field label="Виробник">
                  <input
                    value={form.manufacturer}
                    onChange={(event) => update("manufacturer", event.target.value)}
                    className={inputClass}
                    placeholder="Виробник"
                  />
                </Field>
                <Field label="Модель">
                  <input
                    value={form.model}
                    onChange={(event) => update("model", event.target.value)}
                    className={inputClass}
                    placeholder="Модель"
                  />
                </Field>
                <Field label="Серійний номер" hint={mode === "duplicate" ? "Новий" : undefined}>
                  <input
                    value={form.serialNumber}
                    onChange={(event) => update("serialNumber", event.target.value)}
                    className={inputClass}
                    placeholder="SN-00001"
                  />
                </Field>
                <Field label="Температурний клас">
                  <input
                    value={form.temperatureClass}
                    onChange={(event) => update("temperatureClass", event.target.value)}
                    className={inputClass}
                    placeholder="3M1 (0…+5 °C)"
                  />
                </Field>
                <Field label="Лабораторія">
                  <input
                    value={form.laboratory}
                    onChange={(event) => update("laboratory", event.target.value)}
                    className={inputClass}
                    placeholder="Лабораторія 1"
                  />
                </Field>
                <Field label="Зона">
                  <input
                    value={form.zone}
                    onChange={(event) => update("zone", event.target.value)}
                    className={inputClass}
                    placeholder="Зона C"
                  />
                </Field>
                <Field label="Стан">
                  <select
                    value={form.lifecycleStatus}
                    onChange={(event) =>
                      update("lifecycleStatus", event.target.value as EquipmentLifecycleStatus)
                    }
                    className={inputClass}
                  >
                    <option value="active">Активне</option>
                    <option value="maintenance">Обслуговування</option>
                    {mode === "edit" ? <option value="retired">Виведене з експлуатації</option> : null}
                  </select>
                </Field>
                <Field label="Дата встановлення">
                  <input
                    type="date"
                    value={form.installedAt}
                    onChange={(event) => update("installedAt", event.target.value)}
                    className={inputClass}
                  />
                </Field>
                <Field label="Останнє обслуговування">
                  <input
                    type="date"
                    value={form.servicedAt}
                    onChange={(event) => update("servicedAt", event.target.value)}
                    className={inputClass}
                  />
                </Field>
              </div>
            </details>
          </fieldset>

          {form.lifecycleStatus === "retired" ? (
            <label className="mt-5 flex items-start gap-3 rounded-xl border border-rose-400/20 bg-rose-400/10 p-4 text-xs text-rose-100">
              <input
                type="checkbox"
                checked={retirementConfirmed}
                onChange={(event) => setRetirementConfirmed(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-rose-400"
              />
              <span>
                Підтверджую незворотне виведення обладнання з експлуатації. Активні прив’язки датчиків буде
                завершено, чернетку буде доступно лише для перегляду, історичні фото та опубліковані ревізії
                залишаться доступними.
              </span>
            </label>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </p>
          ) : null}

          <footer className="mt-6 flex justify-end gap-2 border-t border-white/[0.07] pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-xl border border-white/10 bg-white/[0.035] px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-40"
            >
              Скасувати
            </button>
            <button
              type="submit"
              disabled={busy || retirementBlocked}
              className="inline-flex items-center gap-2 rounded-xl border border-cyan-300/25 bg-cyan-400/15 px-4 py-2.5 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {mode === "create" ? (
                <Plus className="h-4 w-4" />
              ) : mode === "duplicate" ? (
                <CopyPlus className="h-4 w-4" />
              ) : (
                <Pencil className="h-4 w-4" />
              )}
              {busy
                ? "Збереження…"
                : mode === "create"
                  ? "Створити"
                  : mode === "duplicate"
                    ? "Створити копію"
                    : "Зберегти паспорт"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export function DeleteEquipmentDialog({
  equipment,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  equipment: RefrigerationEquipment | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const titleId = useId();
  const cancelButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!equipment) return;
    const frame = window.requestAnimationFrame(() => cancelButton.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [busy, equipment, onClose]);

  if (!equipment) return null;

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-slate-950/75 p-4 backdrop-blur-sm">
      <section
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-md rounded-2xl border border-rose-400/20 bg-[#091a31] p-5 shadow-[0_32px_100px_rgba(0,0,0,.55)]"
      >
        <div className="flex items-start gap-4">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-rose-400/20 bg-rose-400/10 text-rose-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h2 id={titleId} className="text-base font-semibold text-white">
              Видалити обладнання?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              <span className="font-medium text-slate-200">{equipment.name}</span> буде прибрано з каталогу.
              Історичні схеми та аудит залишаться збереженими.
            </p>
            <p className="mt-2 text-xs text-slate-600">{equipment.code}</p>
          </div>
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-rose-400/20 bg-rose-400/10 px-3 py-2 text-xs text-rose-200"
          >
            {error}
          </p>
        ) : null}

        <footer className="mt-6 flex justify-end gap-2">
          <button
            ref={cancelButton}
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-xl border border-white/10 bg-white/[0.035] px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-white/[0.07] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:opacity-40"
          >
            Скасувати
          </button>
          <button
            type="button"
            onClick={() => void onConfirm()}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-400/15 px-4 py-2.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300 disabled:cursor-wait disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {busy ? "Видалення…" : "Видалити"}
          </button>
        </footer>
      </section>
    </div>
  );
}

function equipmentToInput(equipment: RefrigerationEquipment): RefrigerationEquipmentUpdateInput {
  return {
    code: equipment.code,
    name: equipment.name,
    location: editableDetailValue(equipment.location),
    laboratory: equipment.laboratory ?? "",
    zone: equipment.zone ?? "",
    nodeId: equipment.nodeId ?? "",
    type: equipment.type,
    manufacturer: editableDetailValue(equipment.manufacturer),
    model: editableDetailValue(equipment.model),
    serialNumber: editableDetailValue(equipment.serialNumber),
    temperatureClass: editableDetailValue(equipment.temperatureClass),
    installedAt: equipment.installedAt,
    servicedAt: equipment.servicedAt,
    lifecycleStatus: equipment.lifecycleStatus,
    totalSensors: equipment.totalSensors,
  };
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1.5 text-xs font-medium text-slate-300">
      <span className="flex items-center justify-between gap-2">
        <span>
          {label}
          {required ? <span className="ml-1 text-cyan-300">*</span> : null}
        </span>
        {hint ? <span className="text-[10px] font-normal text-slate-600">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

const inputClass =
  "min-h-11 w-full rounded-xl border border-white/10 bg-[#07172c] px-3 py-2.5 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-300/35 focus:ring-2 focus:ring-cyan-300/10 disabled:cursor-not-allowed";
