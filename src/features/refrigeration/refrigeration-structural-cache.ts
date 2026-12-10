import type { EquipmentLifecycleRepository } from "./equipment-lifecycle-repository";
import type { RefrigerationEquipmentRepository } from "./equipment-repository";
import {
  clearAllStructuralSnapshotScopes,
  clearStructuralSnapshotScope,
  invalidateStructuralSnapshot,
} from "./structural-snapshot-repository";
import type {
  PublishLayoutDraftInput,
  RefrigerationLayoutRepository,
  RestoreLayoutRevisionInput,
  SaveLayoutDraftInput,
  UploadEquipmentImageInput,
} from "./layout-repository";

const FRESH_TTL_MS = 30_000;
const STALE_TTL_MS = 5 * 60_000;
const MAX_ENTRIES = 32;

type CacheEntry<T> = {
  value: T;
  storedAt: number;
  touchedAt: number;
  retained: boolean;
};

type CacheBucket = {
  values: Map<string, CacheEntry<unknown>>;
  inflight: Map<string, Promise<unknown>>;
};

const buckets = new Map<string, CacheBucket>();

function bucket(scope: string): CacheBucket {
  let current = buckets.get(scope);
  if (!current) {
    current = { values: new Map(), inflight: new Map() };
    buckets.set(scope, current);
  }
  return current;
}

async function cached<T>(
  scope: string,
  key: string,
  loader: () => Promise<T>,
  options: { retained?: boolean } = {},
): Promise<T> {
  const now = Date.now();
  const current = bucket(scope);
  const stored = current.values.get(key) as CacheEntry<T> | undefined;

  if (stored && now - stored.storedAt <= FRESH_TTL_MS) {
    stored.touchedAt = now;
    stored.retained ||= options.retained === true;
    return stored.value;
  }

  if (stored && now - stored.storedAt <= STALE_TTL_MS) {
    stored.touchedAt = now;
    stored.retained ||= options.retained === true;
    void revalidate(scope, key, loader, options);
    return stored.value;
  }

  return revalidate(scope, key, loader, options);
}

async function revalidate<T>(
  scope: string,
  key: string,
  loader: () => Promise<T>,
  options: { retained?: boolean } = {},
): Promise<T> {
  const current = bucket(scope);
  const existing = current.inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const request: Promise<T> = loader()
    .then((value) => {
      // An invalidation detached this read: its caller still gets the answer, but a state read before the
      // change must not come back into the cache.
      if (current.inflight.get(key) !== request) return value;
      const now = Date.now();
      current.values.set(key, {
        value,
        storedAt: now,
        touchedAt: now,
        retained: options.retained === true,
      });
      trim(current);
      return value;
    })
    .finally(() => {
      if (current.inflight.get(key) === request) current.inflight.delete(key);
    });

  current.inflight.set(key, request);
  return request;
}

function trim(current: CacheBucket): void {
  if (current.values.size <= MAX_ENTRIES) return;
  const oldest = [...current.values.entries()]
    .filter(([, entry]) => !entry.retained)
    .sort((left, right) => left[1].touchedAt - right[1].touchedAt)
    .slice(0, current.values.size - MAX_ENTRIES);
  for (const [key] of oldest) current.values.delete(key);
}

function invalidateKey(scope: string, key: string): void {
  buckets.get(scope)?.values.delete(key);
}

export function invalidateRefrigerationStructuralCache(scope: string, equipmentId?: string): void {
  if (!equipmentId) {
    clearStructuralSnapshotScope(scope);
    buckets.delete(scope);
    return;
  }
  invalidateStructuralSnapshot(scope, equipmentId);
  const current = buckets.get(scope);
  if (!current) return;
  const encoded = encodeURIComponent(equipmentId);
  for (const key of current.values.keys()) {
    if (key.includes(encoded)) current.values.delete(key);
  }
  for (const key of current.inflight.keys()) {
    if (key.includes(encoded)) current.inflight.delete(key);
  }
}

/** A refused write names a newer version on the server: everything cached for that equipment is outdated. */
function isVersionConflict(cause: unknown): boolean {
  const code = (cause as { code?: unknown } | null)?.code;
  return code === "equipment_version_conflict" || code === "layout_version_conflict";
}

export function clearAllRefrigerationStructuralCaches(): void {
  clearAllStructuralSnapshotScopes();
  buckets.clear();
}

export function createCachedRefrigerationEquipmentRepository(
  repository: RefrigerationEquipmentRepository,
  scope: string,
): RefrigerationEquipmentRepository {
  const catalogKey = "equipment:catalog";
  const recordKey = (equipmentId: string) => `equipment:${encodeURIComponent(equipmentId)}:record`;
  const invalidateEquipment = (equipmentId: string) => {
    invalidateKey(scope, catalogKey);
    invalidateRefrigerationStructuralCache(scope, equipmentId);
  };

  return {
    list: () => cached(scope, catalogKey, () => repository.list(), { retained: true }),
    get: (equipmentId) => cached(scope, recordKey(equipmentId), () => repository.get(equipmentId)),
    create: async (input) => {
      const result = await repository.create(input);
      invalidateKey(scope, catalogKey);
      return result;
    },
    update: async (equipmentId, input, expectedVersion) => {
      const result = await repository.update(equipmentId, input, expectedVersion);
      invalidateEquipment(equipmentId);
      return result;
    },
    remove: async (equipmentId, expectedVersion) => {
      await repository.remove(equipmentId, expectedVersion);
      invalidateEquipment(equipmentId);
    },
    // #2239: offered only when the wrapped repository can store the window
    ...(repository.setOutOfService
      ? {
          setOutOfService: async (equipmentId: string, until: string | null, expectedVersion: number) => {
            try {
              const result = await repository.setOutOfService!(equipmentId, until, expectedVersion);
              invalidateEquipment(equipmentId);
              return result;
            } catch (cause) {
              // nothing was written, but someone else's change made the cached record outdated: the next read
              // must come from the server, or every retry would repeat the same conflict
              if (isVersionConflict(cause)) invalidateEquipment(equipmentId);
              throw cause;
            }
          },
        }
      : {}),
  };
}

export function createCachedEquipmentLifecycleRepository(
  repository: EquipmentLifecycleRepository,
  scope: string,
): EquipmentLifecycleRepository {
  return {
    listNodes: () => cached(scope, "nodes", () => repository.listNodes()),
    // Channel option payloads include latest_value / captured_at and therefore must not
    // enter the structural cache. Callers may poll this method while the placement picker
    // is open to keep Live/Stale status truthful without rehydrating the active draft.
    listClimateChamberChannels: (chamberId) => repository.listClimateChamberChannels(chamberId),
    listImages: (equipmentId) =>
      cached(scope, `equipment:${encodeURIComponent(equipmentId)}:images`, () =>
        repository.listImages(equipmentId),
      ),
    retireImage: async (equipmentId, imageId, expectedVersion) => {
      const result = await repository.retireImage(equipmentId, imageId, expectedVersion);
      invalidateRefrigerationStructuralCache(scope, equipmentId);
      return result;
    },
    listBindings: (equipmentId, includeHistory, options) => {
      const load = () => repository.listBindings(equipmentId, includeHistory);
      if (options?.fresh) {
        // #2173: the server's current state, not a cached one; nothing older stays behind for other readers
        invalidateRefrigerationStructuralCache(scope, equipmentId);
        return load();
      }
      return cached(
        scope,
        `equipment:${encodeURIComponent(equipmentId)}:bindings:${includeHistory ? "history" : "active"}`,
        load,
      );
    },
    listAvailableSensors: (equipmentId) =>
      cached(scope, `equipment:${encodeURIComponent(equipmentId)}:available`, () =>
        repository.listAvailableSensors(equipmentId),
      ),
    replaceSensorConfiguration: async (...args) => {
      try {
        const result = await repository.replaceSensorConfiguration(...args);
        invalidateRefrigerationStructuralCache(scope, args[0]);
        return result;
      } catch (cause) {
        // #2173: nothing was written, but another operator's save made the cached scheme and sensors outdated
        if (isVersionConflict(cause)) invalidateRefrigerationStructuralCache(scope, args[0]);
        throw cause;
      }
    },
    bindSensor: async (...args) => {
      const result = await repository.bindSensor(...args);
      invalidateRefrigerationStructuralCache(scope, args[0]);
      return result;
    },
    unbindSensor: async (...args) => {
      const result = await repository.unbindSensor(...args);
      invalidateRefrigerationStructuralCache(scope, args[0]);
      return result;
    },
  };
}

export function createCachedLayoutRepository(
  repository: RefrigerationLayoutRepository,
  scope: string,
): RefrigerationLayoutRepository {
  const draftKey = (equipmentId: string) => `equipment:${encodeURIComponent(equipmentId)}:layout:draft`;
  const publishedKey = (equipmentId: string) =>
    `equipment:${encodeURIComponent(equipmentId)}:layout:published`;
  const historyKey = (equipmentId: string) => `equipment:${encodeURIComponent(equipmentId)}:layout:history`;

  const invalidate = (equipmentId: string) => invalidateRefrigerationStructuralCache(scope, equipmentId);

  return {
    getDraft: (equipmentId, options) => {
      const load = () => repository.getDraft(equipmentId);
      if (options?.fresh) {
        // #2173: the server's current scheme, not a cached one; nothing older stays behind for other readers
        invalidate(equipmentId);
        return load();
      }
      return cached(scope, draftKey(equipmentId), load);
    },
    getPublished: (equipmentId) =>
      cached(scope, publishedKey(equipmentId), () => repository.getPublished(equipmentId)),
    listHistory: (equipmentId) =>
      cached(scope, historyKey(equipmentId), () => repository.listHistory(equipmentId)),
    saveDraft: async (input: SaveLayoutDraftInput) => {
      const result = await repository.saveDraft(input);
      if (result.ok) invalidate(input.equipmentId);
      return result;
    },
    publishDraft: async (input: PublishLayoutDraftInput) => {
      const result = await repository.publishDraft(input);
      if (result.ok) invalidate(input.equipmentId);
      return result;
    },
    restoreRevision: async (input: RestoreLayoutRevisionInput) => {
      const result = await repository.restoreRevision(input);
      if (result.ok) invalidate(input.equipmentId);
      return result;
    },
    uploadImage: async (input: UploadEquipmentImageInput) => {
      const result = await repository.uploadImage(input);
      if (result.ok) invalidate(input.equipmentId);
      return result;
    },
  };
}

export type StructuralCacheInspection = {
  scopes: number;
  entries: number;
  inflight: number;
};

export function inspectRefrigerationStructuralCache(): StructuralCacheInspection {
  let entries = 0;
  let inflight = 0;
  for (const current of buckets.values()) {
    entries += current.values.size;
    inflight += current.inflight.size;
  }
  return { scopes: buckets.size, entries, inflight };
}
