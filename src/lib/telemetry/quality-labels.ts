/**
 * #2023/#2031, #1845 (WP E): the measurement quality under a value, in operator words. Quality only — it never
 * claims that a value is current; freshness is shown separately (connection status, «Застаріло»).
 */
export function measurementQualityLabel(quality: string): string {
  if (quality === "valid") return "Коректне вимірювання";
  if (quality === "communication_error") return "Немає зв’язку";
  if (quality === "sensor_error") return "Помилка датчика";
  return "Немає даних";
}
