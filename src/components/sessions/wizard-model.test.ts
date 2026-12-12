import { expect, it } from "vitest";
import {
  createInitialWizardForm,
  getWizardInvalidStep,
  isWizardBindingValid,
  isWizardStepValid,
  sessionNodeId,
  wizardLimitRules,
} from "./wizard-model";
import type { SessionBindingOption } from "@/lib/sessions/types";
function complete() {
  return {
    ...createInitialWizardForm("Оператор А"),
    engineerId: "Інженер Б",
    customer: "Customer",
    model: "Model",
    serialNumber: "Serial",
    selectedTelemetryKeys: ["probe"],
  };
}
it.each([
  { temperatureHysteresis: -1 },
  { temperatureDurationSeconds: -1 },
  { temperatureDurationSeconds: 1.5 },
  { temperatureLower: 10, temperatureUpper: 8 },
  { powerUpper: Infinity },
])("rejects backend-invalid limits before creation: %j", (values) => {
  const form = { ...complete(), ...values };
  expect(isWizardStepValid(5, form)).toBe(false);
  expect(getWizardInvalidStep(form)).toBe(5);
});
it("permits zero hysteresis/duration and the existing valid configuration", () => {
  expect(
    getWizardInvalidStep({ ...complete(), temperatureHysteresis: 0, temperatureDurationSeconds: 0 }),
  ).toBeNull();
});

it("validates only limits for the selected measurements", () => {
  const form = { ...complete(), temperatureLower: 10, powerUpper: -1 };
  const analog = [{ metric: "analog.input", unit: "uA" }];
  expect(getWizardInvalidStep(form, analog)).toBeNull();
  expect(wizardLimitRules(form, analog)).toEqual([]);
  expect(getWizardInvalidStep(form, [{ metric: "temperature.probe", unit: "degC" }])).toBe(5);
  expect(getWizardInvalidStep(form, [{ metric: "electrical.power.active", unit: "W" }])).toBe(5);
  expect(
    getWizardInvalidStep({ ...form, powerUpper: 20 }, [{ metric: "electrical.power.active", unit: "W" }]),
  ).toBeNull();
});
it("uses the existing server text bounds, counting Unicode code points", () => {
  expect(getWizardInvalidStep({ ...complete(), sessionNumber: "x".repeat(65) })).toBe(0);
  expect(getWizardInvalidStep({ ...complete(), sessionNumber: "😀".repeat(64) })).toBeNull();
});
it("rejects nonfinite sampling and invalid stage plans", () => {
  expect(getWizardInvalidStep({ ...complete(), samplingSeconds: NaN })).toBe(4);
  const form = complete();
  form.stages[0]!.planned_duration_minutes = -1;
  expect(getWizardInvalidStep(form)).toBe(6);
});
it("checks the resolved binding payload against existing API bounds", () => {
  const binding: SessionBindingOption = {
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id: "106-03",
    metric: "temperature.probe",
    unit: "degC",
    device_type: "sensor",
    profile_version: "v1",
    register_key: "probe",
    register_address: 1,
  };
  expect(isWizardBindingValid(binding)).toBe(true);
  expect(isWizardBindingValid({ ...binding, channel_id: "x".repeat(129) })).toBe(false);
  expect(isWizardBindingValid({ ...binding, unit: "x".repeat(33) })).toBe(false);
});

it("respects the existing stage-name storage bound", () => {
  const form = complete();
  form.stages[0]!.name = "x".repeat(128);
  expect(getWizardInvalidStep(form)).toBeNull();
  form.stages[0]!.name = "x".repeat(129);
  expect(getWizardInvalidStep(form)).toBe(6);
});

it("#1933 defaults the operator to the signed-in user and requires operator and engineer", () => {
  expect(createInitialWizardForm("Олена Коваль").operatorId).toBe("Олена Коваль");
  expect(createInitialWizardForm().operatorId).toBe("");
  expect(createInitialWizardForm().engineerId).toBe("");
  expect(getWizardInvalidStep({ ...complete(), operatorId: " " })).toBe(0);
  expect(getWizardInvalidStep({ ...complete(), engineerId: "" })).toBe(0);
});

it("uses the node of the selected channels for the session (#1938)", () => {
  expect(sessionNodeId([])).toBeNull();
  expect(sessionNodeId([{ node_id: "edge-02" }, { node_id: "edge-02" }, { node_id: "edge-01" }])).toBe(
    "edge-02",
  );
  expect(sessionNodeId([{ node_id: "edge-03" }, { node_id: "edge-01" }])).toBe("edge-01");
});

it("creates initial limits only for selected metrics, in their unit, without applies_to (#1938)", () => {
  const form = {
    temperatureLower: -5,
    temperatureUpper: 8,
    temperatureHysteresis: 0.5,
    temperatureDurationSeconds: 60,
    powerUpper: 1200,
  };
  expect(wizardLimitRules(form, [{ metric: "temperature.probe", unit: "degC" }])).toEqual([
    {
      metric: "temperature.probe",
      unit: "degC",
      lower_limit: -5,
      upper_limit: 8,
      hysteresis: 0.5,
      duration_seconds: 60,
    },
  ]);
  const both = wizardLimitRules(form, [
    { metric: "electrical.power.active", unit: "W" },
    { metric: "temperature.probe", unit: "degC" },
  ]);
  expect(both.map((rule) => rule.metric)).toEqual(["temperature.probe", "electrical.power.active"]);
  expect(both.every((rule) => rule.payload === undefined)).toBe(true);
  expect(wizardLimitRules(form, [{ metric: "humidity.relative", unit: "%" }])).toEqual([]);
});
