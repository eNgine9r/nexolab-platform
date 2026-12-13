import { describe, expect, it } from "vitest";

import { catalogReturnHref, readSchemeNavigation, schemeEntryHref } from "./scheme-navigation";

describe("catalog scheme navigation", () => {
  it("preserves a local catalog filter context and encodes the exact equipment target", () => {
    const returnTo = "/equipment-layouts?q=Test+106&zone=A&layout=draft-only";
    const href = schemeEntryHref("equipment/106", returnTo, true);
    const url = new URL(href, "http://nexolab.invalid");
    expect(url.pathname).toBe("/refrigeration/equipment%2F106");
    expect(readSchemeNavigation(Object.fromEntries(url.searchParams))).toEqual({
      schemeEntry: true,
      editRequested: true,
      returnHref: returnTo,
      addSensors: false,
      connectController: false,
      graphsEntry: false,
      overviewReturn: false,
    });
  });

  it.each(
    [
      "https://outside.example/equipment-layouts",
      "//outside.example/equipment-layouts",
      "/\\outside.example/equipment-layouts",
      "javascript:alert(1)",
      "/reports",
      "/equipment-layouts/other",
      "/equipment-layouts#other",
      "/equipment-layouts\n",
      ["/equipment-layouts"],
      undefined,
    ].map((value) => ({ value })),
  )("rejects unsupported or ambiguous return destinations: $value", ({ value }) => {
    expect(catalogReturnHref(value)).toBeNull();
  });

  it("does not treat an edit flag or repeated tab as a Scheme entry", () => {
    expect(readSchemeNavigation({ mode: "edit", tab: ["scheme", "graphs"] })).toEqual({
      schemeEntry: false,
      editRequested: false,
      returnHref: null,
      addSensors: false,
      connectController: false,
      graphsEntry: false,
      overviewReturn: false,
    });
    expect(readSchemeNavigation({ mode: "edit" }).editRequested).toBe(false);
    // #2036: right after creating a cabinet, Огляд opens with «Додати датчики» open; never together with Схема
    expect(readSchemeNavigation({ add: "sensors" }).addSensors).toBe(true);
    expect(readSchemeNavigation({ add: "sensors", tab: "scheme" }).addSensors).toBe(false);
    expect(readSchemeNavigation({ add: ["sensors", "x"] }).addSensors).toBe(false);
    expect(readSchemeNavigation({ connect: "controller" }).connectController).toBe(true);
    expect(readSchemeNavigation({ connect: "controller", tab: "scheme" }).connectController).toBe(false);
    // #2113: a row of the Overview opens Графіки and remembers where the operator came from
    expect(
      readSchemeNavigation({ tab: "graphs", returnTo: "/", range: "24h", compare: "a|b" }),
    ).toMatchObject({
      schemeEntry: false,
      graphsEntry: true,
      overviewReturn: true,
      returnHref: null,
    });
    expect(readSchemeNavigation({ returnTo: "//outside.example" }).overviewReturn).toBe(false);
    expect(readSchemeNavigation({ returnTo: ["/", "/x"] }).overviewReturn).toBe(false);
    expect(schemeEntryHref("equipment-1", "//outside.example", false)).toContain(
      "returnTo=%2Fequipment-layouts",
    );
  });
});
