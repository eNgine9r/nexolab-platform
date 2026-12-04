import { describe, expect, it } from "vitest";

import { statisticsRowName } from "./session-statistics-panel";

const binding = {
  node_id: "edge-01",
  equipment_id: "K106",
  channel_id: "106-03",
  metric: "temperature.probe",
};
const row = { equipment_id: "K106", channel_id: "106-03", metric: "temperature.probe" };

describe("#1852 session statistics rows use the operator's names", () => {
  it("resolves the user's name through the session's own binding", () => {
    const name = statisticsRowName(row, [binding], { userNames: { "edge-01/106-03": "Верхня полиця" } });
    expect(name.name).toBe("Верхня полиця");
    expect(name.technical).toBe("K106 · 106-03 · temperature.probe");
  });

  it("falls back to the short automatic name, never the channel ID", () => {
    const name = statisticsRowName(row, [], {});
    expect(name.name).toBe("Датчик 3");
    expect(name.name).not.toContain("106-03");
  });
});
