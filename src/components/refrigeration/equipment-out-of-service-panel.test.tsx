import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getRefrigerationEquipment, type RefrigerationEquipment } from "@/data/refrigeration";
import {
  RefrigerationEquipmentRepositoryError,
  type RefrigerationEquipmentRepository,
} from "@/features/refrigeration/equipment-repository";

import { EquipmentOutOfServicePanel } from "./equipment-out-of-service-panel";

const HOUR = 3_600_000;

function cabinet(overrides: Partial<RefrigerationEquipment> = {}): RefrigerationEquipment {
  const equipment = getRefrigerationEquipment("showcase-106-01");
  if (!equipment) throw new Error("Reference refrigeration equipment fixture is missing");
  return { ...equipment, lifecycleStatus: "active", outOfServiceUntil: null, version: 3, ...overrides };
}

function repositoryWith(
  setOutOfService?: RefrigerationEquipmentRepository["setOutOfService"],
  get?: RefrigerationEquipmentRepository["get"],
): RefrigerationEquipmentRepository {
  return {
    list: vi.fn(),
    get: get ?? vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    ...(setOutOfService ? { setOutOfService } : {}),
  } as unknown as RefrigerationEquipmentRepository;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("#2239 «Поза роботою» on the cabinet screen", () => {
  it("shows a viewer nothing while no window is declared", () => {
    const { container } = render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet()}
        repository={repositoryWith(vi.fn())}
        canManage={false}
        onEquipmentChange={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("shows everyone a declared window and what it pauses, without controls for a viewer", () => {
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({ outOfServiceUntil: new Date(Date.now() + 2 * HOUR).toISOString() })}
        repository={repositoryWith(vi.fn())}
        canManage={false}
        onEquipmentChange={vi.fn()}
      />,
    );

    expect(screen.getByTestId("equipment-out-of-service")).toHaveAttribute("data-state", "active");
    const status = screen.getByTestId("equipment-out-of-service-status");
    expect(status).toHaveTextContent(/Поза роботою до (\d{2}\.\d{2}, )?\d{2}:\d{2}\./);
    expect(status).toHaveTextContent("сигнали «Вище межі» й «Нижче межі» цієї вітрини призупинено");
    expect(status).toHaveTextContent("Показання, історія та помилки датчиків і зв’язку видно як завжди");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names the control as unavailable when the server or the repository cannot store the window", () => {
    const { rerender, container } = render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({ outOfServiceUntil: undefined })}
        repository={repositoryWith(vi.fn())}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("equipment-out-of-service-unsupported")).toHaveTextContent(
      "сервер цієї версії його ще не підтримує",
    );
    expect(screen.queryByRole("button")).toBeNull();

    rerender(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet()}
        repository={repositoryWith()}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("equipment-out-of-service-unsupported")).toBeInTheDocument();

    // a viewer is not told about a control they could not use anyway
    rerender(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({ outOfServiceUntil: undefined })}
        repository={repositoryWith(vi.fn())}
        canManage={false}
        onEquipmentChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("declares the window for a chosen duration with the current version", async () => {
    const equipment = cabinet();
    const updated = {
      ...equipment,
      version: 4,
      outOfServiceUntil: new Date(Date.now() + 4 * HOUR).toISOString(),
    };
    const setOutOfService = vi.fn().mockResolvedValue(updated);
    const onEquipmentChange = vi.fn();
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={equipment}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={onEquipmentChange}
      />,
    );

    fireEvent.click(screen.getByTestId("equipment-out-of-service-open"));
    // nothing can be sent before a time is chosen
    expect(screen.getByTestId("equipment-out-of-service-submit")).toBeDisabled();
    const before = Date.now();
    fireEvent.click(screen.getAllByTestId("equipment-out-of-service-preset")[1]);
    expect(screen.getByTestId("equipment-out-of-service-preview")).toHaveTextContent(/Режим діятиме до /);
    fireEvent.click(screen.getByTestId("equipment-out-of-service-submit"));

    await waitFor(() => expect(onEquipmentChange).toHaveBeenCalledWith(updated));
    expect(setOutOfService).toHaveBeenCalledTimes(1);
    const [id, until, version] = setOutOfService.mock.calls[0];
    expect(id).toBe(equipment.id);
    expect(version).toBe(3);
    const sent = Date.parse(until);
    expect(until).toMatch(/Z$/);
    expect(sent).toBeGreaterThanOrEqual(before + 4 * HOUR);
    expect(sent).toBeLessThanOrEqual(Date.now() + 4 * HOUR + 60_000);
    expect(screen.queryByTestId("equipment-out-of-service-form")).toBeNull();
  });

  it("refuses a past time in the form and sends nothing", () => {
    const setOutOfService = vi.fn();
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet()}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("equipment-out-of-service-open"));
    fireEvent.change(screen.getByTestId("equipment-out-of-service-until"), {
      target: { value: "2020-01-01T10:00" },
    });

    expect(screen.getByTestId("equipment-out-of-service-problem")).toHaveTextContent(
      "Час завершення має бути в майбутньому.",
    );
    expect(screen.getByTestId("equipment-out-of-service-submit")).toBeDisabled();
    fireEvent.submit(screen.getByTestId("equipment-out-of-service-form"));
    expect(setOutOfService).not.toHaveBeenCalled();
  });

  it("ends the window early on request", async () => {
    const equipment = cabinet({ outOfServiceUntil: new Date(Date.now() + HOUR).toISOString() });
    const ended = { ...equipment, version: 4, outOfServiceUntil: null };
    const setOutOfService = vi.fn().mockResolvedValue(ended);
    const onEquipmentChange = vi.fn();
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={equipment}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={onEquipmentChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Відновити сигнали зараз" }));

    await waitFor(() => expect(onEquipmentChange).toHaveBeenCalledWith(ended));
    expect(setOutOfService).toHaveBeenCalledWith(equipment.id, null, 3);
  });

  it("explains a version conflict, loads the current record and keeps the form for another attempt", async () => {
    const equipment = cabinet();
    const current = { ...equipment, version: 5, name: "Вітрина (оновлена)" };
    const setOutOfService = vi
      .fn()
      .mockRejectedValue(
        new RefrigerationEquipmentRepositoryError(
          "equipment version conflict: expected 3, actual 5",
          "equipment_version_conflict",
          409,
        ),
      );
    const get = vi.fn().mockResolvedValue(current);
    const onEquipmentChange = vi.fn();
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={equipment}
        repository={repositoryWith(setOutOfService, get)}
        canManage
        onEquipmentChange={onEquipmentChange}
      />,
    );

    fireEvent.click(screen.getByTestId("equipment-out-of-service-open"));
    fireEvent.click(screen.getAllByTestId("equipment-out-of-service-preset")[0]);
    fireEvent.click(screen.getByTestId("equipment-out-of-service-submit"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Паспорт вітрини щойно змінив хтось інший");
    // the server's own English message is never shown to the operator
    expect(alert).not.toHaveTextContent("expected 3");
    await waitFor(() => expect(onEquipmentChange).toHaveBeenCalledWith(current));
    expect(get).toHaveBeenCalledWith(equipment.id);
    expect(screen.getByTestId("equipment-out-of-service-form")).toBeInTheDocument();
  });

  it("names a lost connection and a missing right in operator words", async () => {
    const setOutOfService = vi
      .fn()
      .mockRejectedValueOnce(new RefrigerationEquipmentRepositoryError("fetch failed", "request_failed"))
      .mockRejectedValueOnce(new RefrigerationEquipmentRepositoryError("denied", "permission_denied", 403));
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({ outOfServiceUntil: new Date(Date.now() + HOUR).toISOString() })}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("equipment-out-of-service-end"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Немає з’єднання із сервером");
    fireEvent.click(screen.getByTestId("equipment-out-of-service-end"));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Недостатньо прав"));
    // the window is still shown as declared: nothing changed on the server
    expect(screen.getByTestId("equipment-out-of-service")).toHaveAttribute("data-state", "active");
  });

  it("ends by itself at the deadline, without a reload", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T10:00:00Z"));
    render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({ outOfServiceUntil: "2026-12-10T10:00:05Z" })}
        repository={repositoryWith(vi.fn())}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("equipment-out-of-service")).toHaveAttribute("data-state", "active");

    act(() => {
      vi.advanceTimersByTime(6_000);
    });

    expect(screen.getByTestId("equipment-out-of-service")).toHaveAttribute("data-state", "inactive");
    expect(screen.queryByRole("button", { name: "Відновити сигнали зараз" })).toBeNull();
    expect(screen.getByRole("button", { name: "Увімкнути «Поза роботою»" })).toBeInTheDocument();
  });

  it("offers nothing for retired equipment", () => {
    const { container } = render(
      <EquipmentOutOfServicePanel
        variant="controls"
        equipment={cabinet({
          lifecycleStatus: "retired",
          outOfServiceUntil: new Date(Date.now() + HOUR).toISOString(),
        })}
        repository={repositoryWith(vi.fn())}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("keeps the cabinet screen free unless a window is declared, then shows one compact line", () => {
    const { container, rerender } = render(
      <EquipmentOutOfServicePanel
        variant="banner"
        equipment={cabinet()}
        repository={repositoryWith(vi.fn())}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );
    // no window: nothing above the scheme or the chart, even for a manager
    expect(container).toBeEmptyDOMElement();

    rerender(
      <EquipmentOutOfServicePanel
        variant="banner"
        equipment={cabinet({ outOfServiceUntil: undefined })}
        repository={repositoryWith(vi.fn())}
        canManage
        onEquipmentChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();

    rerender(
      <EquipmentOutOfServicePanel
        variant="banner"
        equipment={cabinet({ outOfServiceUntil: new Date(Date.now() + HOUR).toISOString() })}
        repository={repositoryWith(vi.fn())}
        canManage={false}
        onEquipmentChange={vi.fn()}
      />,
    );
    const banner = screen.getByTestId("equipment-out-of-service-banner");
    expect(banner).toHaveTextContent(/Поза роботою до (\d{2}\.\d{2}, )?\d{2}:\d{2}\./);
    expect(banner).toHaveTextContent(
      "Сигнали «Вище межі» й «Нижче межі» цієї вітрини на «Огляді» призупинено.",
    );
    // a viewer sees the state and no control
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lets a manager end the window from the cabinet screen and hides the line at the deadline", async () => {
    const equipment = cabinet({ outOfServiceUntil: new Date(Date.now() + HOUR).toISOString() });
    const ended = { ...equipment, version: 4, outOfServiceUntil: null };
    const setOutOfService = vi.fn().mockResolvedValue(ended);
    const onEquipmentChange = vi.fn();
    const { container, rerender } = render(
      <EquipmentOutOfServicePanel
        variant="banner"
        equipment={equipment}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={onEquipmentChange}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Відновити сигнали зараз" }));
    await waitFor(() => expect(onEquipmentChange).toHaveBeenCalledWith(ended));
    expect(setOutOfService).toHaveBeenCalledWith(equipment.id, null, 3);

    rerender(
      <EquipmentOutOfServicePanel
        variant="banner"
        equipment={ended}
        repository={repositoryWith(setOutOfService)}
        canManage
        onEquipmentChange={onEquipmentChange}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
