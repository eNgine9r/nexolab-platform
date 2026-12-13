/** #1936: instrument identity and calibration status frozen into the configuration snapshot at session start. */

export type InstrumentEvidenceVerdict = "ok" | "warning" | "blocked";

export interface InstrumentEvidenceItem {
  bindingId: string;
  equipmentId: string;
  channelId: string;
  metric: string;
  verdict: InstrumentEvidenceVerdict;
  message: string;
  instrumentName: string | null;
  serialNumber: string | null;
  calibrationState: string | null;
  certificateReference: string | null;
  calibrationValidTo: string | null;
}

export interface InstrumentEvidence {
  resolvedAt: string | null;
  items: InstrumentEvidenceItem[];
  warningCount: number;
}

const VERDICTS: ReadonlySet<string> = new Set(["ok", "warning", "blocked"]);

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

/** Reads the evidence from a snapshot payload; null for snapshots taken before #1936 or without bindings. */
export function readInstrumentEvidence(
  payload: Record<string, unknown> | null | undefined,
): InstrumentEvidence | null {
  const evidence = record(payload?.instrument_evidence);
  if (!evidence || !Array.isArray(evidence.items)) return null;
  const items: InstrumentEvidenceItem[] = [];
  for (const raw of evidence.items) {
    const item = record(raw);
    if (!item) continue;
    const instrument = record(item.instrument);
    const calibration = record(item.calibration);
    const verdict = text(item.verdict);
    items.push({
      bindingId: text(item.binding_id) ?? "",
      equipmentId: text(item.equipment_id) ?? "—",
      channelId: text(item.channel_id) ?? "—",
      metric: text(item.metric) ?? "—",
      verdict: verdict && VERDICTS.has(verdict) ? (verdict as InstrumentEvidenceVerdict) : "warning",
      message: text(item.message) ?? "Стан приладу невідомий.",
      instrumentName: text(instrument?.display_name),
      serialNumber: text(instrument?.serial_number),
      calibrationState: text(calibration?.state),
      certificateReference: text(calibration?.certificate_reference),
      calibrationValidTo: text(calibration?.valid_to),
    });
  }
  return {
    resolvedAt: text(evidence.resolved_at),
    items,
    warningCount: items.filter((item) => item.verdict !== "ok").length,
  };
}

export const CALIBRATION_STATE_LABELS: Readonly<Record<string, string>> = {
  valid: "чинне",
  due: "потребує повторного калібрування",
  expired: "прострочене",
  revoked: "відкликане",
  unknown: "невідомий стан",
};
