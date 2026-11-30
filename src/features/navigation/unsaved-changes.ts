"use client";

import { useEffect, useId } from "react";

/**
 * In-app unsaved-changes guard (#1918). `beforeunload` only covers reloads and closing the tab; client-side
 * navigation (a Next `<Link>`, a tab button) unmounts an editor silently. Editors register their dirty state here
 * and navigation controls ask before leaving.
 */
const dirtySources = new Set<string>();

export const UNSAVED_CHANGES_MESSAGE = "Є незбережені зміни. Залишити сторінку й відкинути їх?";

export function hasUnsavedChanges(): boolean {
  return dirtySources.size > 0;
}

/** True when it is fine to navigate away (nothing unsaved, or the user confirmed discarding). */
export function confirmLeaveIfUnsaved(): boolean {
  if (!hasUnsavedChanges()) return true;
  return typeof window !== "undefined" && window.confirm(UNSAVED_CHANGES_MESSAGE);
}

/** Registers `dirty` for as long as the calling component is mounted. */
export function useUnsavedChanges(dirty: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    dirtySources.add(id);
    return () => {
      dirtySources.delete(id);
    };
  }, [dirty, id]);
}
