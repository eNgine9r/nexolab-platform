import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EnergyExportDialog } from "./energy-export-dialog";
import type { EnergyExportController } from "@/features/energy/use-energy-export";
import type { EnergyExportJob } from "@/features/energy/energy-export-client";

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-01T09:00:00Z"));
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  for (const [name, descriptor] of [
    ["showModal", originalShowModal],
    ["close", originalClose],
  ] as const) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor);
    else Reflect.deleteProperty(HTMLDialogElement.prototype, name);
  }
});
function model(): EnergyExportController {
  return {
    catalog: {
      retention_days: 365,
      items: [
        {
          node_id: "edge-01",
          equipment_id: "LE01MP-200",
          channel_id: "200-voltage",
          metric: "electrical.voltage",
          unit: "V",
          equipment_name: "Випробування W1",
          meter_label: "W1",
          parameter_name: "Напруга",
        },
        {
          node_id: "edge-01",
          equipment_id: "SDM120M-1",
          channel_id: "1-voltage",
          metric: "electrical.voltage",
          unit: "V",
          equipment_name: "Випробування SDM",
          meter_label: "SDM120M",
          parameter_name: "Напруга",
        },
      ],
    },
    catalogStatus: "ready",
    job: null,
    busy: false,
    error: null,
    refreshCatalog: vi.fn().mockResolvedValue(undefined),
    preview: vi.fn().mockResolvedValue(true),
    confirm: vi.fn().mockResolvedValue(true),
    cancel: vi.fn().mockResolvedValue(true),
    reset: vi.fn().mockResolvedValue(true),
    refreshJob: vi.fn().mockResolvedValue(true),
    download: vi.fn().mockResolvedValue(true),
  };
}
const defaults = [{ unitId: 200, metric: "electrical.voltage" as const }];
function custom(from: string, to: string) {
  fireEvent.click(screen.getByRole("button", { name: "Власний період" }));
  fireEvent.change(screen.getByLabelText("Початок · Europe/Kyiv"), { target: { value: from } });
  fireEvent.change(screen.getByLabelText("Завершення · Europe/Kyiv"), { target: { value: to } });
}
describe("Energy export dialog", () => {
  it("captions series with screen units and says how units are written in the file (#2135)", () => {
    const controller = model();
    const base = controller.catalog!.items[0];
    controller.catalog!.items.push({
      ...base,
      channel_id: "200-power-factor",
      metric: "electrical.power_factor",
      parameter_name: "Коефіцієнт потужності",
      unit: "ratio",
    });
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);

    expect(screen.getAllByText(/^Напруга, В/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Напруга · V/)).not.toBeInTheDocument();
    // the power factor has no unit; the old «PF» code is gone
    expect(screen.getByText(/^Коефіцієнт потужності/)).not.toHaveTextContent(/PF|ratio/);
    expect(screen.getByTestId("energy-export-units-note")).toHaveTextContent("W, kWh, V, A, Hz");
  });

  it("#2181 starts a new export from the rolling period of the chart and asks for exactly that period", async () => {
    const controller = model();
    render(
      <EnergyExportDialog
        model={controller}
        defaults={defaults}
        screenPeriod={{ kind: "preset", preset: "24h" }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "24 години" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "1 година" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("energy-export-screen-period")).toHaveTextContent(
      "Період як на графіку на екрані.",
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    const options = vi.mocked(controller.preview).mock.calls[0][0];
    // the clock of this test stands at 2026-11-01 09:00:00 UTC
    expect(options.from).toBe("2026-10-31T09:00:00.000Z");
    expect(options.to).toBe("2026-11-01T09:00:00.000Z");
  });

  it("#2181 starts from the fixed window of the chart to the second and offers it again after a change", async () => {
    const controller = model();
    render(
      <EnergyExportDialog
        model={controller}
        defaults={defaults}
        screenPeriod={{ kind: "window", from: "2026-10-30T10:15:20.700Z", to: "2026-10-30T12:15:20.300Z" }}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Власний період" })).toHaveAttribute("aria-pressed", "true");
    // Europe/Kyiv is UTC+2 on that day
    expect(screen.getByLabelText("Початок · Europe/Kyiv")).toHaveValue("2026-10-30T12:15:20");
    expect(screen.getByLabelText("Завершення · Europe/Kyiv")).toHaveValue("2026-10-30T14:15:20");
    const note = screen.getByTestId("energy-export-screen-period");
    expect(note).toHaveTextContent("Період як на графіку на екрані.");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    const options = vi.mocked(controller.preview).mock.calls[0][0];
    expect(options.from).toBe("2026-10-30T10:15:20.000Z");
    expect(options.to).toBe("2026-10-30T12:15:20.000Z");

    // another period: the note gives way to an offer to take the chart period again
    fireEvent.click(screen.getByRole("button", { name: "1 година" }));
    expect(note).not.toHaveTextContent("Період як на графіку");
    fireEvent.click(screen.getByRole("button", { name: "Узяти період із графіка" }));
    expect(screen.getByRole("button", { name: "Власний період" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Початок · Europe/Kyiv")).toHaveValue("2026-10-30T12:15:20");
    expect(note).toHaveTextContent("Період як на графіку на екрані.");
  });

  it("#2181 opens with one hour and without a note when the screen gives no period", () => {
    render(<EnergyExportDialog model={model()} defaults={defaults} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "1 година" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByTestId("energy-export-screen-period")).not.toBeInTheDocument();
  });

  it("keeps scoped meters and legacy history separate in the export selection", async () => {
    const controller = model();
    const base = controller.catalog!.items[1];
    const ids = ["SDM120M:commissioning-0123456789abcdef:1", "SDM120M:commissioning-fedcba9876543210:1"];
    controller.catalog!.items.push(
      ...ids.map((id) => ({
        ...base,
        equipment_id: id,
        equipment_name: id,
        meter_label: id,
      })),
    );
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Вибрати всі доступні лічильники" }));
    fireEvent.change(screen.getByLabelText("Формат"), { target: { value: "csv" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    const series = vi.mocked(controller.preview).mock.calls[0][0].series;
    expect(series.map((item) => item.equipment_id)).toEqual(expect.arrayContaining([...ids, "SDM120M-1"]));
    expect(new Set(series.map((item) => JSON.stringify([item.node_id, item.equipment_id]))).size).toBe(4);
  });
  it("preselects the exact scoped graph identity instead of the legacy Unit 1 meter", async () => {
    const controller = model();
    const id = "SDM120M:commissioning-0123456789abcdef:1";
    controller.catalog!.items.push({ ...controller.catalog!.items[1], equipment_id: id, meter_label: id });
    render(
      <EnergyExportDialog
        model={controller}
        defaults={[{ unitId: 1, meterKey: JSON.stringify(["edge-01", id]), metric: "electrical.voltage" }]}
        onClose={vi.fn()}
      />,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    expect(vi.mocked(controller.preview).mock.calls[0][0].series.map((item) => item.equipment_id)).toEqual([
      id,
    ]);
  });
  it("does not preselect the same legacy meter ID from a different node", async () => {
    const controller = model();
    controller.catalog!.items.push({
      ...controller.catalog!.items[0],
      node_id: "edge-other",
      equipment_name: "Other node W1",
    });
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    expect(vi.mocked(controller.preview).mock.calls[0][0].series.map((item) => item.node_id)).toEqual([
      "edge-01",
    ]);
  });
  it("selects graph parameters, all meters, exact custom Kyiv times and supported formats", async () => {
    const controller = model();
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);
    expect(screen.getByRole("option", { name: /10 секунд/ })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Вибрати всі доступні лічильники" }));
    custom("2026-10-13T10:00", "2026-10-13T11:00");
    fireEvent.change(screen.getByLabelText("Формат"), { target: { value: "csv" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    expect(controller.preview).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "2026-10-13T07:00:00.000Z",
        to: "2026-10-13T08:00:00.000Z",
        format: "csv",
        step_seconds: 0,
      }),
    );
    expect(vi.mocked(controller.preview).mock.calls[0][0].series).toHaveLength(2);
  });
  it("rejects spring gaps and requires an autumn offset before preview", async () => {
    const controller = model();
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);
    custom("2026-03-29T03:30", "2026-03-29T04:30");
    expect(screen.getByText(/Цей час не існує/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Попередній перегляд" })).toBeDisabled();
    custom("2026-10-25T03:30", "2026-10-25T04:30");
    expect(screen.getByRole("button", { name: "Попередній перегляд" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Початок · Europe/Kyiv · входження часу"), {
      target: { value: "2026-10-25T01:30:00.000Z" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Попередній перегляд" })));
    expect(controller.preview).toHaveBeenCalledWith(
      expect.objectContaining({ from: "2026-10-25T01:30:00.000Z", to: "2026-10-25T02:30:00.000Z" }),
    );
  });
  it("invalidates prepared counts when step or format changes", () => {
    const controller = model();
    const selected = controller.catalog!.items[0];
    controller.job = {
      job_id: "a".repeat(32),
      status: "preview_ready",
      phase: "preview",
      created_at: "2026-10-13T09:00:00Z",
      expires_at: "2026-10-13T10:00:00Z",
      options: {
        series: [selected],
        from: "2026-07-23T09:00:00Z",
        to: "2026-07-23T10:00:00Z",
        step_seconds: 0,
        statistics: ["avg"],
        format: "xlsx",
      },
      progress: { processed: 3, total: 3, unit: "source_events" },
      preview: {
        source_events: 3,
        output_rows: 3,
        estimated_bytes: 4000,
        available_steps: [0, 60, 300],
        actual_first_utc: "2026-07-23T09:00:00Z",
        actual_last_utc: "2026-07-23T09:01:00Z",
        snapshot_at: "2026-10-13T09:00:00Z",
        retention_days: 365,
        warnings: [],
      },
      artifact: null,
      error: null,
    } satisfies EnergyExportJob;
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Сформувати XLSX" })).toBeVisible();
    fireEvent.change(screen.getByLabelText("Крок даних у файлі"), { target: { value: "60" } });
    expect(screen.queryByRole("button", { name: "Сформувати XLSX" })).not.toBeInTheDocument();
    expect(screen.getByText(/Налаштування змінено/)).toBeVisible();
    expect(controller.confirm).not.toHaveBeenCalled();
  });

  function previewJob(
    controller: ReturnType<typeof model>,
    period: { from: string; to: string },
    measured: { first: string | null; last: string | null; events: number },
  ): EnergyExportJob {
    return {
      job_id: "b".repeat(32),
      status: "preview_ready",
      phase: "preview",
      created_at: "2026-12-05T09:00:00Z",
      expires_at: "2026-12-05T10:00:00Z",
      options: {
        series: [controller.catalog!.items[0]],
        ...period,
        step_seconds: 0,
        statistics: ["avg"],
        format: "csv",
      },
      progress: { processed: measured.events, total: measured.events, unit: "source_events" },
      preview: {
        source_events: measured.events,
        output_rows: measured.events,
        estimated_bytes: 4000,
        available_steps: [0, 60, 300],
        actual_first_utc: measured.first,
        actual_last_utc: measured.last,
        snapshot_at: "2026-12-05T09:00:00Z",
        retention_days: 365,
        warnings: [],
      },
      artifact: null,
      error: null,
    };
  }

  it("acceptance A8 (#2154): names the part of the period that has no measurements before the file is made", () => {
    const controller = model();
    controller.job = previewJob(
      controller,
      { from: "2026-11-01T00:00:00Z", to: "2026-11-30T00:00:00Z" },
      { first: "2026-11-12T06:15:00Z", last: "2026-11-20T10:00:00Z", events: 1200 },
    );
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);

    const coverage = screen.getByTestId("energy-export-coverage");
    expect(coverage).toHaveAttribute("data-complete", "false");
    expect(coverage).toHaveTextContent(
      "Перше вимірювання у періоді — 2026-11-12 08:15:00 GMT+02:00, останнє — 2026-11-20 12:00:00 GMT+02:00.",
    );
    expect(coverage).toHaveTextContent("Період заповнений не повністю.");
    expect(coverage).toHaveTextContent(
      "Немає вимірювань на початку: з 2026-11-01 02:00:00 GMT+02:00 до 2026-11-12 08:15:00 GMT+02:00.",
    );
    expect(coverage).toHaveTextContent(
      "Немає вимірювань наприкінці: з 2026-11-20 12:00:00 GMT+02:00 до 2026-11-30 02:00:00 GMT+02:00.",
    );
    expect(coverage).toHaveTextContent("У файлі будуть лише наявні вимірювання.");
  });

  it("acceptance A8 (#2154): a covered period shows only its first and last measurement", () => {
    const controller = model();
    controller.job = previewJob(
      controller,
      { from: "2026-11-01T00:00:00Z", to: "2026-11-30T00:00:00Z" },
      { first: "2026-11-01T00:00:40Z", last: "2026-11-29T23:59:10Z", events: 40000 },
    );
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);

    const coverage = screen.getByTestId("energy-export-coverage");
    expect(coverage).toHaveAttribute("data-complete", "true");
    expect(coverage).toHaveTextContent("Перше вимірювання у періоді — 2026-11-01 02:00:40 GMT+02:00");
    expect(coverage).not.toHaveTextContent("заповнений не повністю");
  });

  it("acceptance A8 (#2154): an empty period keeps its own message and shows no coverage line", () => {
    const controller = model();
    controller.job = previewJob(
      controller,
      { from: "2026-11-01T00:00:00Z", to: "2026-11-30T00:00:00Z" },
      { first: null, last: null, events: 0 },
    );
    render(<EnergyExportDialog model={controller} defaults={defaults} onClose={vi.fn()} />);

    expect(screen.getByText("У вибраному періоді даних немає. Змініть період або обладнання.")).toBeVisible();
    expect(screen.queryByTestId("energy-export-coverage")).not.toBeInTheDocument();
  });
});
