/**
 * #2181 (acceptance A8): the export starts from the period the operator sees on the chart, so the points in the
 * file are the points of the screen. The chart has rolling presets and one fixed window chosen by the operator.
 */
export const ENERGY_EXPORT_SCREEN_PRESETS = ["1h", "6h", "24h", "7d"] as const;

export type EnergyExportScreenPreset = (typeof ENERGY_EXPORT_SCREEN_PRESETS)[number];

export type EnergyExportScreenPeriod =
  | { kind: "preset"; preset: EnergyExportScreenPreset }
  /** ISO-8601 instants of the fixed window shown on the chart. */
  | { kind: "window"; from: string; to: string };

/** The chart period as the starting period of an export, or null when the chart has none the export can take. */
export function energyExportScreenPeriod(
  historyRange: string,
  historyWindow: { from: string; to: string } | null | undefined,
): EnergyExportScreenPeriod | null {
  if (historyRange === "custom") {
    if (!historyWindow) return null;
    const from = Date.parse(historyWindow.from);
    const to = Date.parse(historyWindow.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return null;
    return { kind: "window", from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }
  const preset = ENERGY_EXPORT_SCREEN_PRESETS.find((item) => item === historyRange);
  return preset ? { kind: "preset", preset } : null;
}
