import type { AlertSeverity, AlertState } from "./types";

/**
 * #1845 (WP E): one operator wording for alert states and severities on every page (alerts page, Overview
 * alarms, chart event tables). An alert is «тривога», so the states agree with it.
 */
export const ALERT_STATE_LABELS: Readonly<Record<AlertState, string>> = {
  active: "Активна",
  acknowledged: "Підтверджена",
  resolved: "Відновлена",
  closed: "Закрита",
};

export const ALERT_SEVERITY_LABELS: Readonly<Record<AlertSeverity, string>> = {
  information: "Інформація",
  warning: "Попередження",
  alarm: "Аварія",
  critical: "Критична аварія",
  system: "Системна подія",
};

/** A state the API may add later is shown as it is rather than hidden. */
export function alertStateLabel(state: string): string {
  return (ALERT_STATE_LABELS as Readonly<Record<string, string>>)[state] ?? state;
}
