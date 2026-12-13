import { describe, expect, it } from "vitest";

import { readInstrumentEvidence } from "./instrument-evidence";

describe("instrument evidence (#1936)", () => {
  it("reads the frozen instrument identity and calibration", () => {
    const evidence = readInstrumentEvidence({
      instrument_evidence: {
        resolved_at: "2026-11-30T08:00:00+00:00",
        items: [
          {
            binding_id: "b1",
            equipment_id: "K106",
            channel_id: "106-03",
            metric: "temperature.probe",
            verdict: "ok",
            message: "Прилад зареєстровано, калібрування чинне.",
            instrument: { display_name: "Probe 106-03", serial_number: "SN-10603" },
            calibration: { state: "valid", certificate_reference: "CERT-42", valid_to: null },
          },
          {
            binding_id: "b2",
            equipment_id: "K106",
            channel_id: "106-04",
            verdict: "warning",
            message: "Канал не зареєстровано в реєстрі приладів.",
          },
        ],
      },
    });
    expect(evidence?.items).toHaveLength(2);
    expect(evidence?.items[0]).toMatchObject({
      instrumentName: "Probe 106-03",
      serialNumber: "SN-10603",
      calibrationState: "valid",
      certificateReference: "CERT-42",
    });
    expect(evidence?.warningCount).toBe(1);
  });

  it("is absent for snapshots taken before the evidence existed and tolerates unknown verdicts", () => {
    expect(readInstrumentEvidence({ bindings: [] })).toBeNull();
    expect(readInstrumentEvidence(null)).toBeNull();
    const evidence = readInstrumentEvidence({ instrument_evidence: { items: [{ verdict: "strange" }] } });
    expect(evidence?.items[0].verdict).toBe("warning");
  });
});
