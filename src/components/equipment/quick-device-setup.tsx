"use client";

import Link from "next/link";

import { factoryUnitId } from "@/features/equipment/factory-unit-id";
import { instrumentLiveLink } from "@/features/equipment/instrument-live-link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  createCommissioningIdempotencyKey,
  type CommissioningConnectionInventory,
  type CommissioningRepository,
  type CommissioningSession,
  type CommissioningSessionWrite,
  type SupportedDeviceProfile,
} from "@/features/equipment/commissioning-repository";
import { sectionProbeCount, sectionProfilePrefix } from "@/features/equipment/xjp60d-sections";
import { Rs485AdapterFinder } from "./rs485-adapter-finder";
import { Rs485AddressSearch } from "./rs485-address-search";

type Props = {
  repository: CommissioningRepository;
  profiles: SupportedDeviceProfile[];
  inventory: CommissioningConnectionInventory | null;
  inventoryError: string | null;
  draft: CommissioningSessionWrite;
  onDraft: (draft: CommissioningSessionWrite) => void;
  onInventory: (inventory: CommissioningConnectionInventory) => void;
  onSaved: (session: CommissioningSession) => void;
  /** #1923: a saved session (after a reload) is continued instead of creating a duplicate. */
  initialSession?: CommissioningSession | null;
  onAdvanced: () => void;
  onNew?: () => void;
  /** #1923: the operator typed something that lives only in this form (the name). */
  onEdited?: () => void;
  /** #1923: the form holds operator input that is not on the server; discarding it asks first. */
  hasUnsavedInput?: boolean;
  canManage: boolean;
};

const fieldClass =
  "mt-2 min-h-11 w-full rounded-xl border border-white/15 bg-[#0b203b] px-3 text-sm text-white";

const CORRECTABLE_LIFECYCLES = new Set<CommissioningSession["lifecycle"]>([
  "draft",
  "ready_for_preflight",
  "activation_failed",
  "rolled_back",
]);

function differsFromSaved(
  saved: CommissioningSession,
  draft: CommissioningSessionWrite,
  name: string,
): boolean {
  return (
    saved.busId !== draft.busId ||
    saved.unitId !== draft.unitId ||
    saved.stableTransportIdentifier !== draft.stableTransportIdentifier ||
    saved.profileId !== draft.profileId ||
    (saved.displayName != null && saved.displayName !== name)
  );
}

export function QuickDeviceSetup(props: Props) {
  const { repository, profiles, inventory, draft } = props;
  const [name, setName] = useState<string | null>(null);
  const [searchProfileId, setSearchProfileId] = useState(draft.profileId);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<CommissioningSession | null>(props.initialSession ?? null);
  const [done, setDone] = useState(false);
  const pending = useRef(false);
  const alive = useRef(true);
  const keys = useRef({
    create: createCommissioningIdempotencyKey(),
    preflight: createCommissioningIdempotencyKey(),
    activate: createCommissioningIdempotencyKey(),
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const profile = profiles.find((item) => item.id === draft.profileId);
  const sectionCount = sectionProbeCount(draft.profileId);
  const modelProfiles = profiles.filter(
    (item) => sectionProbeCount(item.id) === null || item.id === `${sectionProfilePrefix}6`,
  );
  const selectedModelId =
    sectionProbeCount(searchProfileId) !== null ? `${sectionProfilePrefix}6` : searchProfileId;
  const connection = inventory?.connections.find((item) => item.busId === draft.busId);
  const instrumentName =
    name ?? draft.displayName ?? (profile && draft.unitId ? `${profile.displayName} · ${draft.unitId}` : "");
  const locked = busy || searching || !props.canManage;
  // #1923: after a failed check the operator can correct the adapter, address and name of the same record
  const correctable = saved !== null && !done && CORRECTABLE_LIFECYCLES.has(saved.lifecycle);
  const fieldsLocked = locked || (saved !== null && !correctable);
  // #2190: the form says what is still missing instead of leaving the button grey without a word
  const maxAddress = sectionCount !== null ? 242 : 247;
  const address = draft.unitId;
  const addressEntered = typeof address === "number";
  const addressValid = addressEntered && Number.isInteger(address) && address >= 1 && address <= maxAddress;
  const missing = [
    profile ? null : "оберіть модель приладу",
    connection?.present ? null : "оберіть адаптер USB–RS485",
    addressValid
      ? null
      : addressEntered
        ? `вкажіть адресу від 1 до ${maxAddress}`
        : "знайдіть прилад або введіть його адресу",
    // the name is filled in by itself from the model and the address; it is asked for only when it was cleared
    profile && addressValid && !instrumentName.trim() ? "дайте приладу назву" : null,
  ].filter((item): item is string => item !== null);
  const patch = (values: Partial<CommissioningSessionWrite>) => props.onDraft({ ...draft, ...values });
  const chooseConnection = (busId: string, source = inventory) => {
    const item = source?.connections.find((entry) => entry.busId === busId && entry.present);
    patch({
      busId: item?.busId ?? null,
      nodeId: item ? source!.nodeId : null,
      stableTransportIdentifier: item?.stableTransportIdentifier ?? null,
      unitId: null,
    });
  };

  const startNew = () => {
    // #1923: corrections of a record that failed its check are not dropped silently
    if (
      props.hasUnsavedInput &&
      !window.confirm("Почати новий прилад? Незбережені зміни цього приладу буде відкинуто.")
    ) {
      return;
    }
    setSaved(null);
    setDone(false);
    setName(null);
    setError(null);
    setStatus("");
    keys.current = {
      create: createCommissioningIdempotencyKey(),
      preflight: createCommissioningIdempotencyKey(),
      activate: createCommissioningIdempotencyKey(),
    };
    // the cleared fields first, then the owner's reset: an empty form is not unsaved input
    patch({ unitId: null, displayName: null, targetEquipmentKey: null });
    props.onNew?.();
  };

  const add = async () => {
    if (
      pending.current ||
      !props.canManage ||
      !profile ||
      !connection?.present ||
      !draft.unitId ||
      !Number.isInteger(draft.unitId) ||
      !instrumentName.trim()
    )
      return;
    pending.current = true;
    setBusy(true);
    setError(null);
    setStatus("Зберігаємо прилад…");
    try {
      let session: CommissioningSession;
      if (saved === null) {
        session = await repository.createSession(
          { ...draft, displayName: instrumentName.trim(), targetEquipmentKey: null },
          keys.current.create,
        );
      } else if (correctable && differsFromSaved(saved, draft, instrumentName.trim())) {
        setStatus("Оновлюємо дані приладу…");
        session = await repository.updateSession(
          saved.id,
          {
            displayName: instrumentName.trim(),
            deviceClass: draft.deviceClass,
            manufacturer: draft.manufacturer,
            profileId: draft.profileId,
            model: draft.model,
            nodeId: draft.nodeId,
            busId: draft.busId,
            stableTransportIdentifier: draft.stableTransportIdentifier,
            unitId: draft.unitId,
          },
          saved.version,
        );
        keys.current.preflight = createCommissioningIdempotencyKey();
      } else {
        session = saved;
      }
      if (!alive.current) return;
      setSaved(session);
      props.onSaved(session);
      if (session.lifecycle !== "verified" && session.lifecycle !== "active") {
        if (!["ready_for_preflight", "activation_failed", "rolled_back"].includes(session.lifecycle))
          throw new Error("Прилад збережено. Перевірте підключення або відкрийте розширені налаштування.");
        setStatus("Перевіряємо зв’язок із приладом…");
        const result = await repository.runPreflight(session.id, session.version, keys.current.preflight);
        session = await repository.getSession(session.id);
        if (!alive.current) return;
        setSaved(session);
        props.onSaved(session);
        if (result.result !== "passed") {
          keys.current.preflight = createCommissioningIdempotencyKey();
          throw new Error(preflightMessage(result.code));
        }
      }
      if (profile.activationSupported && session.lifecycle !== "active") {
        setStatus("Вмикаємо зчитування показників…");
        const activation = await repository.runActivation(session.id, session.version, keys.current.activate);
        if (!alive.current) return;
        session = await repository.getSession(session.id);
        if (!alive.current) return;
        setSaved(session);
        props.onSaved(session);
        if (activation.state !== "active") {
          keys.current.activate = createCommissioningIdempotencyKey();
          keys.current.preflight = createCommissioningIdempotencyKey();
          throw new Error(
            "Прилад збережено й зв’язок перевірено. Зчитування ще не запущене; повторіть перевірку.",
          );
        }
      }
      setDone(true);
      setStatus(
        session.lifecycle === "active"
          ? "Прилад додано. Моніторинг увімкнено."
          : "Прилад додано до реєстру. Зв’язок перевірено; для цієї моделі моніторинг ще недоступний.",
      );
    } catch (cause) {
      if (alive.current) {
        setStatus("");
        setError(cause instanceof Error ? cause.message : "Не вдалося додати прилад. Спробуйте ще раз.");
      }
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  return (
    <section aria-label="Швидке додавання приладу" className="mx-auto max-w-4xl space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#08182e] p-5">
        <h2 className="text-xl font-semibold text-white">Додати прилад</h2>
        <p className="mt-2 text-sm text-slate-300">
          Оберіть підключення, знайдіть прилад і дайте йому зрозумілу назву.
        </p>
      </div>
      <fieldset disabled={fieldsLocked} className="grid min-w-0 gap-4 md:grid-cols-2">
        <Card title="1. Який прилад підключаємо?">
          <label className="text-sm text-slate-200">
            Модель приладу
            <select
              aria-label="Модель приладу"
              className={fieldClass}
              value={selectedModelId ?? ""}
              onChange={(event) => {
                setSearchProfileId(event.target.value || null);
                const item = profiles.find((entry) => entry.id === event.target.value);
                if (item)
                  patch({
                    profileId: item.id,
                    deviceClass: item.deviceClass,
                    manufacturer: item.manufacturer,
                    model: item.models[0] ?? item.displayName,
                    unitId: factoryUnitId(item.id),
                  });
                else patch({ profileId: null, manufacturer: "", model: "", unitId: null });
              }}
            >
              <option value="">Автовизначення підтримуваних приладів</option>
              {modelProfiles.map((item) => (
                <option key={item.id} value={item.id}>
                  {sectionProbeCount(item.id) !== null
                    ? "Dixell XJP60D · окрема адреса на кожен вхід"
                    : item.displayName}
                </option>
              ))}
            </select>
          </label>
          {profile?.id === "waveshare-8ai-b-v3" ? (
            <p className="mt-3 text-xs text-slate-400">
              Модуль має 8 входів. Показання входу самі по собі не підтверджують, що датчик підключений; тип і
              масштаб датчика налаштовуються окремо.
            </p>
          ) : null}
          {sectionCount !== null ? (
            <label className="mt-4 block text-sm text-slate-200">
              Підключено датчиків
              <select
                aria-label="Підключено датчиків"
                className={fieldClass}
                value={sectionCount}
                onChange={(event) => {
                  const profileId = `${sectionProfilePrefix}${event.target.value}`;
                  setSearchProfileId(profileId);
                  patch({ profileId });
                }}
              >
                {[0, 1, 2, 3, 4, 5, 6]
                  // #2265: «0» only when the server offers the profile without probes
                  .filter(
                    (count) => count > 0 || profiles.some((item) => item.id === `${sectionProfilePrefix}0`),
                  )
                  .map((count) => (
                    <option key={count} value={count}>
                      {count === 0 ? "0 — без датчиків" : count}
                    </option>
                  ))}
              </select>
              <p className="mt-2 text-xs text-slate-400">
                {sectionCount === 0
                  ? "Прилад реєструється без датчиків: шість адрес закріплюються за ним, але нічого не опитується. Перевірка читанням має отримати відповідь на всіх шести адресах."
                  : "Перші входи — підключені датчики, решта — резерв. Прилад займає шість послідовних адрес."}{" "}
                Початкову адресу підтвердіть на приладі.
              </p>
            </label>
          ) : null}
        </Card>
        <Card title="2. Через який адаптер?">
          <label className="text-sm text-slate-200">
            USB–RS485
            <select
              aria-label="USB–RS485"
              className={fieldClass}
              value={draft.busId ?? ""}
              onChange={(event) => chooseConnection(event.target.value)}
            >
              <option value="">Оберіть підключення</option>
              {inventory?.connections
                .filter((item) => item.present)
                .map((item, index) => (
                  <option key={item.busId} value={item.busId}>
                    Адаптер {index + 1} · {adapterSerial(item.stableTransportIdentifier)}
                  </option>
                ))}
            </select>
          </label>
          {props.inventoryError ? (
            <p role="alert" className="mt-2 text-sm text-amber-200">
              Не вдалося отримати список адаптерів. {props.inventoryError}
            </p>
          ) : null}
        </Card>
      </fieldset>
      {!saved ? (
        <details className="rounded-2xl border border-white/10 p-4 text-sm text-slate-300">
          <summary className="cursor-pointer">Не знаю, який із адаптерів мій</summary>
          <div className="mt-3">
            <Rs485AdapterFinder
              repository={repository}
              disabled={locked}
              onInventoryChanged={props.onInventory}
              onSelect={chooseConnection}
            />
          </div>
        </details>
      ) : null}
      <Card title="3. Знайти прилад">
        {!connection ? (
          <p className="text-sm text-slate-400">Спочатку оберіть адаптер.</p>
        ) : connection.availableForReadSearch === true || connection.availableForIsolatedSearch === true ? (
          <Rs485AddressSearch
            repository={repository}
            connection={{
              nodeId: inventory!.nodeId,
              busId: connection.busId,
              stableTransportIdentifier: connection.stableTransportIdentifier,
            }}
            disabled={busy || !props.canManage || (saved !== null && !correctable)}
            profiles={
              sectionCount !== null
                ? profiles.filter((item) => item.id === "dixell-xjp60d")
                : searchProfileId
                  ? profiles.filter((item) => item.id === searchProfileId)
                  : profiles.filter((item) => sectionProbeCount(item.id) === null)
            }
            serial={connection.serial}
            knownAddress={addressValid ? draft.unitId : null}
            onSelect={(unitId, profileId) => {
              const found = sectionCount !== null ? profile : profiles.find((item) => item.id === profileId);
              patch(
                found
                  ? {
                      unitId,
                      profileId: found.id,
                      manufacturer: found.manufacturer,
                      model: found.models[0] ?? found.displayName,
                      deviceClass: found.deviceClass,
                    }
                  : { unitId },
              );
            }}
            onRunningChange={setSearching}
          />
        ) : (
          <p className="text-sm text-slate-300">
            Для пошуку потрібне доступне підключення. Перевірте адаптер або вкажіть адресу вручну.
          </p>
        )}
        {addressValid ? <p className="mt-3 text-sm text-emerald-200">Обрано адресу {draft.unitId}</p> : null}
        <details className="mt-3 text-sm text-slate-300">
          <summary className="cursor-pointer">Знаю адресу — ввести вручну</summary>
          <label className="mt-2 block">
            Адреса приладу
            <input
              aria-label="Адреса приладу"
              type="number"
              min={1}
              max={sectionCount !== null ? 242 : 247}
              className={fieldClass}
              disabled={fieldsLocked}
              value={draft.unitId ?? ""}
              aria-invalid={addressEntered && !addressValid}
              aria-describedby={addressEntered && !addressValid ? "quick-add-address-error" : undefined}
              onChange={(event) => patch({ unitId: event.target.value ? Number(event.target.value) : null })}
            />
          </label>
          {addressEntered && !addressValid ? (
            <p id="quick-add-address-error" className="mt-2 text-sm text-amber-200">
              Адреса має бути цілим числом від 1 до {maxAddress}
              {sectionCount !== null ? " — прилад займає шість адрес поспіль" : ""}.
            </p>
          ) : null}
        </details>
      </Card>
      <Card title="4. Назва в моніторингу">
        <fieldset disabled={fieldsLocked}>
          <label className="text-sm text-slate-200">
            Назва приладу
            <input
              aria-label="Назва приладу"
              className={fieldClass}
              placeholder="Наприклад, Dixell — тестовий стенд"
              value={instrumentName}
              maxLength={255}
              onChange={(event) => {
                setName(event.target.value);
                props.onEdited?.();
              }}
            />
          </label>
          <p className="mt-2 text-xs text-slate-400">
            Прилад працюватиме самостійно. Вітрину обирати не потрібно.
          </p>
        </fieldset>
      </Card>
      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 p-4 text-sm text-rose-200">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="rounded-xl bg-cyan-400/10 p-4 text-sm text-cyan-100">
          {status}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 pb-4">
        {!done ? (
          <button
            type="button"
            disabled={locked || missing.length > 0}
            aria-describedby={missing.length > 0 ? "quick-add-missing" : undefined}
            onClick={() => void add()}
            className="min-h-11 rounded-xl bg-cyan-300 px-6 py-3 text-sm font-semibold text-slate-950 disabled:opacity-40"
          >
            {busy
              ? "Додаємо…"
              : !saved
                ? "Додати прилад"
                : differsFromSaved(saved, draft, instrumentName.trim())
                  ? "Зберегти зміни й перевірити"
                  : "Повторити перевірку"}
          </button>
        ) : (
          <>
            {/* #1923: the shortest path from connecting an instrument to seeing its readings */}
            {saved && instrumentLiveLink(saved) ? (
              <Link
                href={instrumentLiveLink(saved)!}
                className="rounded-xl bg-cyan-300 px-6 py-3 text-sm font-semibold text-slate-950"
              >
                Показати показники
              </Link>
            ) : null}
            <Link
              href="/equipment?section=connections"
              className={
                saved && instrumentLiveLink(saved)
                  ? "rounded-xl border border-cyan-300/30 px-6 py-3 text-sm text-cyan-200"
                  : "rounded-xl bg-cyan-300 px-6 py-3 text-sm font-semibold text-slate-950"
              }
            >
              Відкрити прилади
            </Link>
          </>
        )}
        {done || correctable ? (
          <button
            type="button"
            disabled={busy || searching}
            className="min-h-11 rounded-xl border border-cyan-300/30 px-4 text-sm text-cyan-200 disabled:opacity-40"
            onClick={startNew}
          >
            {done ? "Додати ще один" : "Почати новий прилад"}
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy || searching}
          onClick={props.onAdvanced}
          className="min-h-11 px-3 text-sm text-slate-400 underline"
        >
          Розширені налаштування
        </button>
        {!done && !busy && props.canManage && missing.length > 0 ? (
          <p
            id="quick-add-missing"
            data-testid="quick-add-missing"
            className="basis-full text-sm text-slate-300"
          >
            Щоб додати прилад: {missing.join("; ")}.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-[#08182e] p-5">
      <h3 className="mb-3 text-sm font-semibold text-white">{title}</h3>
      {children}
    </div>
  );
}

function adapterSerial(path: string) {
  return (
    path
      .split("/")
      .at(-1)
      ?.replace(/^usb-/, "")
      .replace(/-if\d+-port\d+$/, "")
      .replaceAll("_", " ") ?? path
  );
}

function preflightMessage(code: string | null): string {
  if (code === "unit_id_conflict")
    return "Прилад збережено. Ця адреса вже зайнята іншим профілем у налаштуваннях зчитування; потрібно оновити старе підключення.";
  if (code === "adapter_unavailable" || code === "bus_unavailable")
    return "Прилад збережено. Адаптер недоступний — підключіть його та повторіть перевірку.";
  return "Прилад збережено, але він не відповідає. Перевірте живлення та підключення й повторіть перевірку.";
}
