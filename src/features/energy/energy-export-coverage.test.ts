import { describe, expect, it } from "vitest";

import { energyExportCoverage } from "./energy-export-coverage";

const period = {
  from: "2026-11-01T00:00:00Z",
  to: "2026-11-30T00:00:00Z",
  snapshotAt: "2026-12-05T09:00:00Z",
};

describe("energy export coverage (#2154)", () => {
  it("names no missing part when measurements reach both ends of the period", () => {
    expect(
      energyExportCoverage({
        ...period,
        actualFirstUtc: "2026-11-01T00:00:40Z",
        actualLastUtc: "2026-11-29T23:59:10Z",
      }),
    ).toEqual({
      kind: "measured",
      firstUtc: "2026-11-01T00:00:40Z",
      lastUtc: "2026-11-29T23:59:10Z",
      missingStart: null,
      missingEnd: null,
    });
  });

  it("names the start of the period that has no measurements", () => {
    const coverage = energyExportCoverage({
      ...period,
      actualFirstUtc: "2026-11-12T06:15:00Z",
      actualLastUtc: "2026-11-29T23:59:10Z",
    });
    expect(coverage).toEqual({
      kind: "measured",
      firstUtc: "2026-11-12T06:15:00Z",
      lastUtc: "2026-11-29T23:59:10Z",
      missingStart: { fromUtc: "2026-11-01T00:00:00Z", toUtc: "2026-11-12T06:15:00Z" },
      missingEnd: null,
    });
  });

  it("names the end of the period that has no measurements", () => {
    const coverage = energyExportCoverage({
      ...period,
      actualFirstUtc: "2026-11-01T00:00:40Z",
      actualLastUtc: "2026-11-20T10:00:00Z",
    });
    expect(coverage).toEqual({
      kind: "measured",
      firstUtc: "2026-11-01T00:00:40Z",
      lastUtc: "2026-11-20T10:00:00Z",
      missingStart: null,
      missingEnd: { fromUtc: "2026-11-20T10:00:00Z", toUtc: "2026-11-30T00:00:00.000Z" },
    });
  });

  it("does not call the future part of a period missing", () => {
    const coverage = energyExportCoverage({
      from: "2026-12-05T00:00:00Z",
      to: "2026-12-06T00:00:00Z",
      snapshotAt: "2026-12-05T09:00:00Z",
      actualFirstUtc: "2026-12-05T00:00:30Z",
      actualLastUtc: "2026-12-05T08:59:30Z",
    });
    expect(coverage).toEqual({
      kind: "measured",
      firstUtc: "2026-12-05T00:00:30Z",
      lastUtc: "2026-12-05T08:59:30Z",
      missingStart: null,
      missingEnd: null,
    });
  });

  it("still names measurements that stopped well before the snapshot of a period ending in the future", () => {
    const coverage = energyExportCoverage({
      from: "2026-12-05T00:00:00Z",
      to: "2026-12-06T00:00:00Z",
      snapshotAt: "2026-12-05T09:00:00Z",
      actualFirstUtc: "2026-12-05T00:00:30Z",
      actualLastUtc: "2026-12-05T06:00:00Z",
    });
    expect(coverage).toEqual({
      kind: "measured",
      firstUtc: "2026-12-05T00:00:30Z",
      lastUtc: "2026-12-05T06:00:00Z",
      missingStart: null,
      missingEnd: { fromUtc: "2026-12-05T06:00:00Z", toUtc: "2026-12-05T09:00:00.000Z" },
    });
  });

  it("treats an edge of exactly ten minutes as covered", () => {
    const coverage = energyExportCoverage({
      ...period,
      actualFirstUtc: "2026-11-01T00:10:00Z",
      actualLastUtc: "2026-11-29T23:50:00Z",
    });
    expect(coverage).toEqual({
      kind: "measured",
      firstUtc: "2026-11-01T00:10:00Z",
      lastUtc: "2026-11-29T23:50:00Z",
      missingStart: null,
      missingEnd: null,
    });
  });

  it("is empty without measurements and gives nothing for unreadable times", () => {
    expect(energyExportCoverage({ ...period, actualFirstUtc: null, actualLastUtc: null })).toEqual({
      kind: "empty",
    });
    expect(
      energyExportCoverage({
        ...period,
        from: "not a time",
        actualFirstUtc: period.from,
        actualLastUtc: period.to,
      }),
    ).toBeNull();
  });
});
