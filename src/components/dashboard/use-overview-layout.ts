"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import {
  defaultOverviewLayout,
  OVERVIEW_MODULE_CATALOG,
  overviewLayoutsEqual,
  parseOverviewLayoutRecord,
  removeOverviewModule,
  visibleOverviewModules,
  type OverviewLayout,
  type OverviewLayoutRecordStatus,
  type OverviewModuleEntry,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";
import {
  overviewLayoutStorageKey,
  readOverviewLayoutRaw,
  writeOverviewLayout,
  type OverviewLayoutIdentity,
  type OverviewLayoutStorage,
} from "@/features/dashboard/overview-layout-storage";
import { isLeaveConfirmed, useUnsavedChanges } from "@/features/navigation/unsaved-changes";

/** Snapshots of the store are strings so React can compare them; these two are not valid JSON on purpose. */
const NOT_READY = "\u0000not-ready";
const UNAVAILABLE = "\u0000unavailable";

const listeners = new Set<() => void>();

function browserStorage(): OverviewLayoutStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // another tab saved or cleared the layout
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

function snapshot(key: string | null): string | null {
  if (key === null) return NOT_READY;
  const read = readOverviewLayoutRaw(browserStorage(), key);
  return read.available ? read.raw : UNAVAILABLE;
}

type Draft = {
  /** The record the draft belongs to: a change of account, organisation or mode drops the draft. */
  key: string;
  layout: OverviewLayout;
  /** The stored revision the draft was started from. */
  baseRevision: number;
  /** The last removal, until the next change or the save. */
  removed: { entry: OverviewModuleEntry; index: number } | null;
  /** True after a save the browser refused; the draft stays for another attempt. */
  saveFailed: boolean;
  /** True while the draft is the default layout waiting for «Зберегти». */
  defaultPreview: boolean;
};

export type OverviewLayoutEditor = {
  /** False until the live session and organisation are confirmed: nothing is read or shown before that. */
  ready: boolean;
  /** False when the browser storage cannot be read; the view works with the default layout. */
  storageAvailable: boolean;
  recordStatus: OverviewLayoutRecordStatus;
  /** The modules to show now — the draft while editing — already limited to what the user may see. */
  modules: readonly OverviewModuleEntry[];
  /** The saved modules (never the draft): settings that drive data come from here. */
  savedModules: readonly OverviewModuleEntry[];
  editing: boolean;
  dirty: boolean;
  /** A newer revision was saved elsewhere while this draft was open. */
  conflict: boolean;
  saveFailed: boolean;
  defaultPreview: boolean;
  removed: OverviewModuleEntry | null;
  startEditing: () => void;
  /** Applies one change to the draft. */
  change: (update: (layout: OverviewLayout) => OverviewLayout) => void;
  remove: (type: OverviewModuleType) => void;
  undoRemove: () => void;
  restoreDefault: () => void;
  cancel: () => void;
  /** `overwrite`: the user chose to replace the newer revision. Returns true when the layout was saved. */
  save: (options?: { overwrite?: boolean }) => boolean;
  /** Drops the draft and shows the newer saved layout. */
  takeSaved: () => void;
};

export function useOverviewLayout(options: {
  identity: OverviewLayoutIdentity;
  /** The module types the user may see now. */
  available: ReadonlySet<OverviewModuleType>;
}): OverviewLayoutEditor {
  const { mode, organizationId, identityId } = options.identity;
  const key = overviewLayoutStorageKey({ mode, organizationId, identityId });
  const raw = useSyncExternalStore(
    subscribe,
    () => snapshot(key),
    () => NOT_READY,
  );
  const ready = raw !== NOT_READY;
  const storageAvailable = raw !== UNAVAILABLE;
  const stored = useMemo(
    () => parseOverviewLayoutRecord(raw === NOT_READY || raw === UNAVAILABLE ? null : raw),
    [raw],
  );
  const available = options.available;
  const savedModules = useMemo(
    () => (ready ? visibleOverviewModules(stored.layout, available) : []),
    [available, ready, stored],
  );

  const [draftState, setDraftState] = useState<Draft | null>(null);
  // a change of account, organisation or mode ends the draft for good: coming back does not bring it back
  if (draftState && draftState.key !== key) setDraftState(null);
  const draft = draftState && draftState.key === key ? draftState : null;
  const editing = draft !== null;
  const modules = useMemo(
    () => (draft ? visibleOverviewModules(draft.layout, available) : savedModules),
    [available, draft, savedModules],
  );
  const dirty = draft !== null && !overviewLayoutsEqual({ modules }, { modules: savedModules });
  const conflict = draft !== null && storageAvailable && stored.revision !== draft.baseRevision;

  useUnsavedChanges(dirty);
  useEffect(() => {
    if (!dirty) return;
    // a reload or a closed tab: the browser asks its own question; nothing is asked twice after «Back»
    const warn = (event: BeforeUnloadEvent) => {
      if (isLeaveConfirmed()) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const startEditing = useCallback(() => {
    if (key === null || !ready) return;
    setDraftState({
      key,
      layout: { modules: savedModules },
      baseRevision: stored.revision,
      removed: null,
      saveFailed: false,
      defaultPreview: false,
    });
  }, [key, ready, savedModules, stored.revision]);

  const change = useCallback(
    (update: (layout: OverviewLayout) => OverviewLayout) => {
      setDraftState((current) => {
        if (!current || current.key !== key) return current;
        const layout = update(current.layout);
        return layout === current.layout
          ? current
          : { ...current, layout, removed: null, saveFailed: false, defaultPreview: false };
      });
    },
    [key],
  );

  const remove = useCallback(
    (type: OverviewModuleType) => {
      setDraftState((current) => {
        if (!current || current.key !== key) return current;
        const index = current.layout.modules.findIndex((entry) => entry.type === type);
        if (index < 0) return current;
        return {
          ...current,
          layout: removeOverviewModule(current.layout, type),
          removed: { entry: current.layout.modules[index]!, index },
          saveFailed: false,
          defaultPreview: false,
        };
      });
    },
    [key],
  );

  const undoRemove = useCallback(() => {
    setDraftState((current) => {
      if (!current || current.key !== key || !current.removed) return current;
      const { entry, index } = current.removed;
      if (current.layout.modules.some((item) => item.type === entry.type))
        return { ...current, removed: null };
      const next = [...current.layout.modules];
      next.splice(Math.min(index, next.length), 0, entry);
      return { ...current, layout: { modules: next }, removed: null };
    });
  }, [key]);

  const restoreDefault = useCallback(() => {
    if (key === null || !ready) return;
    setDraftState((current) => ({
      key,
      layout: { modules: visibleOverviewModules(defaultOverviewLayout(), available) },
      baseRevision: current && current.key === key ? current.baseRevision : stored.revision,
      removed: null,
      saveFailed: false,
      defaultPreview: true,
    }));
  }, [available, key, ready, stored.revision]);

  const cancel = useCallback(() => setDraftState(null), []);
  const takeSaved = cancel;

  const save = useCallback(
    (saveOptions?: { overwrite?: boolean }): boolean => {
      if (!draft || key === null) return false;
      const result = writeOverviewLayout(
        browserStorage(),
        key,
        { modules: visibleOverviewModules(draft.layout, available) },
        {
          baseRevision: draft.baseRevision,
          savedAt: new Date().toISOString(),
          overwrite: saveOptions?.overwrite,
        },
      );
      if (result.status === "saved") {
        setDraftState(null);
        emit();
        return true;
      }
      if (result.status === "conflict") {
        // the store has not told this tab yet (same-tab writers do not get a storage event)
        emit();
        return false;
      }
      setDraftState((current) =>
        current && current.key === key ? { ...current, saveFailed: true } : current,
      );
      return false;
    },
    [available, draft, key],
  );

  return {
    ready,
    storageAvailable,
    recordStatus: stored.status,
    modules,
    savedModules,
    editing,
    dirty,
    conflict,
    saveFailed: draft?.saveFailed ?? false,
    defaultPreview: draft?.defaultPreview ?? false,
    removed: draft?.removed?.entry ?? null,
    startEditing,
    change,
    remove,
    undoRemove,
    restoreDefault,
    cancel,
    save,
    takeSaved,
  };
}

/** The title of a module type, for messages. */
export function overviewModuleTitle(type: OverviewModuleType): string {
  return OVERVIEW_MODULE_CATALOG[type].title;
}
