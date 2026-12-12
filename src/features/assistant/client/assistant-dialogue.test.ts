import { describe, expect, it } from "vitest";

import {
  equipmentNamedByCode,
  equipmentOptionLabel,
  failureMessage,
  nextRememberedCabinet,
  parserEquipment,
  parserEquipmentFor,
  PERIOD_CHOICES,
  replySource,
  replyStatus,
  suggestedQuestions,
  withPeriod,
} from "./assistant-dialogue";

describe("«AI Асистент» dialogue helpers (#2284, AI-07)", () => {
  it("suggests only questions the user may ask", () => {
    const reader = suggestedQuestions(["dashboard.read", "telemetry.read"]);
    expect(reader.length).toBeGreaterThan(0);
    expect(reader.some((text) => text.includes("тривоги"))).toBe(false);
    expect(suggestedQuestions(["dashboard.read", "telemetry.read", "alerts.read"])).toContain(
      "Які зараз активні тривоги?",
    );
    expect(suggestedQuestions(["alerts.read"])).toEqual(["Які зараз активні тривоги?"]);
    expect(suggestedQuestions([])).toEqual([]);
  });

  it("adds a period's words to the question once", () => {
    const hour = PERIOD_CHOICES.find((choice) => choice.id === "1h")!;
    expect(withPeriod("Яка максимальна температура вітрини?", hour)).toBe(
      "Яка максимальна температура вітрини за останню годину?",
    );
    expect(withPeriod("Яка максимальна температура вітрини за останню годину?", hour)).toBe(
      "Яка максимальна температура вітрини за останню годину?",
    );
    expect(withPeriod("  ", hour)).toBe("за останню годину");
    expect(withPeriod("Покажи статистику", hour)).toBe("Покажи статистику за останню годину");
  });

  it("names every reply state in words and a generated explanation as generated", () => {
    expect(replyStatus({ mode: "answer" })).toEqual({ label: "Відповідь", tone: "ok" });
    expect(replyStatus({ mode: "refusal" })).toEqual({ label: "Відхилено", tone: "blocked" });
    expect(replyStatus({ mode: "unavailable" }).label).toBe("Немає даних");
    expect(replyStatus({ mode: "not_supported" }).label).toBe("Не підтримується");
    expect(replyStatus({ mode: "clarification" }).label).toBe("Потрібне уточнення");
    expect(replySource({ mode: "answer", source: "model" })).toMatch(/згенеровано/);
    expect(replySource({ mode: "answer", source: "facts" })).toMatch(/без мовної моделі/);
    expect(replySource({ mode: "answer", source: "fast_mode" })).toMatch(/без мовної моделі/);
    expect(replySource({ mode: "refusal", source: "fast_mode" })).toBeNull();
  });

  it("keeps technical causes out of the dialogue", () => {
    expect(failureMessage(undefined, true)).toBe("Запит зупинено.");
    expect(failureMessage("unauthenticated", false)).toMatch(/Увійдіть знову/);
    expect(failureMessage("denied", false)).toMatch(/доступ/);
    expect(failureMessage("upstream_error", false)).toBe("Дані зараз недоступні. Спробуйте пізніше.");
    expect(failureMessage(undefined, false)).toBe("Дані зараз недоступні. Спробуйте пізніше.");
  });

  it("finds the cabinet a question names by its unique code (#2284 review)", () => {
    const twins = [
      { id: "cab-1", code: "FIRSTCAB" },
      { id: "cab-2", code: "SECONDCAB" },
      { id: "cab-3", code: null },
    ];
    expect(equipmentNamedByCode("Яка температура FIRSTCAB?", twins)).toBe("cab-1");
    expect(equipmentNamedByCode("temperature of secondcab now", twins)).toBe("cab-2");
    expect(equipmentNamedByCode("Яка температура вітрини?", twins)).toBeNull();
    expect(equipmentNamedByCode("FIRSTCAB і SECONDCAB", twins)).toBeNull();
    expect(equipmentNamedByCode("FIRSTCABX", twins)).toBeNull();
    expect(equipmentNamedByCode("a.b", [{ id: "x", code: "a.b" }])).toBe("x");
    expect(equipmentNamedByCode("axb", [{ id: "x", code: "a.b" }])).toBeNull();
  });

  it("gives the parser one entry per name with every code (#2284 review)", () => {
    expect(
      parserEquipment([
        { name: "CoolesSlim VCC L1250", code: "FIRSTCAB" },
        { name: "coolesslim vcc l1250", code: "SECONDCAB" },
        { name: "OtherCabinet", code: null },
      ]),
    ).toEqual([
      { name: "CoolesSlim VCC L1250", aliases: ["FIRSTCAB", "SECONDCAB"] },
      { name: "OtherCabinet", aliases: [] },
    ]);
  });

  it("keeps two cabinets named by code apart, even with one name (#2284 review)", () => {
    const twins = [
      { id: "cab-1", name: "SharedCabinet", code: "FIRSTCAB" },
      { id: "cab-2", name: "SharedCabinet", code: "SECONDCAB" },
    ];
    expect(parserEquipmentFor("Яка зараз температура FIRSTCAB і SECONDCAB?", twins)).toEqual([
      { name: "SharedCabinet", aliases: ["FIRSTCAB"] },
      { name: "SharedCabinet", aliases: ["SECONDCAB"] },
    ]);
    expect(parserEquipmentFor("Яка зараз температура FIRSTCAB?", twins)).toEqual([
      { name: "SharedCabinet", aliases: ["FIRSTCAB", "SECONDCAB"] },
    ]);
  });

  it("remembers a cabinet named by code and carries it through follow-ups on the same name (#2284 review)", () => {
    const turn = (at: string, equipmentRef: string | null) => ({ at, plan: { equipmentRef } });
    const named = nextRememberedCabinet(null, {
      explicitId: "cab-1",
      rememberedId: null,
      moved: true,
      turn: turn("t1", "SharedCabinet"),
    });
    expect(named).toEqual({ id: "cab-1", at: "t1", name: "sharedcabinet" });
    // six follow-ups on the same name: the cabinet moves with the newest turn
    let current = named;
    for (const at of ["t2", "t3", "t4", "t5", "t6", "t7"]) {
      current = nextRememberedCabinet(current, {
        explicitId: null,
        rememberedId: "cab-1",
        moved: true,
        turn: turn(at, "SharedCabinet"),
      });
    }
    expect(current).toEqual({ id: "cab-1", at: "t7", name: "sharedcabinet" });
    // another equipment, an unanswered question or a dropped memory do not carry it
    expect(
      nextRememberedCabinet(current, {
        explicitId: null,
        rememberedId: "cab-1",
        moved: true,
        turn: turn("t8", "OtherCabinet"),
      }),
    ).toEqual(current);
    expect(
      nextRememberedCabinet(current, {
        explicitId: null,
        rememberedId: "cab-1",
        moved: false,
        turn: undefined,
      }),
    ).toEqual(current);
    expect(
      nextRememberedCabinet(current, {
        explicitId: null,
        rememberedId: null,
        moved: true,
        turn: turn("t9", "SharedCabinet"),
      }),
    ).toEqual(current);
  });

  it("labels same-named cabinets with their code (#2284 review)", () => {
    const list = [
      { name: "SharedCabinet", code: "FIRSTCAB" },
      { name: "sharedcabinet", code: "SECONDCAB" },
      { name: "OtherCabinet", code: "OC" },
    ];
    expect(equipmentOptionLabel(list[0], list)).toBe("SharedCabinet · FIRSTCAB");
    expect(equipmentOptionLabel(list[1], list)).toBe("sharedcabinet · SECONDCAB");
    expect(equipmentOptionLabel(list[2], list)).toBe("OtherCabinet");
  });
});
