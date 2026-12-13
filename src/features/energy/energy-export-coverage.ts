/**
 * #2154 (acceptance A8): which part of the requested export period the stored measurements cover.
 *
 * The export service reports the first and the last measurement inside the period. When the period starts well
 * before the first one, or ends well after the last one, the file is shorter than the period the operator asked
 * for — and the operator must read that before making the file, not discover it in a spreadsheet.
 *
 * Only the edges are judged here. Gaps inside the period are marked in the file itself.
 */

/** An uncovered edge shorter than this is ordinary polling cadence, not a missing part of the period. */
export const EXPORT_EDGE_TOLERANCE_MS = 10 * 60_000;

export interface EnergyExportMissingPart {
  fromUtc: string;
  toUtc: string;
}

export type EnergyExportCoverage =
  | { kind: "empty" }
  | {
      kind: "measured";
      firstUtc: string;
      lastUtc: string;
      /** The start of the period up to the first measurement, when it has no measurements. */
      missingStart: EnergyExportMissingPart | null;
      /** From the last measurement to the end of the period (not later than the snapshot), when it has none. */
      missingEnd: EnergyExportMissingPart | null;
    };

export function energyExportCoverage(input: {
  from: string;
  to: string;
  /** When the service froze the data: nothing later could have been measured yet. */
  snapshotAt: string;
  actualFirstUtc: string | null;
  actualLastUtc: string | null;
}): EnergyExportCoverage | null {
  if (input.actualFirstUtc === null || input.actualLastUtc === null) return { kind: "empty" };
  const from = Date.parse(input.from);
  const to = Date.parse(input.to);
  const first = Date.parse(input.actualFirstUtc);
  const last = Date.parse(input.actualLastUtc);
  if (![from, to, first, last].every(Number.isFinite)) return null;
  const snapshot = Date.parse(input.snapshotAt);
  // a period that ends in the future cannot have measurements after the snapshot; that is not a missing part
  const end = Number.isFinite(snapshot) ? Math.min(to, snapshot) : to;
  return {
    kind: "measured",
    firstUtc: input.actualFirstUtc,
    lastUtc: input.actualLastUtc,
    missingStart:
      first - from > EXPORT_EDGE_TOLERANCE_MS ? { fromUtc: input.from, toUtc: input.actualFirstUtc } : null,
    missingEnd:
      end - last > EXPORT_EDGE_TOLERANCE_MS
        ? { fromUtc: input.actualLastUtc, toUtc: new Date(end).toISOString() }
        : null,
  };
}
