import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type {
  CommissioningRepository,
  CommissioningSession,
  CommissioningSessionWrite,
  SupportedDeviceProfile,
} from "@/features/equipment/commissioning-repository";
import type { RefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";
import { QuickDeviceSetup } from "./quick-device-setup";

const profile = {
  id: "dixell-xjp60d",
  version: "v1",
  displayName: "Dixell XJP60D",
  deviceClass: "temperature-controller",
  manufacturer: "Dixell",
  models: ["XJP60D"],
  activationSupported: true,
} as SupportedDeviceProfile;
const draft = {
  deviceClass: profile.deviceClass,
  manufacturer: "Dixell",
  model: "XJP60D",
  profileId: profile.id,
  nodeId: "edge-01",
  busId: "rs485-main",
  stableTransportIdentifier: "/dev/serial/by-id/usb-test",
  unitId: 7,
  ipAddress: null,
  targetEquipmentKey: null,
};
const ready = {
  ...draft,
  id: "session-1",
  version: 1,
  targetEquipmentKey: "equipment-1",
  lifecycle: "ready_for_preflight",
} as CommissioningSession;

function setup(passed = true) {
  const create = vi.fn().mockResolvedValue({ id: "equipment-1" });
  const runPreflight = vi.fn().mockResolvedValue({ result: passed ? "passed" : "failed" });
  const runActivation = vi.fn().mockResolvedValue({ state: "active" });
  const repository = {
    createSession: vi.fn().mockResolvedValue(ready),
    runPreflight,
    runActivation,
    getSession: vi
      .fn()
      .mockResolvedValueOnce({ ...ready, version: 2, lifecycle: passed ? "verified" : "ready_for_preflight" })
      .mockResolvedValue({ ...ready, version: 3, lifecycle: "active" }),
  } as unknown as CommissioningRepository;
  const props = {
    repository,
    equipmentRepository: { create } as unknown as RefrigerationEquipmentRepository,
    profiles: [profile],
    inventory: {
      schemaVersion: 1 as const,
      nodeId: "edge-01",
      connections: [
        {
          busId: draft.busId,
          stableTransportIdentifier: draft.stableTransportIdentifier,
          ownership: "production_bus" as const,
          present: true,
          availableForPreflight: true,
          serial: null,
        },
      ],
    },
    inventoryError: null,
    equipment: [],
    draft,
    onDraft: vi.fn(),
    onInventory: vi.fn(),
    onSaved: vi.fn(),
    onAdvanced: vi.fn(),
    canManage: true,
  };
  const view = render(<QuickDeviceSetup {...props} />);
  return { create, repository, runPreflight, runActivation, props, ...view };
}

describe("quick device setup", () => {
  it("adds a named standalone instrument without creating a refrigeration passport", async () => {
    const { create, repository } = setup();
    create.mockRejectedValue(new Error("Refrigeration service must not be needed"));
    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "Dixell 2 — стенд" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    expect(await screen.findByText("Прилад додано. Моніторинг увімкнено.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Відкрити прилади" })).toHaveAttribute(
      "href",
      "/equipment?section=connections",
    );
    expect(create).not.toHaveBeenCalled();
    expect(repository.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ displayName: "Dixell 2 — стенд", targetEquipmentKey: null }),
      expect.any(String),
    );
    expect(screen.queryByText("Прив’язати до наявного обладнання")).not.toBeInTheDocument();
  });

  it("scans a configured adapter in auto mode and keeps the full result list when selecting a device", async () => {
    const { props, rerender } = setup();
    const searchAddress = vi.fn().mockImplementation(async ({ unitId }) => ({
      state: "completed",
      candidates: [3, 7].includes(unitId) ? [unitId] : [],
      exceptionAddresses: [],
      errorCode: null,
    }));
    const scanRepository = { ...props.repository, searchAddress };
    function Harness() {
      const [current, setCurrent] = useState<CommissioningSessionWrite>({
        ...draft,
        profileId: null as string | null,
        unitId: null as number | null,
      });
      return (
        <QuickDeviceSetup
          {...props}
          repository={scanRepository}
          profiles={[{ ...profile, version: "dixell-xjp60d-fc03-v1" }]}
          inventory={{
            ...props.inventory,
            connections: [{ ...props.inventory.connections[0], availableForReadSearch: true }],
          }}
          draft={current}
          onDraft={setCurrent}
        />
      );
    }
    rerender(<Harness />);
    expect(screen.getByLabelText("Модель приладу")).toHaveValue("");
    expect(
      screen.queryByText(/Автоматичний пошук для цього підключення недоступний/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Знайти прилади" }));
    await screen.findByText(/Пошук завершено/);
    expect(searchAddress).toHaveBeenCalledTimes(247);
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 2");
    fireEvent.click(screen.getByRole("button", { name: "Вибрати адресу 7" }));
    expect(screen.getByLabelText("Адреса приладу")).toHaveValue(7);
    expect(screen.getByRole("status")).toHaveTextContent("Знайдено адрес із приладами: 2");
  });

  it("saves the entered name and checks/activates with a single Add action", async () => {
    const { create, runPreflight, runActivation } = setup();
    expect(screen.getByLabelText("Назва приладу")).toHaveValue("Dixell XJP60D · 7");
    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "Dixell — стенд" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    expect(await screen.findByText("Прилад додано. Моніторинг увімкнено.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    expect(runPreflight).toHaveBeenCalledTimes(1);
    expect(runActivation).toHaveBeenCalledTimes(1);
  });

  it("keeps a failed read honest and reuses the saved records on retry", async () => {
    const { create, repository, runActivation } = setup(false);
    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "Тестовий контролер" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("не відповідає");
    expect(runActivation).not.toHaveBeenCalled();
    expect(screen.queryByText("Прилад додано. Моніторинг увімкнено.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Повторити перевірку" }));
    await waitFor(() => expect(repository.runPreflight).toHaveBeenCalledTimes(2));
    expect(create).not.toHaveBeenCalled();
    expect(repository.createSession).toHaveBeenCalledTimes(1);
  });

  it("acceptance A9: a failed save keeps the input, the retry cannot create a second record, readings open", async () => {
    const { repository, runPreflight } = setup();
    const createSession = vi.mocked(repository.createSession);
    createSession.mockReset();
    createSession
      .mockRejectedValueOnce(new Error("Сервер не відповів. Прилад не збережено."))
      .mockResolvedValue(ready);
    const name = screen.getByLabelText("Назва приладу");
    fireEvent.change(name, { target: { value: "Dixell у коридорі" } });
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));

    // the reason is shown; nothing pretends the instrument was added
    expect(await screen.findByRole("alert")).toHaveTextContent("Прилад не збережено");
    expect(runPreflight).not.toHaveBeenCalled();
    expect(screen.queryByText("Прилад додано. Моніторинг увімкнено.")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Показати показники" })).not.toBeInTheDocument();
    // the operator's input is kept and can be corrected
    expect(name).toHaveValue("Dixell у коридорі");
    expect(name).toBeEnabled();
    expect(screen.getByLabelText("Адреса приладу")).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    await screen.findByText("Прилад додано. Моніторинг увімкнено.");

    // the retry repeats the same request under the same idempotency key, so the server keeps one record
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createSession.mock.calls[1][1]).toBe(createSession.mock.calls[0][1]);
    expect(createSession.mock.calls[1][0]).toEqual(
      expect.objectContaining({ displayName: "Dixell у коридорі" }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // one action from the result to the readings of this instrument
    expect(screen.getByRole("link", { name: "Показати показники" })).toHaveAttribute(
      "href",
      expect.stringContaining("/live"),
    );
  });

  it("#1923 lets the operator correct the address after a failed check and updates the same record", async () => {
    const { props, repository } = setup(false);
    const updateSession = vi.fn().mockResolvedValue({ ...ready, version: 3, unitId: 9 });
    const correctable = { ...props.repository, updateSession } as unknown as CommissioningRepository;
    function Harness() {
      const [current, setCurrent] = useState<CommissioningSessionWrite>(draft);
      return <QuickDeviceSetup {...props} repository={correctable} draft={current} onDraft={setCurrent} />;
    }
    props.repository = correctable;
    const view = render(<Harness />);
    const scoped = within(view.container);
    fireEvent.click(scoped.getByRole("button", { name: "Додати прилад" }));
    expect(await scoped.findByRole("alert")).toHaveTextContent("не відповідає");
    expect(scoped.getByRole("button", { name: "Почати новий прилад" })).toBeInTheDocument();
    const address = scoped.getByLabelText("Адреса приладу");
    expect(address).toBeEnabled();
    fireEvent.change(address, { target: { value: "9" } });
    fireEvent.click(scoped.getByRole("button", { name: "Зберегти зміни й перевірити" }));
    await waitFor(() =>
      expect(updateSession).toHaveBeenCalledWith("session-1", expect.objectContaining({ unitId: 9 }), 2),
    );
    expect(repository.createSession).toHaveBeenCalledTimes(1);
  });

  it("#1923 asks before «Почати новий прилад» drops unsaved corrections, and clears the form before the owner resets", async () => {
    const { props, rerender } = setup(false);
    const onNew = vi.fn();
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("не відповідає");
    // the owner of the draft reports operator input that is not on the server
    rerender(<QuickDeviceSetup {...props} onNew={onNew} hasUnsavedInput />);
    props.onDraft.mockClear();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    fireEvent.click(screen.getByRole("button", { name: "Почати новий прилад" }));
    expect(confirm).toHaveBeenCalledWith(
      "Почати новий прилад? Незбережені зміни цього приладу буде відкинуто.",
    );
    // refused: the failed record and its message stay, nothing is cleared
    expect(onNew).not.toHaveBeenCalled();
    expect(props.onDraft).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("не відповідає");

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Почати новий прилад" }));
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(props.onDraft).toHaveBeenCalledWith(expect.objectContaining({ unitId: null, displayName: null }));
    // the cleared fields go out first, so the owner's reset is the last word and an empty form is not «unsaved»
    expect(props.onDraft.mock.invocationCallOrder[0]).toBeLessThan(onNew.mock.invocationCallOrder[0]);
    confirm.mockRestore();
  });

  it("#1923 reports typing a name to the owner of the draft", () => {
    const { props, rerender } = setup();
    const onEdited = vi.fn();
    rerender(<QuickDeviceSetup {...props} onEdited={onEdited} />);
    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "Dixell 2" } });
    expect(onEdited).toHaveBeenCalledTimes(1);
  });

  it("#2190 says what is still missing while «Додати прилад» is not available", () => {
    const { props, rerender } = setup();
    // everything is filled in: no hint, the button is available
    expect(screen.queryByTestId("quick-add-missing")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Додати прилад" })).toBeEnabled();

    rerender(
      <QuickDeviceSetup
        {...props}
        draft={{ ...draft, profileId: null, busId: null, stableTransportIdentifier: null, unitId: null }}
      />,
    );
    const add = screen.getByRole("button", { name: "Додати прилад" });
    expect(add).toBeDisabled();
    const hint = screen.getByTestId("quick-add-missing");
    expect(hint).toHaveTextContent(
      "Щоб додати прилад: оберіть модель приладу; оберіть адаптер USB–RS485; знайдіть прилад або введіть його адресу.",
    );
    // the name fills itself from the model and the address, so it is not asked for yet
    expect(hint).not.toHaveTextContent("назву");
    expect(add).toHaveAccessibleDescription(/оберіть модель приладу/);

    // the operator cleared the name of a complete form
    rerender(<QuickDeviceSetup {...props} />);
    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "  " } });
    expect(screen.getByTestId("quick-add-missing")).toHaveTextContent(
      "Щоб додати прилад: дайте приладу назву.",
    );
    expect(screen.getByRole("button", { name: "Додати прилад" })).toBeDisabled();
  });

  it("#2190 explains an address outside the allowed range next to the field", () => {
    const { props, rerender } = setup();
    expect(screen.getByText("Обрано адресу 7")).toBeInTheDocument();

    for (const wrong of [0, 300, 7.5]) {
      rerender(<QuickDeviceSetup {...props} draft={{ ...draft, unitId: wrong }} />);
      const field = screen.getByLabelText("Адреса приладу");
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription("Адреса має бути цілим числом від 1 до 247.");
      // a wrong number is not announced as the chosen address
      expect(screen.queryByText(/Обрано адресу/)).not.toBeInTheDocument();
      expect(screen.getByTestId("quick-add-missing")).toHaveTextContent("вкажіть адресу від 1 до 247");
      expect(screen.getByRole("button", { name: "Додати прилад" })).toBeDisabled();
    }

    rerender(<QuickDeviceSetup {...props} draft={{ ...draft, unitId: 247 }} />);
    expect(screen.getByLabelText("Адреса приладу")).toHaveAttribute("aria-invalid", "false");
    expect(screen.getByText("Обрано адресу 247")).toBeInTheDocument();
    expect(screen.queryByTestId("quick-add-missing")).not.toBeInTheDocument();
  });

  it("offers another device without recreating the completed session", async () => {
    const { props, repository } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
    await screen.findByText("Прилад додано. Моніторинг увімкнено.");
    fireEvent.click(screen.getByRole("button", { name: "Додати ще один" }));
    expect(props.onDraft).toHaveBeenCalledWith(
      expect.objectContaining({ unitId: null, targetEquipmentKey: null }),
    );
    expect(repository.createSession).toHaveBeenCalledTimes(1);
  });

  it("offers advanced settings without starting any hardware operation", () => {
    const { props, repository } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Розширені налаштування" }));
    expect(props.onAdvanced).toHaveBeenCalledTimes(1);
    expect(repository.runPreflight).not.toHaveBeenCalled();
  });
});

it("offers one section model and persists the explicit attached count", async () => {
  const { props, rerender } = setup();
  const sectionProfiles = [1, 2, 3, 4, 5, 6].map((count) => ({
    ...profile,
    id: `dixell-xjp60d-sections-${count}`,
    version: `dixell-xjp60d-sections-v1-${count}`,
  }));
  function Harness() {
    const [current, setCurrent] = useState<CommissioningSessionWrite>({
      ...draft,
      profileId: "dixell-xjp60d-sections-6",
    });
    return (
      <QuickDeviceSetup
        {...props}
        profiles={[profile, ...sectionProfiles]}
        draft={current}
        onDraft={setCurrent}
      />
    );
  }
  rerender(<Harness />);
  const modelSelect = screen.getByLabelText("Модель приладу");
  expect(modelSelect.querySelectorAll("option")).toHaveLength(3);
  fireEvent.change(screen.getByLabelText("Підключено датчиків"), { target: { value: "2" } });
  expect(screen.getByLabelText("Підключено датчиків")).toHaveValue("2");
  expect(modelSelect).toHaveValue("dixell-xjp60d-sections-6");
  expect(screen.getByLabelText("Адреса приладу")).toHaveAttribute("max", "242");
  fireEvent.click(screen.getByRole("button", { name: "Додати прилад" }));
  await screen.findByText("Прилад додано. Моніторинг увімкнено.");
  expect(props.repository.createSession).toHaveBeenCalledWith(
    expect.objectContaining({ profileId: "dixell-xjp60d-sections-2" }),
    expect.any(String),
  );
});
