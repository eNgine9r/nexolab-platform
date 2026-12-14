"use client";

import { useSyncExternalStore } from "react";

const DESKTOP = "(min-width: 64rem)";
const KEY = "nexolab.sidebar.compact.v1";
const CHANGE = "nexolab:sidebar-width";

// Keep the choice across client navigation even in a browser that blocks storage.
let memoryChoice: boolean | undefined;

function snapshot() {
  if (!window.matchMedia?.(DESKTOP).matches) return false;
  if (memoryChoice !== undefined) return memoryChoice;
  try {
    return window.localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(notify: () => void) {
  const media = window.matchMedia?.(DESKTOP);
  media?.addEventListener("change", notify);
  window.addEventListener(CHANGE, notify);
  function sync(event: StorageEvent) {
    if (event.key === KEY || event.key === null) {
      memoryChoice = undefined;
      notify();
    }
  }
  window.addEventListener("storage", sync);
  return () => {
    media?.removeEventListener("change", notify);
    window.removeEventListener(CHANGE, notify);
    window.removeEventListener("storage", sync);
  };
}

export function useCompactSidebar() {
  const compact = useSyncExternalStore(subscribe, snapshot, () => false);
  function toggle() {
    try {
      window.localStorage.setItem(KEY, compact ? "0" : "1");
      memoryChoice = undefined;
    } catch {
      memoryChoice = !compact;
    }
    window.dispatchEvent(new Event(CHANGE));
  }
  return { compact, toggle };
}
