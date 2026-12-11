"use client";

import { useCallback, useSyncExternalStore } from "react";

import { readViewerMarkerSize, subscribeViewerMarkerSize, writeViewerMarkerSize } from "./marker-size";

/**
 * #2274 (SL-02): the viewer's own marker size for one scheme (null: follow the scheme). Kept in this browser only;
 * the server render and the first client render both read null, so hydration never disagrees.
 */
export function useViewerMarkerSize(equipmentId: string): [number | null, (size: number | null) => void] {
  const size = useSyncExternalStore(
    subscribeViewerMarkerSize,
    () => readViewerMarkerSize(equipmentId),
    () => null,
  );
  const setSize = useCallback(
    (value: number | null) => writeViewerMarkerSize(equipmentId, value),
    [equipmentId],
  );
  return [size, setSize];
}
