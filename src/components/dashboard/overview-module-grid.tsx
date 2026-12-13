"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowUp, GripVertical, Settings2, X } from "lucide-react";

import { historyPeriodOptions } from "@/features/charts/time-ranges";
import { keepUnsavedWorkOnLinkClick } from "@/features/navigation/unsaved-changes";
import {
  canMoveOverviewModule,
  moveOverviewModule,
  OVERVIEW_DEFAULT_DEVIATION_LIMIT,
  OVERVIEW_DEFAULT_HISTORY_PRESET,
  OVERVIEW_DEVIATION_LIMITS,
  OVERVIEW_HISTORY_PRESETS,
  OVERVIEW_MODULE_CATALOG,
  OVERVIEW_MODULE_SIZE_LABELS,
  OVERVIEW_MODULE_TYPES,
  overviewBands,
  placeOverviewModule,
  resizeOverviewModule,
  setOverviewModuleSettings,
  type OverviewLayout,
  type OverviewModuleEntry,
  type OverviewModuleSize,
  type OverviewModuleType,
  type OverviewMoveDirection,
} from "@/features/dashboard/overview-layout";

const WIDE_QUERY = "(min-width: 1280px)";

function subscribeWide(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function isWide(): boolean {
  // no media queries (a test environment): the wide projection
  return typeof window.matchMedia !== "function" ? true : window.matchMedia(WIDE_QUERY).matches;
}

/** True on a screen wide enough for the column projection; a phone shows the list in one column. */
export function useWideOverview(): boolean {
  return useSyncExternalStore(subscribeWide, isWide, () => true);
}

const subscribeNever = () => () => undefined;

/** False on the server and during hydration: the layout lives in the browser only. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

type ModuleHosts = ReadonlyMap<OverviewModuleType, HTMLElement>;

function createHosts(): ModuleHosts | null {
  if (typeof document === "undefined") return null;
  return new Map(
    OVERVIEW_MODULE_TYPES.map((type) => {
      const host = document.createElement("div");
      host.className = "min-w-0";
      host.dataset.overviewModuleContent = type;
      return [type, host] as const;
    }),
  );
}

/**
 * The place of a module in the grid. The content itself is rendered once into its own element and that
 * element is moved here, so a module that changes its column, band or position is never mounted again:
 * its chart, its choices and its own requests stay as they are.
 */
function ModuleMount({ host }: { host: HTMLElement }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const focused = focusCarriedBy(host);
    node.appendChild(host);
    carriedFocus.delete(host);
    // the browser dropped the focus when the content left its previous place; it continues where it was
    if (
      focused?.isConnected &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      focused.focus({ preventScroll: true });
    }
    return () => {
      if (host.parentNode !== node) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && host.contains(active)) {
        carriedFocus.set(host, active);
        // only for a move within this update: content that is taken away for good gives nothing back later
        queueMicrotask(() => carriedFocus.delete(host));
      }
      node.removeChild(host);
    };
  }, [host]);
  return <div ref={ref} className="min-w-0" />;
}

/**
 * The control with the keyboard focus inside a module's content while that content travels between two places.
 * Taking the content out of the page drops the focus, and Chromium reports it as an ordinary blur of an element
 * that is still in the page — it cannot be told from the operator leaving the control. So the place that gives
 * the content away notes the focused control here, and the place that receives it focuses it again.
 */
const carriedFocus = new WeakMap<HTMLElement, HTMLElement>();

function focusCarriedBy(host: HTMLElement): HTMLElement | null {
  const carried = carriedFocus.get(host);
  if (carried) return carried;
  const active = document.activeElement;
  return active instanceof HTMLElement && host.contains(active) ? active : null;
}

type DropTarget = { type: OverviewModuleType; position: "before" | "after" };

/** The module nearest to the pointer and the half of it the pointer is in. */
function dropTargetAt(
  root: HTMLElement,
  x: number,
  y: number,
  dragged: OverviewModuleType,
): DropTarget | null {
  let best: DropTarget | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const slot of root.querySelectorAll<HTMLElement>("[data-overview-slot]")) {
    const type = slot.dataset.module as OverviewModuleType | undefined;
    if (!type || type === dragged) continue;
    const rect = slot.getBoundingClientRect();
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    const distance = Math.hypot(dx, dy);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { type, position: y < rect.top + rect.height / 2 ? "before" : "after" };
    }
  }
  return best;
}

const SCROLL_EDGE_PX = 72;
const SCROLL_STEP_PX = 18;

const editButtonClass =
  "grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-white/10 bg-white/[0.04] text-slate-200 transition hover:border-cyan-300/40 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300 disabled:cursor-not-allowed disabled:opacity-35";

const selectClass =
  "h-11 max-w-full min-w-0 rounded-lg border border-white/10 bg-[#071a35] px-2 text-xs text-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300";

const historyPresetLabels = historyPeriodOptions(OVERVIEW_HISTORY_PRESETS);

function ModuleSettings({
  entry,
  onChange,
}: {
  entry: OverviewModuleEntry;
  onChange: (settings: OverviewModuleEntry["settings"]) => void;
}) {
  const supported = OVERVIEW_MODULE_CATALOG[entry.type].settings;
  return (
    <div
      className="flex flex-wrap items-center gap-3 border-b border-cyan-300/15 bg-[#071a35]/80 px-3 py-2 text-xs text-slate-300"
      data-testid="overview-module-settings"
    >
      {supported.includes("defaultRange") ? (
        <label className="flex min-w-0 flex-wrap items-center gap-2">
          <span>Початковий період графіка</span>
          <select
            className={selectClass}
            value={entry.settings.defaultRange ?? OVERVIEW_DEFAULT_HISTORY_PRESET}
            onChange={(event) =>
              onChange({
                ...entry.settings,
                defaultRange: event.target.value as (typeof OVERVIEW_HISTORY_PRESETS)[number],
              })
            }
          >
            {historyPresetLabels.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {supported.includes("deviationLimit") ? (
        <label className="flex min-w-0 flex-wrap items-center gap-2">
          <span>Карток відхилень до «Показати всі»</span>
          <select
            className={selectClass}
            value={entry.settings.deviationLimit ?? OVERVIEW_DEFAULT_DEVIATION_LIMIT}
            onChange={(event) => onChange({ ...entry.settings, deviationLimit: Number(event.target.value) })}
          >
            {OVERVIEW_DEVIATION_LIMITS.map((limit) => (
              <option key={limit} value={limit}>
                {limit}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}

type FocusRequest = { type: OverviewModuleType; control: string; nonce: number };

export function OverviewModuleGrid({
  modules,
  editing,
  wide,
  renderModule,
  onChange,
  onRemove,
  focusModule = null,
}: {
  /** The modules to show, in list order, already limited to what the user may see. */
  modules: readonly OverviewModuleEntry[];
  editing: boolean;
  wide: boolean;
  renderModule: (entry: OverviewModuleEntry) => ReactNode;
  /** One change of the draft (edit mode only). */
  onChange: (update: (layout: OverviewLayout) => OverviewLayout) => void;
  onRemove: (type: OverviewModuleType) => void;
  /** A module that was just added or returned: it is scrolled into view and takes the focus. */
  focusModule?: { type: OverviewModuleType; nonce: number } | null;
}) {
  const hydrated = useHydrated();
  const [hosts] = useState(createHosts);
  const rootRef = useRef<HTMLElement>(null);
  // The element inside a module that has the keyboard focus. When the module's content is moved to another
  // place (another column, the one-column projection after the window is resized), the browser drops the
  // focus of everything inside it; it is given back right after the move.
  const focusedRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const focused = focusedRef.current;
    if (!focused || !focused.isConnected) return;
    if (document.activeElement === null || document.activeElement === document.body) {
      focused.focus({ preventScroll: true });
    }
  });
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [drag, setDrag] = useState<{ type: OverviewModuleType; pointerId: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<OverviewModuleType | null>(null);
  const projection = wide ? "columns" : "list";
  // leaving the edit state closes what belongs to it: an open settings panel, an unfinished drag
  const [wasEditing, setWasEditing] = useState(editing);
  if (wasEditing !== editing) {
    setWasEditing(editing);
    if (!editing) {
      setSettingsOpen(null);
      setDrag(null);
      setDropTarget(null);
      setAnnouncement("");
    }
  }

  // after a move the focus stays on the same module: on the control that was used, or on its handle
  useEffect(() => {
    if (!focusRequest) return;
    const slot = rootRef.current?.querySelector<HTMLElement>(
      `[data-overview-slot][data-module="${focusRequest.type}"]`,
    );
    const control = slot?.querySelector<HTMLButtonElement>(`[data-control="${focusRequest.control}"]`);
    const target =
      control && !control.disabled ? control : slot?.querySelector<HTMLElement>('[data-control="handle"]');
    target?.focus();
  }, [focusRequest]);

  const focusType = focusModule?.type ?? null;
  const focusNonce = focusModule?.nonce ?? 0;
  useEffect(() => {
    if (!focusType || !editing) return;
    const slot = rootRef.current?.querySelector<HTMLElement>(
      `[data-overview-slot][data-module="${focusType}"]`,
    );
    if (!slot) return;
    slot.scrollIntoView?.({ block: "nearest" });
    slot.querySelector<HTMLElement>('[data-control="handle"]')?.focus();
  }, [editing, focusNonce, focusType]);

  if (!hydrated || !hosts) return null;

  const rememberFocus = (event: FocusEvent<HTMLElement>) => {
    focusedRef.current = event.target instanceof HTMLElement ? event.target : null;
  };
  const forgetFocus = (event: FocusEvent<HTMLElement>) => {
    // an element that lost the focus because it was taken out of the page with its place is not «left»
    if (!(event.target instanceof Node) || !event.target.isConnected) return;
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) focusedRef.current = null;
  };
  const layout: OverviewLayout = { modules };
  const title = (type: OverviewModuleType) => OVERVIEW_MODULE_CATALOG[type].title;

  const move = (type: OverviewModuleType, direction: OverviewMoveDirection, control: string) => {
    if (!canMoveOverviewModule(layout, type, direction, projection)) return;
    onChange((current) => moveOverviewModule(current, type, direction, projection));
    setAnnouncement(`«${title(type)}»: переміщено ${direction === "up" ? "вище" : "нижче"}.`);
    setFocusRequest((current) => ({ type, control, nonce: (current?.nonce ?? 0) + 1 }));
  };

  const resize = (type: OverviewModuleType, size: OverviewModuleSize) => {
    onChange((current) => resizeOverviewModule(current, type, size));
    setAnnouncement(
      `«${title(type)}»: розмір — ${OVERVIEW_MODULE_SIZE_LABELS[size].toLocaleLowerCase("uk-UA")}.`,
    );
    setFocusRequest((current) => ({ type, control: "size", nonce: (current?.nonce ?? 0) + 1 }));
  };

  const endDrag = () => {
    setDrag(null);
    setDropTarget(null);
  };

  const cancelDrag = () => {
    if (!drag) return;
    endDrag();
    setAnnouncement("Переміщення скасовано.");
  };

  const onHandlePointerDown = (type: OverviewModuleType) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ type, pointerId: event.pointerId });
    setDropTarget(null);
  };

  const onHandlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || drag.pointerId !== event.pointerId || !rootRef.current) return;
    // the page scrolls when the pointer reaches the edge of the window
    if (event.clientY < SCROLL_EDGE_PX) window.scrollBy(0, -SCROLL_STEP_PX);
    else if (event.clientY > window.innerHeight - SCROLL_EDGE_PX) window.scrollBy(0, SCROLL_STEP_PX);
    setDropTarget(dropTargetAt(rootRef.current, event.clientX, event.clientY, drag.type));
  };

  const onHandlePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const target = dropTarget;
    const type = drag.type;
    endDrag();
    if (!target) return;
    onChange((current) => placeOverviewModule(current, type, target.type, target.position));
    setAnnouncement(
      `«${title(type)}»: поставлено ${target.position === "before" ? "перед" : "після"} «${title(target.type)}».`,
    );
    setFocusRequest((current) => ({ type, control: "handle", nonce: (current?.nonce ?? 0) + 1 }));
  };

  const onHandleKeyDown = (type: OverviewModuleType) => (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape" && drag) {
      event.preventDefault();
      cancelDrag();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(type, "up", "handle");
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      move(type, "down", "handle");
    }
  };

  const slot = (entry: OverviewModuleEntry) => {
    const catalog = OVERVIEW_MODULE_CATALOG[entry.type];
    const host = hosts.get(entry.type)!;
    const dragged = drag?.type === entry.type;
    const marker = dropTarget?.type === entry.type ? dropTarget.position : null;
    return (
      <div
        key={entry.type}
        data-overview-slot=""
        data-testid="overview-module"
        data-module={entry.type}
        data-size={entry.size}
        className={`relative min-w-0 ${
          editing
            ? `rounded-2xl border border-dashed ${dragged ? "border-cyan-300 opacity-60" : "border-cyan-300/35"}`
            : ""
        }`}
      >
        {marker ? (
          <div
            aria-hidden="true"
            data-testid="overview-drop-marker"
            className={`pointer-events-none absolute inset-x-0 z-10 h-1 rounded-full bg-cyan-300 ${
              marker === "before" ? "-top-2.5" : "-bottom-2.5"
            }`}
          />
        ) : null}
        {editing ? (
          <>
            <div
              // text size on the container: the global `button, select { font: inherit }` rule ignores it on them
              className="flex flex-wrap items-center gap-1.5 rounded-t-2xl border-b border-cyan-300/15 bg-cyan-400/[0.07] px-2 py-1.5 text-xs"
              data-testid="overview-module-editor"
            >
              <button
                type="button"
                data-control="handle"
                aria-label={`Перемістити модуль «${catalog.title}»`}
                title="Перетягніть або натискайте стрілки вгору й униз"
                onPointerDown={onHandlePointerDown(entry.type)}
                onPointerMove={onHandlePointerMove}
                onPointerUp={onHandlePointerUp}
                onPointerCancel={cancelDrag}
                onKeyDown={onHandleKeyDown(entry.type)}
                className={`${editButtonClass} cursor-grab touch-none select-none active:cursor-grabbing`}
              >
                <GripVertical className="h-4 w-4" aria-hidden="true" />
              </button>
              {/* the name keeps its room: in a narrow card the controls go to a second row instead of hiding it */}
              <span className="min-w-[9rem] flex-1 truncate text-xs font-semibold text-cyan-100">
                {catalog.title}
              </span>
              <button
                type="button"
                data-control="up"
                aria-label={`Вище: «${catalog.title}»`}
                title="Вище"
                disabled={!canMoveOverviewModule(layout, entry.type, "up", projection)}
                onClick={() => move(entry.type, "up", "up")}
                className={editButtonClass}
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-control="down"
                aria-label={`Нижче: «${catalog.title}»`}
                title="Нижче"
                disabled={!canMoveOverviewModule(layout, entry.type, "down", projection)}
                onClick={() => move(entry.type, "down", "down")}
                className={editButtonClass}
              >
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
              </button>
              <label className="flex min-w-0 items-center">
                <span className="sr-only">Розмір модуля «{catalog.title}»</span>
                <select
                  data-control="size"
                  value={entry.size}
                  onChange={(event) => resize(entry.type, event.target.value as OverviewModuleSize)}
                  disabled={catalog.sizes.length < 2}
                  className={selectClass}
                >
                  {catalog.sizes.map((size) => (
                    <option key={size} value={size}>
                      {OVERVIEW_MODULE_SIZE_LABELS[size]}
                    </option>
                  ))}
                </select>
              </label>
              {catalog.settings.length > 0 ? (
                <button
                  type="button"
                  data-control="settings"
                  aria-label={`Налаштування модуля «${catalog.title}»`}
                  title="Налаштування"
                  aria-expanded={settingsOpen === entry.type}
                  onClick={() => setSettingsOpen((current) => (current === entry.type ? null : entry.type))}
                  className={editButtonClass}
                >
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                data-control="remove"
                aria-label={`Прибрати з Огляду: «${catalog.title}»`}
                title="Прибрати з Огляду"
                onClick={() => onRemove(entry.type)}
                className={editButtonClass}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {settingsOpen === entry.type && catalog.settings.length > 0 ? (
              <ModuleSettings
                entry={entry}
                onChange={(settings) =>
                  onChange((current) => setOverviewModuleSettings(current, entry.type, settings))
                }
              />
            ) : null}
          </>
        ) : null}
        <ModuleMount host={host} />
      </div>
    );
  };

  const rowColumns = (count: number) =>
    count >= 3 ? "xl:grid-cols-3" : count === 2 ? "xl:grid-cols-2" : "xl:grid-cols-1";

  return (
    <section
      ref={rootRef}
      className={`grid min-w-0 grid-cols-1 gap-4 ${editing ? "select-none" : ""}`}
      data-testid="overview-command-grid"
      data-projection={projection}
      aria-label="Модулі Огляду"
      onFocus={rememberFocus}
      onBlur={forgetFocus}
      // #1918: a link inside a module leaves the page; with an unsaved draft the user is asked first, as the
      // sidebar and the header already do
      onClickCapture={keepUnsavedWorkOnLinkClick}
    >
      {wide
        ? overviewBands(modules).map((band, index) =>
            band.kind === "split" ? (
              <div
                key={`split-${index}`}
                className="grid min-w-0 grid-cols-12 items-start gap-4"
                data-testid="overview-band"
                data-band="split"
              >
                <div className="col-span-8 grid min-w-0 gap-4" data-testid="overview-main-column">
                  {band.main.map(slot)}
                </div>
                <div className="col-span-4 grid min-w-0 gap-4" data-testid="overview-side-column">
                  {band.side.map(slot)}
                </div>
              </div>
            ) : band.kind === "row" ? (
              <div
                key={`row-${index}`}
                className={`grid min-w-0 grid-cols-1 items-start gap-4 ${rowColumns(band.modules.length)}`}
                data-testid="overview-band"
                data-band="row"
              >
                {band.modules.map(slot)}
              </div>
            ) : (
              <div
                key={`${band.kind}-${index}`}
                className="grid min-w-0 gap-4"
                data-testid="overview-band"
                data-band={band.kind}
              >
                {band.modules.map(slot)}
              </div>
            ),
          )
        : modules.map(slot)}
      {/* the content of each module, rendered once and moved into its place above */}
      {modules.map((entry) => createPortal(renderModule(entry), hosts.get(entry.type)!, entry.type))}
      <p className="sr-only" role="status" aria-live="polite" data-testid="overview-layout-announcement">
        {announcement}
      </p>
    </section>
  );
}
