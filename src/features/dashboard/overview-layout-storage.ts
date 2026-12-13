import {
  parseOverviewLayoutRecord,
  serializeOverviewLayoutRecord,
  type OverviewLayout,
  type ParsedOverviewLayoutRecord,
} from "./overview-layout";

/**
 * #2224: where the personal layout of the Overview lives — the browser's `localStorage`, one record per
 * confirmed user, organisation and data mode. Only interface settings are stored.
 */
export const OVERVIEW_LAYOUT_STORAGE_PREFIX = "nexolab.overview.layout.v1";

export type OverviewLayoutIdentity = {
  mode: "demo" | "live";
  /** Live mode: the confirmed organisation and user; both are required before anything is read or written. */
  organizationId: string | null;
  identityId: string | null;
};

/** null while the live session or organisation is not confirmed: nothing is read or written then. */
export function overviewLayoutStorageKey(identity: OverviewLayoutIdentity): string | null {
  if (identity.mode === "demo") return `${OVERVIEW_LAYOUT_STORAGE_PREFIX}:demo`;
  const organizationId = identity.organizationId?.trim();
  const identityId = identity.identityId?.trim();
  if (!organizationId || !identityId) return null;
  // «:» is always escaped inside the parts, so two identities can never share a record
  return `${OVERVIEW_LAYOUT_STORAGE_PREFIX}:live:${encodeURIComponent(organizationId)}:${encodeURIComponent(identityId)}`;
}

export type OverviewLayoutStorage = Pick<Storage, "getItem" | "setItem">;

export type OverviewLayoutRead =
  | { available: true; raw: string | null }
  /** The storage cannot be read (blocked, private mode): the view still works with the default layout. */
  | { available: false; raw: null };

export function readOverviewLayoutRaw(
  storage: OverviewLayoutStorage | null,
  key: string,
): OverviewLayoutRead {
  if (!storage) return { available: false, raw: null };
  try {
    return { available: true, raw: storage.getItem(key) };
  } catch {
    return { available: false, raw: null };
  }
}

export type OverviewLayoutWriteResult =
  | { status: "saved"; raw: string; revision: number }
  /** A newer revision was stored since the draft was started; nothing was written. */
  | { status: "conflict"; stored: ParsedOverviewLayoutRecord }
  /** The storage refused the write; nothing was changed. */
  | { status: "failed" };

/**
 * Saves the layout as the next revision. The write is refused with `conflict` when the stored revision is not
 * the one the draft was started from, unless `overwrite` says the user chose to replace the newer one.
 */
export function writeOverviewLayout(
  storage: OverviewLayoutStorage | null,
  key: string,
  layout: OverviewLayout,
  options: { baseRevision: number; savedAt: string; overwrite?: boolean },
): OverviewLayoutWriteResult {
  const current = readOverviewLayoutRaw(storage, key);
  if (!storage || !current.available) return { status: "failed" };
  const stored = parseOverviewLayoutRecord(current.raw);
  if (stored.revision !== options.baseRevision && !options.overwrite) return { status: "conflict", stored };
  const revision = Math.max(stored.revision, options.baseRevision) + 1;
  const raw = serializeOverviewLayoutRecord(layout, revision, options.savedAt);
  try {
    storage.setItem(key, raw);
    // a storage that silently drops the value (quota, privacy mode) has not saved anything
    if (storage.getItem(key) !== raw) return { status: "failed" };
  } catch {
    return { status: "failed" };
  }
  return { status: "saved", raw, revision };
}
