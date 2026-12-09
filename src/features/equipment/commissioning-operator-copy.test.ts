import { describe, expect, it } from "vitest";

import { activationStateText, bindingKindText, commissioningErrorText } from "./commissioning-operator-copy";

describe("commissioningErrorText (#2192)", () => {
  it("explains a known refusal by its code, whatever the status", () => {
    // one server code covers a taken address and a cabinet that already has an active instrument
    const conflict = commissioningErrorText("commissioning_activation_conflict", 409);
    expect(conflict).toContain("цю адресу на цьому адаптері");
    expect(conflict).toContain("цю вітрину");
    expect(commissioningErrorText("device_agent_unavailable", 503)).toContain("Вузол зчитування недоступний");
    expect(commissioningErrorText("commissioning_preflight_stale", 409)).toContain(
      "Спершу перевірте зв’язок",
    );
    expect(commissioningErrorText("search_busy", 409)).toContain("Шина зайнята");
  });

  it("falls back to the kind of refusal for an unknown code", () => {
    expect(commissioningErrorText("something_new", 403)).toBe("У вас немає права на цю дію.");
    expect(commissioningErrorText(null, 404)).toBe("Запис не знайдено. Оновіть сторінку.");
    expect(commissioningErrorText(undefined, 409)).toContain("дані вже змінилися");
    expect(commissioningErrorText("request_failed", 500)).toContain("Сервер не зміг виконати дію");
    expect(commissioningErrorText("request_failed", null)).toBe("Дію не виконано. Повторіть спробу.");
    // a code that happens to name something every object has is still an unknown code
    expect(commissioningErrorText("toString", 409)).toContain("дані вже змінилися");
    expect(commissioningErrorText("constructor", null)).toBe("Дію не виконано. Повторіть спробу.");
  });

  it("never shows a server sentence, an English word or the word «комісіонування»", () => {
    const codes = [
      "commissioning_session_version_conflict",
      "commissioning_lifecycle_conflict",
      "commissioning_equipment_reference_invalid",
      "commissioning_connections_unavailable",
      "device_agent_response_invalid",
      "device_agent_mqtt_disconnected",
      "activation_telemetry_timeout",
      "unknown_code",
    ];
    for (const code of codes) {
      for (const status of [401, 403, 404, 409, 422, 500, 503, null]) {
        const text = commissioningErrorText(code, status);
        expect(/[A-Za-z]{3,}/.test(text)).toBe(false);
        expect(text.includes("комісіонування")).toBe(false);
      }
    }
  });
});

describe("activation wording (#2201)", () => {
  it("names every state of switching monitoring on in words", () => {
    for (const state of [
      "draft",
      "ready_for_preflight",
      "verified",
      "pending_activation",
      "active",
      "activation_failed",
      "rolled_back",
      "recovery_required",
      "blocked",
      "unsupported",
      "cancelled",
    ]) {
      const text = activationStateText(state);
      expect(text).not.toBe("невідомий стан");
      expect(text).not.toMatch(/[a-z_]{4,}/);
    }
    expect(activationStateText("activation_failed")).toBe("увімкнути не вдалося");
    expect(activationStateText("something_new")).toBe("невідомий стан");
    expect(activationStateText("toString")).toBe("невідомий стан");
  });

  it("names what the instrument is bound to", () => {
    expect(bindingKindText("refrigeration_controller")).toBe("контролер вітрини");
    expect(bindingKindText("commissioning_target")).toBe("обладнання з реєстру");
    expect(bindingKindText("standalone_instrument")).toBe("автономний прилад");
    expect(bindingKindText("constructor")).toBe("інше");
  });
});
