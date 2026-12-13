import { describe, expect, it } from "vitest";

import {
  defaultOverviewLayout,
  overviewLayoutsEqual,
  parseOverviewLayoutRecord,
  removeOverviewModule,
} from "./overview-layout";
import {
  overviewLayoutStorageKey,
  readOverviewLayoutRaw,
  writeOverviewLayout,
  type OverviewLayoutStorage,
} from "./overview-layout-storage";

function memoryStorage(): OverviewLayoutStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

const live = (organizationId: string | null, identityId: string | null) =>
  overviewLayoutStorageKey({ mode: "live", organizationId, identityId });

describe("overview layout storage (#2224)", () => {
  it("the key separates users, organisations and the data mode", () => {
    const keys = [
      live("org-a", "user-1"),
      live("org-a", "user-2"),
      live("org-b", "user-1"),
      overviewLayoutStorageKey({ mode: "demo", organizationId: "org-a", identityId: "user-1" }),
    ];
    expect(new Set(keys).size).toBe(4);
    for (const key of keys) expect(key).toMatch(/^nexolab\.overview\.layout\.v1:/);
    // separators inside an identifier cannot make two identities share a record
    expect(live("a.b", "c")).not.toBe(live("a", "b.c"));
    expect(live("a:b", "c")).not.toBe(live("a", "b:c"));
  });

  it("live mode: no key before the session and the organisation are confirmed", () => {
    expect(live(null, "user-1")).toBeNull();
    expect(live("org-a", null)).toBeNull();
    expect(live("  ", "user-1")).toBeNull();
    expect(overviewLayoutStorageKey({ mode: "demo", organizationId: null, identityId: null })).not.toBeNull();
  });

  it("save and read back; revisions grow", () => {
    const storage = memoryStorage();
    const key = live("org-a", "user-1")!;
    const layout = removeOverviewModule(defaultOverviewLayout(), "cameras");
    const first = writeOverviewLayout(storage, key, layout, { baseRevision: 0, savedAt: "t1" });
    expect(first.status).toBe("saved");
    const read = readOverviewLayoutRaw(storage, key);
    expect(read.available).toBe(true);
    const parsed = parseOverviewLayoutRecord(read.raw);
    expect(parsed.revision).toBe(1);
    expect(overviewLayoutsEqual(parsed.layout, layout)).toBe(true);
    const second = writeOverviewLayout(storage, key, defaultOverviewLayout(), {
      baseRevision: 1,
      savedAt: "t2",
    });
    expect(second.status === "saved" ? second.revision : null).toBe(2);
  });

  it("two users in one browser do not see each other's layout", () => {
    const storage = memoryStorage();
    const mine = removeOverviewModule(defaultOverviewLayout(), "sessions");
    writeOverviewLayout(storage, live("org-a", "user-1")!, mine, { baseRevision: 0, savedAt: "t" });
    const other = parseOverviewLayoutRecord(readOverviewLayoutRaw(storage, live("org-a", "user-2")!).raw);
    expect(other.status).toBe("missing");
    expect(overviewLayoutsEqual(other.layout, defaultOverviewLayout())).toBe(true);
    const otherOrganisation = parseOverviewLayoutRecord(
      readOverviewLayoutRaw(storage, live("org-b", "user-1")!).raw,
    );
    expect(otherOrganisation.status).toBe("missing");
  });

  it("a newer revision saved elsewhere is a conflict until the user chooses", () => {
    const storage = memoryStorage();
    const key = live("org-a", "user-1")!;
    writeOverviewLayout(storage, key, defaultOverviewLayout(), { baseRevision: 0, savedAt: "t1" });
    // another tab saves while this draft (started from revision 1) is open
    const elsewhere = removeOverviewModule(defaultOverviewLayout(), "cameras");
    writeOverviewLayout(storage, key, elsewhere, { baseRevision: 1, savedAt: "t2" });
    const draft = removeOverviewModule(defaultOverviewLayout(), "sessions");
    const refused = writeOverviewLayout(storage, key, draft, { baseRevision: 1, savedAt: "t3" });
    expect(refused.status).toBe("conflict");
    expect(refused.status === "conflict" ? refused.stored.revision : null).toBe(2);
    // nothing was overwritten
    expect(overviewLayoutsEqual(parseOverviewLayoutRecord(storage.getItem(key)).layout, elsewhere)).toBe(
      true,
    );
    const forced = writeOverviewLayout(storage, key, draft, {
      baseRevision: 1,
      savedAt: "t4",
      overwrite: true,
    });
    expect(forced.status === "saved" ? forced.revision : null).toBe(3);
    expect(overviewLayoutsEqual(parseOverviewLayoutRecord(storage.getItem(key)).layout, draft)).toBe(true);
  });

  it("a broken record is replaced by the next save", () => {
    const storage = memoryStorage();
    const key = live("org-a", "user-1")!;
    storage.setItem(key, "{broken");
    expect(parseOverviewLayoutRecord(readOverviewLayoutRaw(storage, key).raw).status).toBe("unusable");
    const saved = writeOverviewLayout(storage, key, { modules: [] }, { baseRevision: 0, savedAt: "t" });
    expect(saved.status).toBe("saved");
    const parsed = parseOverviewLayoutRecord(storage.getItem(key));
    expect(parsed.status).toBe("ok");
    expect(parsed.layout.modules).toEqual([]);
  });

  it("unavailable storage: reading falls back, saving reports the failure", () => {
    const throwing: OverviewLayoutStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(readOverviewLayoutRaw(throwing, "k")).toEqual({ available: false, raw: null });
    expect(readOverviewLayoutRaw(null, "k")).toEqual({ available: false, raw: null });
    expect(
      writeOverviewLayout(throwing, "k", defaultOverviewLayout(), { baseRevision: 0, savedAt: "t" }).status,
    ).toBe("failed");
    expect(
      writeOverviewLayout(null, "k", defaultOverviewLayout(), { baseRevision: 0, savedAt: "t" }).status,
    ).toBe("failed");

    const fullQuota = memoryStorage();
    const refusing: OverviewLayoutStorage = {
      getItem: fullQuota.getItem,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(
      writeOverviewLayout(refusing, "k", defaultOverviewLayout(), { baseRevision: 0, savedAt: "t" }).status,
    ).toBe("failed");
    // a storage that accepts the call and keeps nothing has not saved either
    const dropping: OverviewLayoutStorage = { getItem: () => null, setItem: () => undefined };
    expect(
      writeOverviewLayout(dropping, "k", defaultOverviewLayout(), { baseRevision: 0, savedAt: "t" }).status,
    ).toBe("failed");
  });
});
