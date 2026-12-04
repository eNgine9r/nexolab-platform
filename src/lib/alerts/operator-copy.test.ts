import { describe, expect, it } from "vitest";

import { alertActorLabel, alertReasonText, alertTransitionLabel, alertValueText } from "./operator-copy";

const base = { metric: "temperature.probe", context: { unit: "degC" } };

describe("operator words for alerts (#2128)", () => {
  it("says the reading and the side of the limit with screen units", () => {
    expect(alertReasonText({ ...base, trigger_value: 9.4, trigger_threshold: 8 })).toBe(
      "Температура 9,4 °C — вище межі 8 °C",
    );
    expect(alertReasonText({ ...base, trigger_value: -22.5, trigger_threshold: -18 })).toBe(
      "Температура -22,5 °C — нижче межі -18 °C",
    );
    expect(alertReasonText({ ...base, trigger_value: 8, trigger_threshold: 8 })).toBe(
      "Температура 8 °C — на межі 8 °C",
    );
  });

  it("keeps a real zero and never invents a number", () => {
    expect(alertReasonText({ ...base, trigger_value: 0, trigger_threshold: -1 })).toBe(
      "Температура 0 °C — вище межі -1 °C",
    );
    expect(alertReasonText({ ...base, trigger_value: null, trigger_threshold: 8 })).toBe("Температура");
    expect(alertReasonText({ ...base, trigger_value: 9, trigger_threshold: null })).toBe("Температура 9 °C");
    expect(alertValueText(null, "degC")).toBe("—");
  });

  it("uses the screen unit and tolerates a missing one", () => {
    expect(alertValueText(9.4, "degC")).toBe("9,4 °C");
    expect(alertValueText(9.4, undefined)).toBe("9,4");
    expect(alertValueText(9.4, 5)).toBe("9,4");
    expect(alertValueText(9.4, "  ")).toBe("9,4");
  });

  it("names lifecycle events in words and shows an unknown event as it is", () => {
    expect(alertTransitionLabel("alert_triggered")).toBe("Тривога спрацювала");
    expect(alertTransitionLabel("triggered")).toBe("Тривога спрацювала");
    expect(alertTransitionLabel("alert_acknowledged")).toBe("Підтверджено оператором");
    expect(alertTransitionLabel("alert_resolved")).toBe("Параметр повернувся в норму");
    expect(alertTransitionLabel("alert_closed")).toBe("Закрито оператором");
    expect(alertTransitionLabel("alert_escalated")).toBe("alert_escalated");
  });

  it("says «автоматично» for the alert engine and the account for a person", () => {
    expect(alertActorLabel({ actor_id: "nexolab-alert-engine", actor_source: "system" })).toBe("автоматично");
    expect(alertActorLabel({ actor_id: "system", actor_source: "rule" })).toBe("автоматично");
    expect(alertActorLabel({ actor_id: "ivan.petrenko", actor_source: "dashboard" })).toBe("ivan.petrenko");
  });
});
