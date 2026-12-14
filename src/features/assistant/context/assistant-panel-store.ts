"use client";

import { useSyncExternalStore } from "react";

/**
 * #2441 (AI UX): whether the assistant panel is open. The «AI Асистент» button lives in the shared top bar of every
 * page and the panel in the root layout, so they meet here. Closing returns focus to the button that opened it.
 */

let open = false;
let trigger: HTMLElement | null = null;
const listeners = new Set<() => void>();

function publish() {
  for (const listener of listeners) listener();
}

export function openAssistantPanel(from: HTMLElement | null = null): void {
  trigger = from;
  if (open) return;
  open = true;
  publish();
}

export function closeAssistantPanel(): void {
  if (!open) return;
  open = false;
  publish();
  trigger?.focus();
}

export function toggleAssistantPanel(from: HTMLElement | null = null): void {
  if (open) closeAssistantPanel();
  else openAssistantPanel(from);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAssistantPanelOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
}
