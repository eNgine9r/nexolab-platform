"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  LayoutDashboard,
  Plus,
  RotateCcw,
  Save,
  Undo2,
  X,
} from "lucide-react";

import {
  OVERVIEW_MODULE_CATALOG,
  OVERVIEW_MODULE_TYPES,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";
import type { OverviewSensorGroup } from "@/features/dashboard/overview-sensor-rows";
import { keepUnsavedWorkOnLinkClick } from "@/features/navigation/unsaved-changes";
import {
  OVERVIEW_ALERTS_PREVIEW_LIMIT,
  useOverviewAlertsReadModel,
} from "@/features/overview/use-overview-alerts-read-model";
import { startVisiblePolling } from "@/lib/visible-polling";

import { OverviewDeviations } from "./overview-sensor-list";
import type { OverviewLayoutEditor } from "./use-overview-layout";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white transition hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-45";
const secondaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/[0.04] px-4 text-xs font-semibold text-slate-100 transition hover:border-cyan-300/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-45";

/** «Налаштувати Огляд»: the page's action in the existing header row; no extra row is added for it. */
export function OverviewCustomizeButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid="overview-customize"
      aria-label="Налаштувати Огляд"
      title="Налаштувати Огляд"
      className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-300/30 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-45 max-lg:min-h-11 max-lg:min-w-11 max-lg:justify-center"
    >
      <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
      {/* the size is on the label: the global `button { font: inherit }` rule ignores it on the button */}
      <span className="hidden text-[11px] font-semibold md:inline">Налаштувати Огляд</span>
    </button>
  );
}

function ModuleCatalog({
  available,
  placed,
  onAdd,
  onClose,
}: {
  available: ReadonlySet<OverviewModuleType>;
  placed: ReadonlySet<OverviewModuleType>;
  onAdd: (type: OverviewModuleType) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // the catalogue takes the focus when it opens: its first action, or its close button
    const first = ref.current?.querySelector<HTMLElement>("button:not([disabled])");
    first?.focus();
  }, []);
  const types = OVERVIEW_MODULE_TYPES.filter((type) => available.has(type));
  return (
    <div
      ref={ref}
      role="region"
      aria-label="Каталог модулів"
      data-testid="overview-module-catalog"
      className="mt-3 rounded-2xl border border-white/10 bg-[#071a35]/80 p-3 text-xs"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-white">Каталог модулів</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Закрити каталог модулів"
          className="grid h-11 w-11 place-items-center rounded-xl border border-white/10 text-slate-300 hover:border-cyan-300/30 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {types.map((type) => {
          const catalog = OVERVIEW_MODULE_CATALOG[type];
          const added = placed.has(type);
          return (
            <li
              key={type}
              data-testid="overview-catalog-item"
              data-module={type}
              className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-100">{catalog.title}</p>
                <p className="mt-1 text-xs leading-5 text-slate-400">{catalog.purpose}</p>
              </div>
              {added ? (
                <span className="shrink-0 rounded-lg border border-emerald-300/20 px-2 py-1 text-[11px] font-medium text-emerald-200">
                  Уже на Огляді
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onAdd(type)}
                  aria-label={`Додати модуль «${catalog.title}»`}
                  className={`${secondaryButton} shrink-0 px-3`}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Додати
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The controls of the edit state above the grid: catalogue, default layout, notices of the draft. */
export function OverviewEditorPanel({
  editor,
  available,
  catalogOpen,
  onCatalogOpenChange,
  onAdd,
  onUndoRemove,
}: {
  editor: OverviewLayoutEditor;
  available: ReadonlySet<OverviewModuleType>;
  catalogOpen: boolean;
  onCatalogOpenChange: (open: boolean) => void;
  onAdd: (type: OverviewModuleType) => void;
  onUndoRemove: () => void;
}) {
  const placed = new Set(editor.modules.map((entry) => entry.type));
  return (
    <section
      aria-label="Налаштування Огляду"
      data-testid="overview-editor-panel"
      // text size and weight for the buttons come from here (the global rule makes buttons inherit their font)
      className="mb-4 rounded-2xl border border-cyan-300/25 bg-cyan-400/[0.05] p-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-white">Налаштування Огляду</h2>
          <p className="mt-1 text-xs leading-5 text-slate-300">
            Переставляйте модулі за ручку або кнопками «Вище» й «Нижче». Розмір «третина» ставить модуль у
            бічну колонку, «дві третини» — в основну. Зміни діють лише у вас і лише після «Зберегти».
          </p>
        </div>
        <div className="flex flex-wrap gap-2 font-semibold">
          <button
            type="button"
            onClick={() => onCatalogOpenChange(!catalogOpen)}
            aria-expanded={catalogOpen}
            data-testid="overview-add-module"
            className={secondaryButton}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Додати модуль
          </button>
          <button
            type="button"
            onClick={editor.restoreDefault}
            data-testid="overview-restore-default"
            className={secondaryButton}
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Відновити типову розкладку
          </button>
        </div>
      </div>

      {catalogOpen ? (
        <ModuleCatalog
          available={available}
          placed={placed}
          onAdd={onAdd}
          onClose={() => onCatalogOpenChange(false)}
        />
      ) : null}

      {editor.removed ? (
        <p
          role="status"
          data-testid="overview-removed-notice"
          className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200"
        >
          <span>
            Модуль «{OVERVIEW_MODULE_CATALOG[editor.removed.type].title}» прибрано з Огляду. Його дані,
            історія та налаштування приладів залишилися без змін.
          </span>
          <button type="button" onClick={onUndoRemove} className={`${secondaryButton} px-3`}>
            <Undo2 className="h-4 w-4" aria-hidden="true" />
            Повернути
          </button>
        </p>
      ) : null}

      {editor.defaultPreview ? (
        <p
          role="status"
          data-testid="overview-default-preview"
          className="mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200"
        >
          Показано типову розкладку як чернетку. Вона набере чинності після «Зберегти»; «Скасувати» поверне
          вашу збережену розкладку.
        </p>
      ) : null}

      {editor.conflict ? (
        <div
          role="alert"
          data-testid="overview-layout-conflict"
          className="mt-3 rounded-xl border border-amber-300/30 bg-amber-400/[0.07] px-3 py-2 text-xs text-amber-100"
        >
          <p className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Поки ви редагували, розкладку Огляду збережено в іншій вкладці. Вашу чернетку збережено на
              екрані. Виберіть, що залишити.
            </span>
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => editor.save({ overwrite: true })}
              className={`${secondaryButton} px-3`}
            >
              Зберегти мою чернетку замість новішої
            </button>
            <button type="button" onClick={editor.takeSaved} className={`${secondaryButton} px-3`}>
              Відкинути чернетку й показати новішу
            </button>
          </div>
        </div>
      ) : null}

      {editor.saveFailed ? (
        <p
          role="alert"
          data-testid="overview-layout-save-failed"
          className="mt-3 flex items-start gap-2 rounded-xl border border-red-300/30 bg-red-400/[0.07] px-3 py-2 text-xs text-red-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Не вдалося зберегти розкладку в цьому браузері: сховище недоступне або переповнене. Чернетка
            залишилася на екрані — спробуйте зберегти ще раз.
          </span>
        </p>
      ) : !editor.storageAvailable ? (
        <p
          role="status"
          data-testid="overview-layout-storage-unavailable"
          className="mt-3 flex items-start gap-2 rounded-xl border border-amber-300/30 bg-amber-400/[0.07] px-3 py-2 text-xs text-amber-100"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Сховище цього браузера недоступне: розкладку можна змінити, але зберегти її не вдасться.
          </span>
        </p>
      ) : null}
    </section>
  );
}

/**
 * «Зберегти» and «Скасувати» stay at the bottom of the window while the page scrolls. The bar is fixed to the
 * window (the page area clips its content, so a sticky bar would not hold); the page leaves room under the grid.
 */
export function OverviewEditorSaveBar({
  editor,
  onDone,
}: {
  editor: OverviewLayoutEditor;
  onDone: () => void;
}) {
  return (
    <div
      data-testid="overview-editor-savebar"
      className="overview-save-bar fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-end gap-2 border-t border-cyan-300/20 bg-[#07172e]/95 px-3 py-2.5 text-xs font-semibold backdrop-blur sm:px-5 lg:left-(--sidebar-width) lg:px-6"
    >
      {/* on a phone the two buttons need the row; the state of the draft stays for a screen reader */}
      <span className="sr-only mr-auto font-normal text-slate-300 sm:not-sr-only" role="status">
        {editor.dirty ? "Є незбережені зміни розкладки" : "Змін розкладки немає"}
      </span>
      <button
        type="button"
        onClick={() => {
          editor.cancel();
          onDone();
        }}
        data-testid="overview-editor-cancel"
        className={secondaryButton}
      >
        Скасувати
      </button>
      <button
        type="button"
        onClick={() => {
          if (editor.save()) onDone();
        }}
        disabled={editor.conflict}
        data-testid="overview-editor-save"
        className={primaryButton}
      >
        <Save className="h-4 w-4" aria-hidden="true" />
        Зберегти
      </button>
    </div>
  );
}

/** Nothing is placed on the Overview: an explicitly saved choice, with the two ways back. */
export function OverviewEmptyLayout({
  onAdd,
  onRestoreDefault,
}: {
  onAdd: () => void;
  onRestoreDefault: () => void;
}) {
  return (
    <section
      data-testid="overview-empty-layout"
      className="grid min-h-56 place-items-center rounded-2xl border border-dashed border-white/15 px-4 py-10 text-center"
    >
      <div>
        <LayoutDashboard className="mx-auto h-6 w-6 text-slate-500" aria-hidden="true" />
        <h2 className="mt-3 text-sm font-semibold text-white">На Огляді немає модулів</h2>
        <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-slate-400">
          Ви прибрали всі модулі. Прилади, виміри, історія та тривоги працюють, як і раніше — вони доступні на
          своїх сторінках.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2 text-xs font-semibold">
          <button type="button" onClick={onAdd} className={primaryButton}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Додати модуль
          </button>
          <button type="button" onClick={onRestoreDefault} className={secondaryButton}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Повернути типову розкладку
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * The short signal of the Overview shell for a layout without «Потребує уваги»: deviations of the sensors and
 * open events of the alert journal stay visible whatever the user arranged. In the ordinary state it shows
 * nothing. The journal is read only while this signal is mounted, and only for a user who may see alerts.
 */
export function OverviewAttentionSignal({
  groups,
  now,
  timeZone,
  canSeeAlerts,
  organizationId,
  live,
}: {
  groups: readonly OverviewSensorGroup[];
  now: number;
  timeZone: string;
  canSeeAlerts: boolean;
  organizationId: string | null;
  live: boolean;
}) {
  const [open, setOpen] = useState(false);
  const alerts = useOverviewAlertsReadModel({ enabled: live && canSeeAlerts, organizationId });
  const retry = alerts.retry;
  useEffect(() => {
    if (!live || !canSeeAlerts) return;
    return startVisiblePolling(retry, 5_000);
  }, [canSeeAlerts, live, retry]);

  const deviations = groups.reduce(
    (count, group) => count + group.rows.filter((row) => row.problem).length,
    0,
  );
  const journal = live && canSeeAlerts;
  const events = journal ? (alerts.value?.length ?? 0) : 0;
  // A journal that could not be read, or whose last reading is no longer fresh, is not «no open events»: the
  // same rule as in the «Потребує уваги» module. A first load in progress is not a failure yet.
  const journalUnverified =
    journal && (Boolean(alerts.error) || (alerts.value !== null && alerts.freshness !== "fresh"));
  if (deviations === 0 && events === 0 && !journalUnverified) return null;
  const urgent = deviations > 0 || events > 0;
  return (
    <section
      role="status"
      aria-label="Потребує уваги"
      data-testid="overview-attention-signal"
      // every link of the signal — «Всі тривоги» and the 24-hour charts of the listed deviations — asks before
      // an unsaved draft of the layout is dropped
      onClickCapture={keepUnsavedWorkOnLinkClick}
      className={`mb-4 rounded-xl border px-3 py-2 ${
        urgent ? "border-red-300/25 bg-red-400/[0.06]" : "border-amber-300/25 bg-amber-400/[0.06]"
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs font-semibold">
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-black/10 ${
            urgent ? "text-red-300" : "text-amber-300"
          }`}
        >
          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        </span>
        <p className={`min-w-0 flex-1 text-xs font-semibold ${urgent ? "text-red-100" : "text-amber-100"}`}>
          {urgent ? "Потребує уваги:" : null}
          {deviations > 0 ? ` відхилень датчиків — ${deviations}` : ""}
          {deviations > 0 && events > 0 ? ";" : ""}
          {/* the journal is read as a preview of the newest events: a full preview is «at least», not a count */}
          {events > 0
            ? ` відкритих подій журналу тривог — ${events >= OVERVIEW_ALERTS_PREVIEW_LIMIT ? "щонайменше " : ""}${events}`
            : ""}
          {journalUnverified ? (
            <span data-testid="overview-attention-signal-unverified">
              {urgent ? ". " : ""}
              Журнал тривог не вдалося оновити: стан подій не підтверджено
              {events > 0 ? "; показано останні отримані дані" : ""}.
            </span>
          ) : null}
        </p>
        {journalUnverified ? (
          <button type="button" onClick={retry} className={`${secondaryButton} px-3`}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Повторити
          </button>
        ) : null}
        {deviations > 0 ? (
          <button
            type="button"
            onClick={() => setOpen((current) => !current)}
            aria-expanded={open}
            className={`${secondaryButton} px-3`}
          >
            {open ? (
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            )}
            {open ? "Згорнути" : "Показати відхилення"}
          </button>
        ) : null}
        {canSeeAlerts ? (
          <Link href="/alerts" className={`${secondaryButton} px-3`}>
            Всі тривоги
          </Link>
        ) : null}
      </div>
      {open ? <OverviewDeviations groups={groups} now={now} timeZone={timeZone} limit={8} /> : null}
    </section>
  );
}
