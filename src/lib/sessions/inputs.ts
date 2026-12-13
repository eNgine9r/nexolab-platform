import type {
  AnalogInputMode,
  LimitRuleInput,
  SessionCommandInput,
  SessionStageType,
  TelemetryQuality,
} from "./types";

export interface SessionBindingInput extends SessionCommandInput {
  node_id: string;
  equipment_id: string;
  channel_id: string;
  metric: string;
  unit: string;
  analog_mode?: AnalogInputMode;
  binding_metadata?: Record<string, unknown>;
}

const ANALOG_NATIVE_UNITS = ["mV", "mV", "uA", "uA", "count"] as const;

/** Check the wire identity before indexing an option or replaying a frozen selection. */
export function isSessionBindingValid(
  binding: Pick<
    SessionBindingInput,
    "node_id" | "equipment_id" | "channel_id" | "metric" | "unit" | "analog_mode"
  >,
): boolean {
  const bounded = (value: string, max: number) =>
    typeof value === "string" && value.length > 0 && value === value.trim() && [...value].length <= max;
  const mode = binding.analog_mode;
  return (
    [binding.node_id, binding.equipment_id, binding.channel_id, binding.metric].every((value) =>
      bounded(value, 128),
    ) &&
    bounded(binding.unit, 32) &&
    (binding.metric === "analog.input"
      ? mode !== undefined && Number.isInteger(mode) && ANALOG_NATIVE_UNITS[mode] === binding.unit
      : mode === undefined)
  );
}

export interface ProductionBindingsInput extends SessionCommandInput {
  binding_metadata?: Record<string, unknown>;
}

export interface LimitSetInput extends SessionCommandInput {
  limits: LimitRuleInput[];
}

export interface StageAdvanceInput extends SessionCommandInput {
  sequence_index: number;
  stage_type: SessionStageType;
  name: string;
  description?: string | null;
  planned_duration_seconds?: number | null;
}

export interface SessionNoteInput extends SessionCommandInput {
  stage_id?: string | null;
  body: string;
}

export interface SessionTelemetryQuery {
  stage_id?: string;
  node_id?: string;
  equipment_id?: string;
  channel_id?: string;
  metric?: string;
  quality?: TelemetryQuality;
  alarm?: string;
  limit?: number;
  offset?: number;
}

export interface SessionHistoryQuery extends SessionTelemetryQuery {
  from: string | Date;
  to: string | Date;
}

export interface SessionWizardStagePlan {
  sequence_index: number;
  stage_type: SessionStageType;
  name: string;
  planned_duration_minutes: number;
}
