import type { LimitRuleInput, SessionBindingOption, SessionStageType } from "@/lib/sessions/types";
import type { SessionWizardStagePlan } from "@/lib/sessions/inputs";

export const WIZARD_STEPS = [
  "Загальна інформація",
  "Об’єкт",
  "Стандарт і метод",
  "Обладнання",
  "Інтервал даних",
  "Допуски",
  "Етапи",
  "Перевірка",
] as const;

export const STAGE_TYPES: SessionStageType[] = [
  "preparation",
  "preconditioning",
  "stabilization",
  "main_test",
  "defrost",
  "recovery",
  "completion",
  "report",
];

export interface SessionWizardForm {
  sessionNumber: string;
  title: string;
  customer: string;
  testObject: string;
  model: string;
  serialNumber: string;
  standard: string;
  method: string;
  operatorId: string;
  engineerId: string;
  samplingSeconds: number;
  temperatureLower: number;
  temperatureUpper: number;
  temperatureHysteresis: number;
  temperatureDurationSeconds: number;
  powerUpper: number;
  selectedTelemetryKeys: string[];
  stages: SessionWizardStagePlan[];
}

const DEFAULT_STAGES: SessionWizardStagePlan[] = [
  {
    sequence_index: 0,
    stage_type: "preparation",
    name: "Підготовка",
    planned_duration_minutes: 30,
  },
  {
    sequence_index: 1,
    stage_type: "preconditioning",
    name: "Попереднє кондиціонування",
    planned_duration_minutes: 60,
  },
  {
    sequence_index: 2,
    stage_type: "stabilization",
    name: "Стабілізація",
    planned_duration_minutes: 120,
  },
  {
    sequence_index: 3,
    stage_type: "main_test",
    name: "Основне випробування",
    planned_duration_minutes: 480,
  },
  {
    sequence_index: 4,
    stage_type: "completion",
    name: "Завершення",
    planned_duration_minutes: 30,
  },
];

/** #1933: the operator defaults to the signed-in user (a display name, then the email); never a placeholder. */
export function createInitialWizardForm(signedInOperator: string | null = null): SessionWizardForm {
  return {
    sessionNumber: `NXL-${new Date().getFullYear()}-${String(Date.now()).slice(-6)}`,
    title: "ISO 23953 — випробування холодильної вітрини",
    customer: "",
    testObject: "Холодильна вітрина",
    model: "",
    serialNumber: "",
    standard: "ISO 23953",
    method: "Temperature performance and energy measurement",
    operatorId: signedInOperator?.trim() ?? "",
    engineerId: "",
    samplingSeconds: 10,
    temperatureLower: -5,
    temperatureUpper: 8,
    temperatureHysteresis: 0.5,
    temperatureDurationSeconds: 60,
    powerUpper: 3500,
    selectedTelemetryKeys: [],
    stages: DEFAULT_STAGES.map((stage) => ({ ...stage })),
  };
}

type WizardMeasurements = readonly Pick<SessionBindingOption, "metric" | "unit">[];

export function isWizardStepValid(
  step: number,
  form: SessionWizardForm,
  bindings?: WizardMeasurements,
): boolean {
  const bounded = (value: string, max: number, required = false) =>
    typeof value === "string" && [...value.trim()].length <= max && (!required || value.trim().length > 0);
  if (step === 0)
    return (
      bounded(form.sessionNumber, 64, true) &&
      bounded(form.title, 256, true) &&
      bounded(form.customer, 256, true) &&
      bounded(form.operatorId, 128, true) &&
      bounded(form.engineerId, 128, true)
    );
  if (step === 1)
    return (
      bounded(form.testObject, 256, true) &&
      bounded(form.model, 128, true) &&
      bounded(form.serialNumber, 128, true)
    );
  if (step === 2) return bounded(form.standard, 256, true) && bounded(form.method, 256, true);
  if (step === 3) return form.selectedTelemetryKeys.length > 0;
  if (step === 4)
    return Number.isFinite(form.samplingSeconds) && form.samplingSeconds >= 1 && form.samplingSeconds <= 3600;
  if (step === 5) {
    const { temperature, power } = bindings ? wizardLimitUnits(bindings) : { temperature: true, power: true };
    return (
      (!temperature ||
        ([
          form.temperatureLower,
          form.temperatureUpper,
          form.temperatureHysteresis,
          form.temperatureDurationSeconds,
        ].every(Number.isFinite) &&
          form.temperatureLower <= form.temperatureUpper &&
          form.temperatureHysteresis >= 0 &&
          form.temperatureDurationSeconds >= 0 &&
          Number.isInteger(form.temperatureDurationSeconds))) &&
      (!power || (Number.isFinite(form.powerUpper) && form.powerUpper > 0))
    );
  }
  if (step === 6)
    return (
      form.stages.length > 0 &&
      new Set(form.stages.map((stage) => stage.sequence_index)).size === form.stages.length &&
      form.stages.every(
        (stage) =>
          bounded(stage.name, 128, true) &&
          STAGE_TYPES.includes(stage.stage_type) &&
          Number.isInteger(stage.sequence_index) &&
          stage.sequence_index >= 0 &&
          Number.isFinite(stage.planned_duration_minutes) &&
          stage.planned_duration_minutes >= 0,
      )
    );
  return true;
}
export function getWizardInvalidStep(form: SessionWizardForm, bindings?: WizardMeasurements): number | null {
  for (let step = 0; step < 7; step++) if (!isWizardStepValid(step, form, bindings)) return step;
  return null;
}
export { isSessionBindingValid as isWizardBindingValid } from "@/lib/sessions/inputs";

/**
 * #1938: the session node is the node of the selected channels (it was always "edge-01"). With channels from
 * several nodes the node with most selected channels is used; ties resolve alphabetically for stability.
 */
export function sessionNodeId(bindings: readonly Pick<SessionBindingOption, "node_id">[]): string | null {
  const counts = new Map<string, number>();
  for (const binding of bindings) counts.set(binding.node_id, (counts.get(binding.node_id) ?? 0) + 1);
  const ranked = [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  return ranked[0]?.[0] ?? null;
}

const TEMPERATURE_METRIC = "temperature.probe";
const POWER_METRIC = "electrical.power.active";

export function wizardLimitUnits(bindings: WizardMeasurements) {
  return {
    temperature: bindings.find((binding) => binding.metric === TEMPERATURE_METRIC)?.unit,
    power: bindings.find((binding) => binding.metric === POWER_METRIC)?.unit,
  };
}

/**
 * #1938: initial limits apply to the selected channels only. A limit without a binding applies to every channel of
 * its metric and unit (the server ignores a free-form "applies_to" list, so the wizard no longer sends one), and a
 * limit is created only for a metric that was actually selected, in the unit of the selected channels.
 */
export function wizardLimitRules(
  form: Pick<
    SessionWizardForm,
    | "temperatureLower"
    | "temperatureUpper"
    | "temperatureHysteresis"
    | "temperatureDurationSeconds"
    | "powerUpper"
  >,
  bindings: WizardMeasurements,
): LimitRuleInput[] {
  const { temperature, power } = wizardLimitUnits(bindings);
  const rules: LimitRuleInput[] = [];
  if (temperature) {
    rules.push({
      metric: TEMPERATURE_METRIC,
      unit: temperature,
      lower_limit: form.temperatureLower,
      upper_limit: form.temperatureUpper,
      hysteresis: form.temperatureHysteresis,
      duration_seconds: form.temperatureDurationSeconds,
    });
  }
  if (power) {
    rules.push({
      metric: POWER_METRIC,
      unit: power,
      upper_limit: form.powerUpper,
      hysteresis: 50,
      duration_seconds: 30,
    });
  }
  return rules;
}
