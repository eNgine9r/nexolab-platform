"use client";

import { useEffect, useId, useMemo, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

import { buildPageContext, type PageContext, type PageContextInput } from "./page-context";

/**
 * #2441 (AI UX): the page context the assistant panel reads. Pages register what they show through
 * `useAssistantPageContext`; each registration belongs to the component that made it and disappears when that component
 * unmounts, so a route change never leaves the previous page's cabinet or period behind. Several components of one page
 * (the cabinet screen and its charts) add to the same context in the order they registered.
 */

const inputs = new Map<string, PageContextInput>();
const listeners = new Set<() => void>();
let merged: PageContextInput | null = null;

function publish() {
  merged = null;
  for (const listener of listeners) listener();
}

function mergedInput(): PageContextInput | null {
  if (merged) return merged;
  if (!inputs.size) return null;
  const result: PageContextInput = {};
  for (const input of inputs.values()) {
    for (const [key, value] of Object.entries(input) as [keyof PageContextInput, unknown][]) {
      if (value === undefined) continue;
      if (key === "filters") {
        result.filters = { ...(result.filters ?? {}), ...(value as PageContextInput["filters"]) };
      } else {
        (result as Record<string, unknown>)[key] = value;
      }
    }
  }
  merged = result;
  return merged;
}

export function setPageContextInput(owner: string, input: PageContextInput): void {
  const previous = inputs.get(owner);
  if (previous && JSON.stringify(previous) === JSON.stringify(input)) return;
  inputs.set(owner, input);
  publish();
}

export function clearPageContextInput(owner: string): void {
  if (inputs.delete(owner)) publish();
}

/** Every registration is dropped: sign-out, another user or organization. */
export function resetPageContext(): void {
  if (!inputs.size) return;
  inputs.clear();
  publish();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): PageContextInput | null {
  return mergedInput();
}

function serverSnapshot(): PageContextInput | null {
  return null;
}

/**
 * Registers what this component shows. Pass null while the page has nothing to say (its data is still loading).
 * The registration is replaced when the input changes and removed when the component unmounts.
 */
export function useAssistantPageContext(input: PageContextInput | null): void {
  const owner = useId();
  const serialized = input ? JSON.stringify(input) : null;
  useEffect(() => {
    if (serialized === null) {
      clearPageContextInput(owner);
      return;
    }
    setPageContextInput(owner, JSON.parse(serialized) as PageContextInput);
  }, [owner, serialized]);
  useEffect(() => () => clearPageContextInput(owner), [owner]);
}

/**
 * The checked context of the current page: its category from the route and what its components registered. A
 * registration that does not pass the check is ignored as a whole, and the page counts as describing only its route.
 */
export function usePageContext(): PageContext | null {
  const pathname = usePathname() ?? "/";
  const input = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return useMemo(
    () => buildPageContext(pathname, input) ?? buildPageContext(pathname, null),
    [pathname, input],
  );
}
