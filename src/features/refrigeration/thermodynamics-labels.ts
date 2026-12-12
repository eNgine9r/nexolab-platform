import type { DerivedThermodynamicMetric } from "./thermodynamics-repository";

/** Names and plain reasons of the derived thermodynamic values, shared by the cabinet screen and the assistant. */
export const DERIVED_METRIC_LABELS: Record<DerivedThermodynamicMetric, string> = {
  "refrigeration.temperature.evaporation_saturation": "Температура кипіння",
  "refrigeration.temperature.condensation_saturation": "Температура конденсації",
  "refrigeration.superheat": "Перегрів",
  "refrigeration.subcooling": "Переохолодження",
};

const REASON_TEXT: Record<string, string> = {
  circuit_lifecycle_unresolved: "Стан контуру не визначено.",
  circuit_not_active: "Контур не активний для розрахунку.",
  circuit_configuration_unresolved: "Конфігурація контуру не визначена.",
  calculation_policy_unresolved: "Політика розрахунку не визначена.",
  property_provider_profile_unresolved: "Профіль властивостей холодоагенту не визначено.",
  property_provider_unavailable: "Локальний модуль властивостей недоступний.",
  binding_unresolved: "Не вистачає прив’язки вимірювального сигналу.",
  acquisition_source_unresolved: "Джерело вимірювання не підтверджено.",
  raw_sample_unavailable: "Немає придатного вимірювання для цього часу.",
  instrument_version_unresolved: "Версію вимірювального приладу не визначено.",
};

/** Why a derived value is unavailable, in the words of the cabinet screen. */
export function derivedReasonText(code: string | undefined): string {
  return (code && REASON_TEXT[code]) || "Дані не пройшли перевірку якості або повноти.";
}
