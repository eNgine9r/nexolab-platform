import type {
  EquipmentDiscoveryCandidateLifecycle,
  EquipmentDiscoveryScan,
  EquipmentDiscoveryScanStatus,
} from "./discovery-repository";

/**
 * #2213: the network search panel speaks to the engineer in whole Ukrainian sentences. The names the engineer
 * checks against the network (CIDR, TCP, IP, MAC) stay as they are; internal codes do not reach the screen.
 */
export function scanStatusText(status: EquipmentDiscoveryScanStatus): string {
  if (status === "running") return "Пошук триває";
  if (status === "completed") return "Останній пошук завершено";
  if (status === "cancelled") return "Останній пошук зупинено";
  return "Останній пошук не вдався";
}

export function scanTriggerText(trigger: EquipmentDiscoveryScan["trigger"]): string {
  return trigger === "scheduled" ? "за розкладом" : "вручну";
}

export function candidateLifecycleText(value: EquipmentDiscoveryCandidateLifecycle): string {
  if (value === "new") return "Новий";
  if (value === "reviewed") return "Переглянуто";
  if (value === "matched_existing") return "Зв’язано";
  if (value === "adopted") return "Прийнято до обліку";
  if (value === "ignored") return "Проігноровано";
  return "Зник";
}

/** The only probe the service performs today; an unknown mode is shown as received rather than guessed. */
export function probeModeText(mode: string): string {
  return mode === "tcp-connect-only" ? "лише спроба з’єднання TCP" : mode;
}

/** How often the scheduled search runs, or that it is off. */
export function scanScheduleText(intervalSeconds: number): string {
  return intervalSeconds > 0 ? `кожні ${intervalSeconds} с` : "вимкнено";
}
