"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type {
  CommissioningConnectionInventory,
  CommissioningRepository,
  CommissioningSessionWrite,
} from "./commissioning-repository";

export function reconcileLiveConnection(
  draft: CommissioningSessionWrite,
  inventory: CommissioningConnectionInventory,
): CommissioningSessionWrite {
  if (!draft.busId) return draft;
  if (
    inventory.nodeId === draft.nodeId &&
    inventory.connections.some(
      (item) =>
        item.present &&
        item.busId === draft.busId &&
        item.stableTransportIdentifier === draft.stableTransportIdentifier,
    )
  )
    return draft;
  return { ...draft, nodeId: null, busId: null, stableTransportIdentifier: null, unitId: null };
}

/** Consecutive missing inventories after which a selected adapter is treated as gone (#1923). */
export const ADAPTER_MISSING_POLLS = 2;
/** Consecutive failed polls after which the last good adapter list is dropped (#1923). */
export const CONNECTION_FAILURE_POLLS = 3;

/**
 * #1923: one inventory that misses the selected adapter (a USB re-enumeration, a slow node) must not clear the
 * operator's adapter and address. The selection is reconciled only after `ADAPTER_MISSING_POLLS` consecutive misses.
 */
export function reconcileLiveConnectionTolerant(
  draft: CommissioningSessionWrite,
  inventory: CommissioningConnectionInventory,
  missingPolls: number,
): { draft: CommissioningSessionWrite; missingPolls: number } {
  const reconciled = reconcileLiveConnection(draft, inventory);
  if (reconciled === draft) return { draft, missingPolls: 0 };
  const misses = missingPolls + 1;
  return misses >= ADAPTER_MISSING_POLLS
    ? { draft: reconciled, missingPolls: 0 }
    : { draft, missingPolls: misses };
}

export function useLiveConnections(
  repository: CommissioningRepository | null,
  enabled: boolean,
  onInventory: (inventory: CommissioningConnectionInventory) => void,
  onError: (cause: unknown) => void,
) {
  const current = useRef({ repository, onInventory, onError });
  useLayoutEffect(() => {
    current.current = { repository, onInventory, onError };
  }, [repository, onInventory, onError]);

  useEffect(() => {
    if (!repository || !enabled) return;
    let stopped = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | null = null;
    const tabVisible = () => document.visibilityState !== "hidden";
    const refresh = async () => {
      if (stopped || inFlight || !tabVisible()) return;
      clearTimeout(timer);
      inFlight = true;
      const controller = new AbortController();
      request = controller;
      const deadline = setTimeout(() => controller.abort(), 5000);
      try {
        const inventory = await repository.listConnections(controller.signal);
        if (!stopped && current.current.repository === repository) current.current.onInventory(inventory);
      } catch (cause) {
        if (!stopped && current.current.repository === repository) current.current.onError(cause);
      } finally {
        clearTimeout(deadline);
        inFlight = false;
        if (request === controller) request = null;
        if (!stopped && tabVisible()) {
          timer = setTimeout(() => void refresh(), 2000);
        }
      }
    };
    const resume = () => {
      clearTimeout(timer);
      if (tabVisible()) void refresh();
    };
    void refresh();
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      stopped = true;
      clearTimeout(timer);
      request?.abort();
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [repository, enabled]);
}
