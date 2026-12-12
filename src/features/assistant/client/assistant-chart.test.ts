import { describe, expect, it } from "vitest";

import type { AssistantReply } from "../orchestration/orchestrate";

import { answerChart } from "./assistant-chart";

function reply(overrides: Partial<AssistantReply> = {}): AssistantReply {
  return {
    mode: "answer",
    source: "fast_mode",
    plan: { intent: "chart", metric: "temperature" } as AssistantReply["plan"],
    text: "",
    facts: [],
    explanation: null,
    fallback: null,
    evidence: [
      { tool: "list_equipment", params: {}, result: { items: [] } },
      {
        tool: "get_temperature_statistics",
        params: { equipmentId: "cab-1" },
        result: {
          items: [
            {
              channelId: "rs485:115-1",
              compactLabel: "115-1",
              metric: "temperature",
              unit: "degC",
              nodeId: "edge-01",
              equipmentId: "cab-1",
              series: [
                [1_000, 2.1],
                [2_000, 2.4],
                [3_000, null],
                [4_000, 3.0],
              ],
              provenance: {
                period: { from: "1970-01-01T00:00:00.000Z", to: "1970-01-01T00:01:00.000Z", label: "test" },
              },
            },
            { channelId: "rs485:115-2", compactLabel: "115-2", series: [[1_000, null]], provenance: {} },
          ],
        },
      },
    ],
    conversation: { version: 1, turns: [] },
    ...overrides,
  };
}

describe("assistant answer chart (#2285, AI-08)", () => {
  it("draws the statistics points as historical series, broken where a bucket had no reading", () => {
    const chart = answerChart(reply());
    expect(chart).not.toBeNull();
    expect(chart!.scene.xDomain).toEqual({ fromMs: 0, toMs: 60_000 });
    expect(chart!.title).toBe("Температура");
    expect(chart!.rangeLabel).toBe("test");
    // a series without any valid point is not drawn
    expect(chart!.scene.series).toHaveLength(1);
    const [series] = chart!.scene.series;
    expect(series).toMatchObject({ name: "115-1", freshness: "historical", visible: true });
    expect(series.segments).toHaveLength(2);
    expect(series.segments[0].points.map((point) => point.value)).toEqual([2.1, 2.4]);
    expect(series.segments[1].points.map((point) => point.value)).toEqual([3.0]);
  });

  it("draws nothing for other answers", () => {
    expect(
      answerChart(reply({ plan: { intent: "temperature_statistics" } as AssistantReply["plan"] })),
    ).toBeNull();
    expect(answerChart(reply({ mode: "not_supported" }))).toBeNull();
    expect(answerChart(reply({ evidence: [] }))).toBeNull();
  });

  it("names the chart after what it draws (#2285 review)", () => {
    const pressure = answerChart(
      reply({
        plan: { intent: "chart", metric: null } as AssistantReply["plan"],
        evidence: [
          {
            tool: "get_pressure_statistics",
            params: {},
            result: {
              items: [
                {
                  channelId: "p1",
                  metric: "pressure.suction",
                  series: [[1_000, 1.8]],
                  provenance: {
                    period: { from: "1970-01-01T00:00:00.000Z", to: "1970-01-01T00:01:00.000Z" },
                  },
                },
              ],
            },
          },
        ],
      }),
    );
    expect(pressure?.title).toBe("Тиск");
  });

  it("keeps raw readings of a slow cadence continuous over a short window (#2285 review)", () => {
    // ten minutes, one reading a minute: no reading is a gap
    const points = Array.from(
      { length: 10 },
      (_, index) => [index * 60_000, 4 + index / 10] as [number, number],
    );
    const chart = answerChart(
      reply({
        evidence: [
          {
            tool: "get_temperature_statistics",
            params: {},
            result: {
              items: [
                {
                  channelId: "c1",
                  series: points,
                  provenance: {
                    period: { from: "1970-01-01T00:00:00.000Z", to: "1970-01-01T00:10:00.000Z" },
                  },
                },
              ],
            },
          },
        ],
      }),
    );
    expect(chart?.scene.series[0].segments).toHaveLength(1);
  });

  it("breaks raw readings at an outage, whatever the chart's window (#2285 review)", () => {
    // two clusters of one-second readings, 30 minutes apart, in a 24-hour chart
    const cluster = (startMs: number) =>
      Array.from({ length: 60 }, (_, index) => [startMs + index * 1_000, 4] as [number, number]);
    const chart = answerChart(
      reply({
        evidence: [
          {
            tool: "get_temperature_statistics",
            params: {},
            result: {
              items: [
                {
                  channelId: "c1",
                  seriesMode: "raw",
                  series: [...cluster(0), ...cluster(30 * 60_000)],
                  provenance: {
                    period: { from: "1970-01-01T00:00:00.000Z", to: "1970-01-02T00:00:00.000Z" },
                  },
                },
              ],
            },
          },
        ],
      }),
    );
    expect(chart?.scene.series[0].segments).toHaveLength(2);
  });
});
