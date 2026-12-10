"use client";

import { useEffect, useId } from "react";

import { createBackButtonGuard, type BackButtonGuard } from "./back-button-guard";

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

/**
 * #2208: the browser's Back button inside the application. Created on first use, in the browser only.
 */
let backGuard: BackButtonGuard | null = null;

function browserBackGuard(): BackButtonGuard | null {
  if (typeof window === "undefined") return null;
  if (backGuard) return backGuard;
  backGuard = createBackButtonGuard(
    {
      href: () => window.location.href,
      state: () => window.history.state as unknown,
      length: () => window.history.length,
      pushState: (state, href) => window.history.pushState(state, "", href),
      replaceState: (state, href) => window.history.replaceState(state, "", href),
      back: () => window.history.back(),
      confirm: (message) => window.confirm(message),
      onPopState: (listener) =>
        window.addEventListener("popstate", (event) => listener((event as PopStateEvent).state)),
      now: () => Date.now(),
    },
    { hasUnsavedChanges, message: UNSAVED_CHANGES_MESSAGE },
  );
  // a page restored from the browser's page cache starts without an old answer
  window.addEventListener("pageshow", () => backGuard?.forgetAnswer());
  return backGuard;
}

/**
 * True right after the user agreed, on Back, to discard the unsaved work. A `beforeunload` handler checks it
 * so that leaving for another document does not bring the browser's own question as a second one.
 */
export function isLeaveConfirmed(): boolean {
  return backGuard?.leaveConfirmed() ?? false;
}

/** True when it is fine to navigate away (nothing unsaved, or the user confirmed discarding). */
export function confirmLeaveIfUnsaved(): boolean {
  if (!hasUnsavedChanges()) return true;
  return typeof window !== "undefined" && window.confirm(UNSAVED_CHANGES_MESSAGE);
}

/**
 * #2224: for a container whose content holds links (a module of the Overview, a list of deviations). Used as a
 * capture-phase click handler: a click on any link inside asks before unsaved work is dropped, and a refusal
 * keeps the page. Without unsaved work it does nothing.
 */
export function keepUnsavedWorkOnLinkClick(event: {
  target: EventTarget | null;
  preventDefault: () => void;
  stopPropagation: () => void;
}): void {
  if (!(event.target instanceof Element) || !event.target.closest("a[href]")) return;
  if (!confirmLeaveIfUnsaved()) {
    event.preventDefault();
    event.stopPropagation();
  }
}

/** Registers `dirty` for as long as the calling component is mounted. */
export function useUnsavedChanges(dirty: boolean): void {
  const id = useId();
  useEffect(() => {
    if (!dirty) return;
    // the first unsaved work on the page: from now on Back asks before it leaves
    if (dirtySources.size === 0) browserBackGuard()?.arm();
    dirtySources.add(id);
    return () => {
      dirtySources.delete(id);
    };
  }, [dirty, id]);
}
