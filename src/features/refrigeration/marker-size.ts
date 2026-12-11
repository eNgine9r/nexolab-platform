/**
 * #2274 (Smart Layout SL-02): the size of the sensor markers on a scheme, separate from the photo zoom.
 *
 * The scheme keeps one size for everybody (saved with the draft, published and restored with it). A viewer may make
 * the markers larger or smaller for themselves; that choice stays in their browser and is never sent. SL-03 adds
 * individual sizes per marker (`markerSizeOverrides`), which the canvas already honours.
 */

export const MARKER_SIZE_MIN = 50;
export const MARKER_SIZE_MAX = 150;
export const MARKER_SIZE_STEP = 5;
export const MARKER_SIZE_DEFAULT = 100;
export const MARKER_SIZE_PRESETS = [50, 75, 100, 125, 150] as const;

export type LayoutDisplaySettings = {
  markerMode: "compact";
  markerSizePercent: number;
  markerSizeOverrides: Readonly<Record<string, number>>;
};

export const DEFAULT_LAYOUT_DISPLAY: LayoutDisplaySettings = Object.freeze({
  markerMode: "compact",
  markerSizePercent: MARKER_SIZE_DEFAULT,
  markerSizeOverrides: Object.freeze({}),
});

export function isValidMarkerSize(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= MARKER_SIZE_MIN &&
    value <= MARKER_SIZE_MAX &&
    value % MARKER_SIZE_STEP === 0
  );
}

/** Any number to the nearest allowed size: 50–150 % in steps of 5 %. */
export function clampMarkerSize(value: number): number {
  if (!Number.isFinite(value)) return MARKER_SIZE_DEFAULT;
  const stepped = Math.round(value / MARKER_SIZE_STEP) * MARKER_SIZE_STEP;
  return Math.min(MARKER_SIZE_MAX, Math.max(MARKER_SIZE_MIN, stepped));
}

/** The API's `display` (snake_case); anything missing or invalid reads as the defaults, never as an error. */
export function parseLayoutDisplay(value: unknown): LayoutDisplaySettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_LAYOUT_DISPLAY;
  const record = value as Record<string, unknown>;
  const size = isValidMarkerSize(record.marker_size_percent)
    ? record.marker_size_percent
    : MARKER_SIZE_DEFAULT;
  const overrides: Record<string, number> = {};
  const rawOverrides = record.marker_size_overrides;
  if (rawOverrides && typeof rawOverrides === "object" && !Array.isArray(rawOverrides)) {
    for (const [sensorId, override] of Object.entries(rawOverrides as Record<string, unknown>)) {
      if (sensorId.trim() && isValidMarkerSize(override)) overrides[sensorId.trim()] = override;
    }
  }
  return { markerMode: "compact", markerSizePercent: size, markerSizeOverrides: overrides };
}

/** The settings as the API writes them. */
export function layoutDisplayPayload(settings: LayoutDisplaySettings) {
  return {
    marker_mode: settings.markerMode,
    marker_size_percent: clampMarkerSize(settings.markerSizePercent),
    marker_size_overrides: Object.fromEntries(
      Object.entries(settings.markerSizeOverrides).map(([sensorId, size]) => [
        sensorId,
        clampMarkerSize(size),
      ]),
    ),
  };
}

export function layoutDisplayEqual(left: LayoutDisplaySettings, right: LayoutDisplaySettings): boolean {
  if (left.markerMode !== right.markerMode || left.markerSizePercent !== right.markerSizePercent)
    return false;
  const leftKeys = Object.keys(left.markerSizeOverrides);
  if (leftKeys.length !== Object.keys(right.markerSizeOverrides).length) return false;
  return leftKeys.every((key) => left.markerSizeOverrides[key] === right.markerSizeOverrides[key]);
}

/** The size one marker is drawn at: its own size when it has one (SL-03), otherwise the shown scheme size. */
export function effectiveMarkerSize(
  sensorId: string,
  shownSize: number,
  overrides: Readonly<Record<string, number>> = {},
): number {
  const own = overrides[sensorId];
  return isValidMarkerSize(own) ? own : clampMarkerSize(shownSize);
}

/** #2275 (SL-03): set (a size) or clear (null) one marker's own size; the scheme size is unchanged. */
export function withMarkerSizeOverride(
  settings: LayoutDisplaySettings,
  sensorId: string,
  size: number | null,
): LayoutDisplaySettings {
  const overrides = { ...settings.markerSizeOverrides };
  if (size === null) delete overrides[sensorId];
  else overrides[sensorId] = clampMarkerSize(size);
  return { ...settings, markerSizeOverrides: overrides };
}

/** Own sizes of markers no longer on the scheme are not kept. */
export function pruneMarkerSizeOverrides(
  settings: LayoutDisplaySettings,
  sensorIds: Iterable<string>,
): LayoutDisplaySettings {
  const keep = new Set(sensorIds);
  const entries = Object.entries(settings.markerSizeOverrides).filter(([sensorId]) => keep.has(sensorId));
  if (entries.length === Object.keys(settings.markerSizeOverrides).length) return settings;
  return { ...settings, markerSizeOverrides: Object.fromEntries(entries) };
}

const VIEWER_KEY_PREFIX = "nexolab:scheme-marker-size:";

/** Used only when the browser storage is missing or refuses access (a private window, blocked site data). */
const unsavedViewerSizes = new Map<string, number | null>();
const viewerSizeListeners = new Set<() => void>();

function viewerStorage(storage: Storage | null | undefined): Storage | null {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** A viewer's own size for one scheme, or null when they follow the scheme. Storage may be missing or blocked. */
export function readViewerMarkerSize(equipmentId: string, storage?: Storage | null): number | null {
  // a size the storage refused to keep (blocked, or quota exhausted) wins over what the storage still holds
  if (unsavedViewerSizes.has(equipmentId)) return unsavedViewerSizes.get(equipmentId) ?? null;
  const store = viewerStorage(storage);
  try {
    if (!store) throw new Error("no storage");
    const raw = store.getItem(VIEWER_KEY_PREFIX + equipmentId);
    if (raw === null) return null;
    const value = Number(raw);
    return isValidMarkerSize(value) ? value : null;
  } catch {
    return null;
  }
}

/** Keeps the viewer's own size (null: follow the scheme) and tells the subscribed screens. */
export function writeViewerMarkerSize(
  equipmentId: string,
  size: number | null,
  storage?: Storage | null,
): void {
  const value = size === null ? null : clampMarkerSize(size);
  const store = viewerStorage(storage);
  try {
    if (!store) throw new Error("no storage");
    if (value === null) store.removeItem(VIEWER_KEY_PREFIX + equipmentId);
    else store.setItem(VIEWER_KEY_PREFIX + equipmentId, String(value));
    unsavedViewerSizes.delete(equipmentId);
  } catch {
    // the size is kept for this page only
    unsavedViewerSizes.set(equipmentId, value);
  }
  for (const listener of viewerSizeListeners) listener();
}

/** For `useSyncExternalStore`: changes from this page and from other tabs of the same browser. */
export function subscribeViewerMarkerSize(listener: () => void): () => void {
  viewerSizeListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null) unsavedViewerSizes.clear();
    else if (event.key.startsWith(VIEWER_KEY_PREFIX)) {
      // another tab saved a size: from now on the storage is the source again
      unsavedViewerSizes.delete(event.key.slice(VIEWER_KEY_PREFIX.length));
    } else return;
    listener();
  };
  globalThis.addEventListener?.("storage", onStorage);
  return () => {
    viewerSizeListeners.delete(listener);
    globalThis.removeEventListener?.("storage", onStorage);
  };
}
