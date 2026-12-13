import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CommissioningRepositoryError,
  type CommissioningActivationAttempt,
  type CommissioningActivationPlan,
  type CommissioningConnectionInventory,
  type CommissioningPreflightAttempt,
  type CommissioningRepository,
  type CommissioningSession,
  type SupportedDeviceProfile,
} from "@/features/equipment/commissioning-repository";
import type { EquipmentRegistryRuntime } from "@/features/equipment/runtime";
import { hasUnsavedChanges, UNSAVED_CHANGES_MESSAGE } from "@/features/navigation/unsaved-changes";
import type { RefrigerationEquipmentRepository } from "@/features/refrigeration/equipment-repository";

import { CommissioningWizardScreen } from "./commissioning-wizard-screen";

const security = vi.hoisted(() => ({
  value: {
    mode: "live",
    state: "ready",
    session: {
      authenticated: true,
      identity: {
        id: "engineer-id",
        provider: "nexolab-local",
        subject: "engineer",
        email: null,
        displayName: "Engineer",
      },
      memberships: [],
    },
    membership: {
      organizationId: "organization-a",
      organizationSlug: "organization-a",
      organizationName: "Organization A",
      roles: ["engineer"],
      permissions: ["equipment.manage"],
    },
    error: null,
    errorCode: null,
    diagnostics: null,
    retry: vi.fn(),
    selectOrganization: vi.fn(),
    signOut: vi.fn(),
  },
}));

const runtimeFactory = vi.hoisted(() => ({ create: vi.fn() }));
const navigation = vi.hoisted(() => ({ replace: vi.fn(), searchParams: new URLSearchParams() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => navigation.searchParams,
}));
vi.mock("@/components/dashboard/sidebar", () => ({ Sidebar: () => <div data-testid="sidebar" /> }));
vi.mock("@/components/dashboard/topbar", () => ({
  Topbar: ({ title }: { title: string }) => <div>{title}</div>,
}));
vi.mock("@/hooks/use-dashboard-security", () => ({ useDashboardSecurity: () => security.value }));
vi.mock("@/features/equipment/runtime", () => ({
  createEquipmentRegistryRuntime: runtimeFactory.create,
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const embracoProfile: SupportedDeviceProfile = {
  id: "embraco-sync",
  version: "embraco-sync-fc03-v1.00.04",
  deviceFamily: "embraco",
  deviceClass: "temperature-controller",
  manufacturer: "Embraco",
  models: ["Sync"],
  displayName: "Embraco Sync",
  transportKind: "modbus_rtu",
  capabilityStatus: "repository_supported_hardware_evidenced",
  evidenceNote: "Existing strict FC03-only Sync v1.00.04 contract.",
  readOnly: true,
  activationSupported: true,
};

const danfossProfile: SupportedDeviceProfile = {
  id: "danfoss-ak-cc25-pro",
  version: "danfoss-ak-cc25-pro-sw1.3x-fc03-v1",
  deviceFamily: "akcc25",
  deviceClass: "temperature-controller",
  manufacturer: "Danfoss",
  models: ["AK-CC25 Pro"],
  displayName: "Danfoss AK-CC25 Pro",
  transportKind: "modbus_rtu",
  capabilityStatus: "repository_supported_hardware_evidenced",
  evidenceNote: "Real Unit 35 FC03 discovery is hardware-evidenced; activation remains disabled.",
  readOnly: true,
  activationSupported: false,
};

const connectionInventory: CommissioningConnectionInventory = {
  schemaVersion: 1,
  nodeId: "nexolab-edge-01",
  connections: [
    {
      busId: "rs485-main",
      stableTransportIdentifier:
        "/dev/serial/by-id/usb-Silicon_Labs_CP2104_USB_to_UART_Bridge_Controller_0133F090-if00-port0",
      ownership: "production_bus",
      present: true,
      availableForPreflight: true,
      availableForReadSearch: true,
      serial: { baudrate: 9600, parity: "N", stopbits: 1, timeoutSeconds: 0.3, retries: 1 },
    },
    {
      busId: "commissioning-1234567890abcdef",
      stableTransportIdentifier: "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q2SI7-if00-port0",
      ownership: "available_commissioning",
      present: true,
      availableForPreflight: true,
      availableForIsolatedSearch: true,
      serial: null,
    },
  ],
};

const persistedSession: CommissioningSession = {
  id: "commissioning-a",
  lifecycle: "draft",
  deviceClass: "temperature-controller",
  manufacturer: "Organization A",
  model: "Controller",
  profileId: null,
  profileVersion: null,
  transportKind: null,
  nodeId: null,
  busId: null,
  stableTransportIdentifier: null,
  unitId: null,
  ipAddress: null,
  targetEquipmentKey: null,
  blockedReason: null,
  unsupportedReason: "Unsupported / Profile required",
  version: 1,
  createdBy: "engineer",
  updatedBy: "engineer",
  createdAt: "2026-09-01T12:00:00Z",
  updatedAt: "2026-09-01T12:00:00Z",
  cancelledAt: null,
};

function activationPlan(session: CommissioningSession): CommissioningActivationPlan {
  return {
    schemaVersion: 1,
    sessionId: session.id,
    sessionVersion: session.version,
    preflightAttemptId: "preflight-1",
    preflightCompletedAt: "2026-09-02T08:00:01Z",
    preflightEvidenceLevel: "hardware_verified",
    deviceClass: session.deviceClass,
    manufacturer: session.manufacturer,
    model: session.model,
    profileId: "embraco-sync",
    profileVersion: "embraco-sync-fc03-v1.00.04",
    deviceFamily: "embraco",
    nodeId: "edge-01",
    busId: "rs485-main",
    stableTransportIdentifier: "/dev/serial/by-id/usb-test",
    unitId: 2,
    targetEquipmentKey: "equipment-1",
    telemetrySource: "embraco-sync",
    telemetryEquipmentId: "EMBRACO-2",
    pollingMode: "read_only_fc03",
    bindingKind: "refrigeration_controller",
    warnings: [],
    willNotPerform: ["Modbus FC05/06/15/16 writes", "controller parameter changes"],
  };
}

function commissioningRepository(
  getSession: CommissioningRepository["getSession"],
  overrides: Partial<CommissioningRepository> = {},
): CommissioningRepository {
  return {
    async listProfiles() {
      return [embracoProfile];
    },
    async getProfile() {
      throw new Error("not used");
    },
    async listConnections() {
      return connectionInventory;
    },
    async listSessions() {
      return [];
    },
    getSession,
    async createSession() {
      return persistedSession;
    },
    async updateSession() {
      return persistedSession;
    },
    async cancelSession() {
      return { ...persistedSession, lifecycle: "cancelled" };
    },
    getLatestPreflight() {
      return new Promise(() => undefined);
    },
    async runPreflight() {
      throw new Error("not used");
    },
    getActivationPlan() {
      return new Promise(() => undefined);
    },
    getLatestActivation() {
      return new Promise(() => undefined);
    },
    async runActivation() {
      throw new Error("not used");
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function runtime(repository: CommissioningRepository | null, error: string | null = null) {
  return {
    mode: "live",
    equipmentRepository: repository
      ? ({ list: async () => [] } as unknown as RefrigerationEquipmentRepository)
      : null,
    climateCatalogRepository: null,
    discoveryRepository: null,
    commissioningRepository: repository,
    error,
  } satisfies EquipmentRegistryRuntime;
}

describe("CommissioningWizardScreen fail-closed loading boundaries", () => {
  beforeEach(() => {
    // #2199: a draft saved by one test must not choose the step of the next one
    window.sessionStorage.clear();
    vi.clearAllMocks();
    navigation.searchParams = new URLSearchParams("advanced=1");
    security.value.membership.organizationId = "organization-a";
  });

  it("opens new devices in the quick interface by default", async () => {
    navigation.searchParams = new URLSearchParams();
    runtimeFactory.create.mockReturnValue(runtime(commissioningRepository(async () => persistedSession)));
    render(<CommissioningWizardScreen commissioningId={null} />);
    expect(await screen.findByRole("heading", { name: "Додати прилад" })).toBeInTheDocument();
    expect(screen.getByLabelText("Назва приладу")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Етапи комісіонування" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Розширені налаштування" }));
    expect(screen.getByRole("navigation", { name: "Етапи комісіонування" })).toBeInTheDocument();
  });

  it("removes an unplugged USB adapter and clears its selected address without reloading", async () => {
    navigation.searchParams = new URLSearchParams();
    const listConnections = vi.fn().mockResolvedValue(connectionInventory);
    runtimeFactory.create.mockReturnValue(
      runtime(commissioningRepository(async () => persistedSession, { listConnections })),
    );
    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Додати прилад" });
    const adapter = screen.getByLabelText("USB–RS485");
    fireEvent.change(adapter, { target: { value: "rs485-main" } });
    fireEvent.change(screen.getByLabelText("Адреса приладу"), { target: { value: "7" } });
    expect(adapter).toHaveValue("rs485-main");
    expect(screen.getByLabelText("Адреса приладу")).toHaveValue(7);
    listConnections.mockResolvedValue({
      ...connectionInventory,
      connections: connectionInventory.connections.map((item) => ({ ...item, present: false })),
    });
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(adapter).toHaveValue(""));
    // #1923: one inventory without the adapter (USB re-enumeration, a slow node) keeps the operator's address
    expect(screen.getByLabelText("Адреса приладу")).toHaveValue(7);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(screen.getByLabelText("Адреса приладу")).toHaveValue(null));
    expect(
      screen.getAllByRole("option").filter((option) => (option as HTMLOptionElement).value === "rs485-main"),
    ).toHaveLength(0);
    listConnections.mockResolvedValue(connectionInventory);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("option")
          .filter((option) => (option as HTMLOptionElement).value === "rs485-main"),
      ).toHaveLength(1),
    );
    expect(adapter).toHaveValue("");
  });

  it("renders an unavailable state when the local commissioning runtime is missing", () => {
    runtimeFactory.create.mockReturnValue(runtime(null, "Local API URL is invalid"));

    render(<CommissioningWizardScreen commissioningId={null} />);

    expect(screen.getByRole("heading", { name: "Комісіонування недоступне" })).toBeInTheDocument();
    expect(screen.getByText("Local API URL is invalid")).toBeInTheDocument();
    expect(screen.queryByText("Завантаження чернетки…")).not.toBeInTheDocument();
  });

  it("keeps the profile catalog usable when local RS-485 inventory is unavailable", async () => {
    const repository = commissioningRepository(async () => persistedSession, {
      listProfiles: async () => [danfossProfile],
      async listConnections() {
        throw new Error("Device Agent inventory unavailable");
      },
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });

    expect(screen.getByRole("option", { name: "Danfoss AK-CC25 Pro" })).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: "danfoss-ak-cc25-pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));

    expect(screen.getByRole("heading", { name: "Підключення RS-485" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "RS-485 підключення" })).toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "Адреса приладу (Modbus Unit ID)" })).toHaveValue(35);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Локальний інвентар RS-485 недоступний.*Device Agent inventory unavailable/,
    );
  });

  it("describes a chosen profile in plain words, without internal ids, versions or codes (#1923)", async () => {
    const savedSession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "ready_for_preflight",
      manufacturer: "Danfoss",
      model: "AK-CC25 Pro",
      profileId: danfossProfile.id,
      profileVersion: danfossProfile.version,
      transportKind: "modbus_rtu",
      unitId: 35,
      version: 2,
    };
    const repository = commissioningRepository(async () => savedSession, {
      listProfiles: async () => [danfossProfile],
      listConnections: async () => connectionInventory,
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Danfoss AK-CC25 Pro" });
    fireEvent.click(screen.getByRole("button", { name: /Профіль$/u }));

    expect(await screen.findByText("Підтримується й перевірено на обладнанні")).toBeInTheDocument();
    expect(screen.queryByText("danfoss-ak-cc25-pro-sw1.3x-fc03-v1")).not.toBeInTheDocument();
    expect(screen.queryByText("repository_supported_hardware_evidenced")).not.toBeInTheDocument();
    expect(screen.queryByText("Ідентифікатор профілю")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/commissioning intent|discovery\/preflight/u);
  });

  it("clears a stale inventory error after the adapter finder reloads successfully", async () => {
    const listConnections = vi
      .fn<CommissioningRepository["listConnections"]>()
      .mockRejectedValueOnce(new Error("Device Agent inventory unavailable"))
      .mockResolvedValueOnce(connectionInventory);
    const repository = commissioningRepository(async () => persistedSession, { listConnections });
    runtimeFactory.create.mockReturnValue(runtime(repository));
    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });
    fireEvent.click(screen.getByRole("button", { name: /Підключення/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Device Agent inventory unavailable");
    fireEvent.click(await screen.findByRole("button", { name: "Знайти новий адаптер" }));
    expect(await screen.findByRole("button", { name: "Я підключив адаптер" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "RS-485 підключення" })).toBeEnabled();
  });

  it("hides the previous organization draft while the next repository loads", async () => {
    const firstRepository = commissioningRepository(async () => persistedSession);
    const secondRepository = commissioningRepository(
      () => new Promise<CommissioningSession>(() => undefined),
    );
    runtimeFactory.create.mockImplementation(({ organizationId }: { organizationId?: string }) =>
      runtime(organizationId === "organization-a" ? firstRepository : secondRepository),
    );
    const { rerender } = render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization A Controller" })).toBeInTheDocument();

    security.value.membership.organizationId = "organization-b";
    rerender(<CommissioningWizardScreen commissioningId="commissioning-a" />);

    expect(screen.queryByRole("heading", { name: "Organization A Controller" })).not.toBeInTheDocument();
    expect(screen.getByText("Завантаження чернетки…")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Зберегти чернетку" })).not.toBeInTheDocument();
  });

  it("keeps a newly selected unsupported model on the device step", async () => {
    const repository = commissioningRepository(async () => persistedSession);
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId={null} />);
    expect(await screen.findByRole("heading", { name: "Новий прилад" })).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: "unsupported" },
    });

    expect(screen.getByRole("button", { name: "Далі" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Підключення/ })).toBeDisabled();
    expect(screen.queryByRole("heading", { name: "Підключення RS-485" })).not.toBeInTheDocument();
  });

  it("keeps a persisted unsupported session fail-closed on the device step", async () => {
    const unsupportedSession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "unsupported",
    };
    const repository = commissioningRepository(async () => unsupportedSession);
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization A Controller" })).toBeInTheDocument();

    const connectionStep = screen.getByRole("button", { name: /Підключення/ });
    expect(screen.getByRole("button", { name: "Далі" })).toBeDisabled();
    expect(connectionStep).toBeDisabled();
    expect(screen.getByRole("button", { name: /Профіль/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Прив'язка до обладнання/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Перевірка чернетки/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Запустити безпечну перевірку" })).toBeDisabled();

    fireEvent.click(connectionStep);
    expect(screen.queryByRole("heading", { name: "Підключення RS-485" })).not.toBeInTheDocument();
  });

  it("selects Danfoss AK-CC25 Pro from the supported equipment catalog", async () => {
    const savedSession: CommissioningSession = {
      ...persistedSession,
      manufacturer: "Danfoss",
      model: "AK-CC25 Pro",
      profileId: "danfoss-ak-cc25-pro",
      profileVersion: "danfoss-ak-cc25-pro-sw1.3x-fc03-v1",
      transportKind: "modbus_rtu",
      unsupportedReason: null,
    };
    const createSession = vi.fn<CommissioningRepository["createSession"]>(async () => savedSession);
    const repository = commissioningRepository(async () => savedSession, {
      listProfiles: async () => [danfossProfile],
      createSession,
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId={null} />);
    expect(await screen.findByRole("heading", { name: "Новий прилад" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Danfoss AK-CC25 Pro" })).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: "danfoss-ak-cc25-pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Профіль/ }));

    expect(screen.getAllByText("Danfoss AK-CC25 Pro").length).toBeGreaterThanOrEqual(1);
    // #1923: the support in words, never the internal version string
    expect(screen.getByText("Підтримується й перевірено на обладнанні")).toBeInTheDocument();
    expect(screen.queryByText("danfoss-ak-cc25-pro-sw1.3x-fc03-v1")).not.toBeInTheDocument();
    expect(screen.getByText("Вимкнено — лише пошук і перевірка")).toBeInTheDocument();
    expect(screen.getByText(/Робоче опитування та активація недоступні/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
    await waitFor(() => expect(createSession).toHaveBeenCalledTimes(1));
    expect(createSession.mock.calls[0]?.[0]).toMatchObject({
      deviceClass: "temperature-controller",
      manufacturer: "Danfoss",
      model: "AK-CC25 Pro",
      profileId: "danfoss-ak-cc25-pro",
      unitId: 35,
    });
  });

  it("identifies and explicitly selects a newly connected adapter in the wizard", async () => {
    const oldInventory = { ...connectionInventory, connections: connectionInventory.connections.slice(0, 1) };
    const listConnections = vi
      .fn<CommissioningRepository["listConnections"]>()
      .mockResolvedValueOnce(oldInventory)
      .mockResolvedValueOnce(oldInventory)
      .mockResolvedValueOnce(connectionInventory);
    const repository = commissioningRepository(async () => persistedSession, { listConnections });
    runtimeFactory.create.mockReturnValue(runtime(repository));
    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });
    fireEvent.click(screen.getByRole("button", { name: /Підключення/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Знайти новий адаптер" }));
    fireEvent.click(await screen.findByRole("button", { name: "Я підключив адаптер" }));
    const select = screen.getByRole("combobox", { name: "RS-485 підключення" });
    expect(select).toHaveValue("");
    fireEvent.click(await screen.findByRole("button", { name: "Вибрати цей адаптер" }));
    expect(select).toHaveValue("commissioning-1234567890abcdef");
    expect(
      screen.getByText("/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q2SI7-if00-port0"),
    ).toBeInTheDocument();
  });

  it("selects a live RS-485 adapter and auto-fills Danfoss connection identity", async () => {
    const repository = commissioningRepository(async () => persistedSession, {
      listProfiles: async () => [danfossProfile],
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });
    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: "danfoss-ak-cc25-pro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));

    expect(screen.getByRole("heading", { name: "Підключення RS-485" })).toBeInTheDocument();
    expect(screen.queryByText("Node intent")).not.toBeInTheDocument();
    expect(screen.queryByText("Bus intent")).not.toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Адреса приладу (Modbus Unit ID)" })).toHaveValue(35);

    fireEvent.change(screen.getByRole("combobox", { name: "RS-485 підключення" }), {
      target: { value: "commissioning-1234567890abcdef" },
    });

    expect(screen.getByText("nexolab-edge-01")).toBeInTheDocument();
    expect(screen.getByText("commissioning-1234567890abcdef")).toBeInTheDocument();
    expect(screen.getByText(/A10Q2SI7-if00-port0/)).toBeInTheDocument();
    expect(screen.getByText("Вільний адаптер · лише для підключення")).toBeInTheDocument();
  });

  it("offers explicit read search on both configured and free adapters", async () => {
    const profile: SupportedDeviceProfile = {
      ...embracoProfile,
      id: "dixell-xjp60d",
      version: "dixell-xjp60d-fc03-v1",
      manufacturer: "Dixell",
      models: ["XJP60D"],
      displayName: "Dixell XJP60D",
      deviceFamily: "xjp60d",
    };
    const repository = commissioningRepository(async () => persistedSession, {
      listProfiles: async () => [profile],
      searchAddress: vi.fn(),
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));
    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });
    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: profile.id },
    });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));
    const select = screen.getByRole("combobox", { name: "RS-485 підключення" });
    fireEvent.change(select, { target: { value: "rs485-main" } });
    expect(screen.getByRole("button", { name: "Знайти прилади" })).toBeEnabled();
    fireEvent.change(select, { target: { value: "commissioning-1234567890abcdef" } });
    expect(screen.getByRole("button", { name: "Знайти прилади" })).toBeEnabled();
    expect(repository.searchAddress).not.toHaveBeenCalled();
  });

  it("does not expose activation controls for a discovery-only Danfoss session", async () => {
    const verifiedSession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "verified",
      manufacturer: "Danfoss",
      model: "AK-CC25 Pro",
      profileId: "danfoss-ak-cc25-pro",
      profileVersion: "danfoss-ak-cc25-pro-sw1.3x-fc03-v1",
      transportKind: "modbus_rtu",
      nodeId: "edge-01",
      busId: "rs485-danfoss",
      stableTransportIdentifier: "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q2SI7-if00-port0",
      unitId: 35,
      targetEquipmentKey: "equipment-1",
      unsupportedReason: null,
      version: 2,
    };
    const getActivationPlan = vi.fn(async () => activationPlan(verifiedSession));
    const repository = commissioningRepository(async () => verifiedSession, {
      listProfiles: async () => [danfossProfile],
      getActivationPlan,
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Danfoss AK-CC25 Pro" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText(/Активація збору даних: вимкнена профілем/)).toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Увімкнути моніторинг (лише читання)" }),
    ).not.toBeInTheDocument();
    expect(getActivationPlan).not.toHaveBeenCalled();
  });

  it("finishes discovery-only Danfoss onboarding from the review step without activation", async () => {
    const readySession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "ready_for_preflight",
      manufacturer: "Danfoss",
      model: "AK-CC25 Pro",
      profileId: danfossProfile.id,
      profileVersion: danfossProfile.version,
      transportKind: "modbus_rtu",
      nodeId: "nexolab-edge-01",
      busId: "commissioning-1234567890abcdef",
      stableTransportIdentifier: "/dev/serial/by-id/usb-FTDI_FT232R_USB_UART_A10Q2SI7-if00-port0",
      unitId: 35,
      targetEquipmentKey: "equipment-1",
      unsupportedReason: null,
      version: 2,
    };
    const verifiedSession: CommissioningSession = { ...readySession, lifecycle: "verified", version: 3 };
    const attempt: CommissioningPreflightAttempt = {
      id: "preflight-danfoss",
      sessionId: readySession.id,
      sessionVersion: readySession.version,
      state: "completed",
      result: "passed",
      code: "preflight_passed",
      evidenceLevel: "partially_verified",
      evidence: {
        schemaVersion: 1,
        result: "passed",
        code: "preflight_passed",
        evidenceLevel: "partially_verified",
        nodeId: readySession.nodeId!,
        busId: readySession.busId!,
        stableTransportIdentifier: readySession.stableTransportIdentifier!,
        unitId: 35,
        profileId: danfossProfile.id,
        profileVersion: danfossProfile.version,
        readMethod: "modbus_rtu_fc03",
        functionCodes: [3],
        checks: [{ key: "integer_subset", state: "passed", detail: "Real Unit 35 FC03 evidence" }],
        observations: [],
        warnings: ["Temperature inputs are not connected"],
        durationMs: 12,
        modbusWrites: "none",
        hardwareWrites: "none",
      },
      actorSubject: "engineer",
      startedAt: "2026-09-24T10:00:00Z",
      completedAt: "2026-09-24T10:00:01Z",
    };
    let preflightPassed = false;
    const updateSession = vi.fn(async () => readySession);
    const runPreflight = vi.fn(async () => {
      preflightPassed = true;
      return attempt;
    });
    const runActivation = vi.fn<CommissioningRepository["runActivation"]>();
    const repository = commissioningRepository(
      async () => (preflightPassed ? verifiedSession : readySession),
      {
        listProfiles: async () => [danfossProfile],
        updateSession,
        runPreflight,
        runActivation,
      },
    );
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Danfoss AK-CC25 Pro" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Перевірка чернетки/ }));

    expect(screen.queryByRole("button", { name: "Далі" })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Моніторинг, опитування і запис параметрів залишаться вимкненими/),
    ).toBeInTheDocument();
    const finish = screen.getByRole("button", { name: "Перевірити та додати до реєстру" });
    expect(finish).toBeEnabled();
    fireEvent.click(finish);

    expect(await screen.findByRole("link", { name: "Додано до реєстру · відкрити" })).toHaveAttribute(
      "href",
      "/equipment",
    );
    expect(screen.getByText("Перевірено · моніторинг вимкнено")).toBeInTheDocument();
    expect(updateSession).toHaveBeenCalledTimes(1);
    expect(runPreflight).toHaveBeenCalledWith("commissioning-a", 2, expect.stringMatching(/^commissioning-/));
    expect(runActivation).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Зберегти чернетку" })).not.toBeInTheDocument();
  });

  it("preserves forward navigation for supported commissioning sessions", async () => {
    const supportedSession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "ready_for_preflight",
      profileId: "embraco-sync",
      profileVersion: "embraco-sync-fc03-v1.00.04",
      transportKind: "modbus_rtu",
      nodeId: "edge-01",
      busId: "rs485-main",
      stableTransportIdentifier: "/dev/serial/by-id/usb-test",
      unitId: 2,
      unsupportedReason: null,
    };
    const repository = commissioningRepository(async () => supportedSession);
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization A Controller" })).toBeInTheDocument();

    const next = screen.getByRole("button", { name: "Далі" });
    expect(next).toBeEnabled();
    fireEvent.click(next);
    expect(screen.getByRole("heading", { name: "Підключення RS-485" })).toBeInTheDocument();
  });

  it("runs bounded preflight from a ready draft and renders persisted hardware evidence", async () => {
    const readySession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "ready_for_preflight",
      profileId: "embraco-sync",
      profileVersion: "embraco-sync-fc03-v1.00.04",
      transportKind: "modbus_rtu",
      nodeId: "edge-01",
      busId: "rs485-main",
      stableTransportIdentifier: "/dev/serial/by-id/usb-test",
      unitId: 2,
      targetEquipmentKey: "equipment-1",
      unsupportedReason: null,
      version: 2,
    };
    const attempt: CommissioningPreflightAttempt = {
      id: "preflight-1",
      sessionId: readySession.id,
      sessionVersion: 2,
      state: "completed",
      result: "passed",
      code: "preflight_passed",
      evidenceLevel: "hardware_verified",
      evidence: {
        schemaVersion: 1,
        result: "passed",
        code: "preflight_passed",
        evidenceLevel: "hardware_verified",
        nodeId: "edge-01",
        busId: "rs485-main",
        stableTransportIdentifier: "/dev/serial/by-id/usb-test",
        unitId: 2,
        profileId: "embraco-sync",
        profileVersion: "embraco-sync-fc03-v1.00.04",
        readMethod: "modbus_rtu_fc03",
        functionCodes: [3],
        checks: [
          { key: "write_safety", state: "passed", detail: "Modbus writes = none; hardware writes = none" },
        ],
        observations: [{ key: "control_state", quality: "valid", semantic: "cooling" }],
        warnings: [],
        durationMs: 14,
        modbusWrites: "none",
        hardwareWrites: "none",
      },
      actorSubject: "engineer",
      startedAt: "2026-09-02T08:00:00Z",
      completedAt: "2026-09-02T08:00:01Z",
    };
    const verifiedSession: CommissioningSession = { ...readySession, lifecycle: "verified" };
    let verified = false;
    const runPreflight = vi.fn(async () => {
      verified = true;
      return attempt;
    });
    const repository = commissioningRepository(async () => (verified ? verifiedSession : readySession), {
      getLatestPreflight: () => new Promise(() => undefined),
      getActivationPlan: async () => {
        if (!verified) {
          throw new CommissioningRepositoryError("preflight required", "commissioning_preflight_stale", 409);
        }
        return activationPlan(verifiedSession);
      },
      runPreflight,
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization A Controller" })).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Запустити безпечну перевірку" });
    expect(button).toBeEnabled();
    fireEvent.click(button);

    expect(await screen.findByText("Обладнання перевірено")).toBeInTheDocument();
    expect(screen.getAllByText("немає").length).toBeGreaterThanOrEqual(2);
    expect(runPreflight).toHaveBeenCalledWith("commissioning-a", 2, expect.stringMatching(/^commissioning-/));
  });

  it("activates verified read-only monitoring and locks ordinary draft mutation", async () => {
    const verifiedSession: CommissioningSession = {
      ...persistedSession,
      lifecycle: "verified",
      profileId: "embraco-sync",
      profileVersion: "embraco-sync-fc03-v1.00.04",
      transportKind: "modbus_rtu",
      nodeId: "edge-01",
      busId: "rs485-main",
      stableTransportIdentifier: "/dev/serial/by-id/usb-test",
      unitId: 2,
      targetEquipmentKey: "equipment-1",
      unsupportedReason: null,
      version: 2,
    };
    const plan = activationPlan(verifiedSession);
    const activeSession: CommissioningSession = { ...verifiedSession, lifecycle: "active" };
    const activeAttempt: CommissioningActivationAttempt = {
      id: "activation-1",
      sessionId: verifiedSession.id,
      preflightAttemptId: plan.preflightAttemptId,
      sessionVersion: verifiedSession.version,
      state: "active",
      plan,
      evidence: { modbus_writes: "none", hardware_writes: "none" },
      actorSubject: "engineer",
      startedAt: "2026-09-02T08:01:00Z",
      completedAt: "2026-09-02T08:01:02Z",
    };
    let active = false;
    const runActivation = vi.fn(async () => {
      active = true;
      return activeAttempt;
    });
    const repository = commissioningRepository(async () => (active ? activeSession : verifiedSession), {
      getActivationPlan: async () => plan,
      getLatestActivation: async () => {
        if (!active)
          throw new CommissioningRepositoryError("not found", "commissioning_activation_not_found", 404);
        return activeAttempt;
      },
      runActivation,
    });
    runtimeFactory.create.mockReturnValue(runtime(repository));

    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    const button = await screen.findByRole("button", { name: "Увімкнути моніторинг (лише читання)" });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.getByText((content) => content.includes("Modbus FC05"))).toBeInTheDocument();
    // #2201: the plan and the state are in the operator's words, not in English or as an internal code
    expect(screen.getByText("План увімкнення")).toBeInTheDocument();
    expect(screen.getByText("Не буде виконано")).toBeInTheDocument();
    expect(screen.getByText("контролер вітрини")).toBeInTheDocument();
    expect(screen.getByText("Стан: перевірено, моніторинг ще не ввімкнено")).toBeInTheDocument();
    expect(screen.queryByText(/Activation plan|Will not perform|Стан активації/)).not.toBeInTheDocument();
    fireEvent.click(button);

    expect(await screen.findByText("Моніторинг активний (лише читання)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Зберегти чернетку" })).not.toBeInTheDocument();
    expect(runActivation).toHaveBeenCalledWith(
      "commissioning-a",
      2,
      expect.stringMatching(/^commissioning-/),
    );
  });

  it("discards an in-flight save after the organization repository changes", async () => {
    const pendingUpdate = deferred<CommissioningSession>();
    const organizationBSession = {
      ...persistedSession,
      id: "commissioning-b",
      manufacturer: "Organization B",
    };
    const firstRepository = commissioningRepository(async () => persistedSession, {
      updateSession: async () => pendingUpdate.promise,
    });
    const secondRepository = commissioningRepository(async () => organizationBSession);
    runtimeFactory.create.mockImplementation(({ organizationId }: { organizationId?: string }) =>
      runtime(organizationId === "organization-a" ? firstRepository : secondRepository),
    );
    const { rerender } = render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization A Controller" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));

    security.value.membership.organizationId = "organization-b";
    rerender(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    expect(await screen.findByRole("heading", { name: "Organization B Controller" })).toBeInTheDocument();

    await act(async () => pendingUpdate.resolve(persistedSession));

    expect(screen.getByRole("heading", { name: "Organization B Controller" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Organization A Controller" })).not.toBeInTheDocument();
  });
});

describe("CommissioningWizardScreen unsaved input (#1923)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    vi.clearAllMocks();
    navigation.searchParams = new URLSearchParams("advanced=1");
    security.value.membership.organizationId = "organization-a";
  });
  afterEach(() => vi.restoreAllMocks());

  it("asks before leaving the quick form once the operator typed into it, and not before", async () => {
    navigation.searchParams = new URLSearchParams();
    runtimeFactory.create.mockReturnValue(runtime(commissioningRepository(async () => persistedSession)));
    render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Додати прилад" });
    const back = screen.getByRole("link", { name: "Назад до підключень" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    // an untouched form is left without a question
    expect(hasUnsavedChanges()).toBe(false);
    back.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(back);
    expect(confirm).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Назва приладу"), { target: { value: "Dixell — стенд" } });
    await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
    // refused: the click is cancelled and the typed name stays
    expect(fireEvent.click(back)).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenLastCalledWith(UNSAVED_CHANGES_MESSAGE);
    expect(screen.getByLabelText("Назва приладу")).toHaveValue("Dixell — стенд");
  });

  it("does not count an adapter poll that changed the draft, and asks after an edit until it is saved", async () => {
    const withAdapter: CommissioningSession = {
      ...persistedSession,
      lifecycle: "ready_for_preflight",
      profileId: "embraco-sync",
      profileVersion: "embraco-sync-fc03-v1.00.04",
      transportKind: "modbus_rtu",
      nodeId: connectionInventory.nodeId,
      busId: "rs485-main",
      stableTransportIdentifier: connectionInventory.connections[0].stableTransportIdentifier,
      unitId: 7,
      unsupportedReason: null,
    };
    const listConnections = vi.fn().mockResolvedValue(connectionInventory);
    const updateSession = vi.fn().mockResolvedValue({ ...withAdapter, version: 2, unitId: 9 });
    runtimeFactory.create.mockReturnValue(
      runtime(commissioningRepository(async () => withAdapter, { listConnections, updateSession })),
    );
    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Organization A Controller" });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));
    const address = screen.getByRole("spinbutton", { name: "Адреса приладу (Modbus Unit ID)" });
    expect(address).toHaveValue(7);
    const back = screen.getByRole("link", { name: "Назад до підключень" });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);

    // the adapter disappears from two polls in a row: the page itself clears the connection and the address
    listConnections.mockResolvedValue({
      ...connectionInventory,
      connections: connectionInventory.connections.map((item) => ({ ...item, present: false })),
    });
    // (a poll that is still in flight ignores the next focus, so the page is woken until both have answered)
    await waitFor(async () => {
      await act(async () => window.dispatchEvent(new Event("focus")));
      expect(address).toHaveValue(null);
    });
    // that was not the operator's input: leaving asks nothing
    expect(hasUnsavedChanges()).toBe(false);
    back.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(back);
    expect(confirm).not.toHaveBeenCalled();

    // the operator types an address: now leaving asks, and a refusal keeps the page
    fireEvent.change(address, { target: { value: "9" } });
    await waitFor(() => expect(hasUnsavedChanges()).toBe(true));
    expect(fireEvent.click(back)).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(address).toHaveValue(9);

    // saved: nothing is unsaved any more
    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
    await waitFor(() => expect(updateSession).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hasUnsavedChanges()).toBe(false));
    back.addEventListener("click", (event) => event.preventDefault(), { once: true });
    fireEvent.click(back);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe("CommissioningWizardScreen step after the first save (#2199)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    navigation.searchParams = new URLSearchParams("advanced=1");
    security.value.membership.organizationId = "organization-a";
  });

  it("reopens the saved record on the step the engineer was on, once", async () => {
    const saved: CommissioningSession = {
      ...persistedSession,
      lifecycle: "draft",
      manufacturer: "Embraco",
      model: "Sync",
      profileId: "embraco-sync",
      profileVersion: "embraco-sync-fc03-v1.00.04",
      transportKind: "modbus_rtu",
      unsupportedReason: null,
    };
    const createSession = vi.fn().mockResolvedValue(saved);
    runtimeFactory.create.mockReturnValue(
      runtime(commissioningRepository(async () => saved, { createSession })),
    );

    // a new draft: choose the model, go to the connection step and save there
    const first = render(<CommissioningWizardScreen commissioningId={null} />);
    await screen.findByRole("heading", { name: "Новий прилад" });
    fireEvent.change(screen.getByRole("combobox", { name: "Підтримуваний профіль" }), {
      target: { value: "embraco-sync" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Далі" }));
    expect(screen.getByRole("heading", { name: "Підключення RS-485" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Зберегти чернетку" }));
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith("/equipment/onboarding/commissioning-a"),
    );
    // the address of the page gets no parameter for the step
    expect(navigation.replace).toHaveBeenCalledTimes(1);
    first.unmount();

    // the page of the saved record opens the wizard anew — on the same step
    const reopened = render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Embraco Sync" });
    expect(screen.getByRole("heading", { name: "Підключення RS-485" })).toBeInTheDocument();
    reopened.unmount();

    // an ordinary visit later starts at the first step, as before
    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Embraco Sync" });
    expect(screen.queryByRole("heading", { name: "Підключення RS-485" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Підтримуваний профіль" })).toBeInTheDocument();
  });

  it("does not use a step remembered long ago", async () => {
    window.sessionStorage.setItem(
      "nexolab.onboarding.step-after-save",
      JSON.stringify({ sessionId: "commissioning-a", step: 1, at: Date.now() - 5 * 60_000 }),
    );
    runtimeFactory.create.mockReturnValue(runtime(commissioningRepository(async () => persistedSession)));
    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Organization A Controller" });
    expect(screen.getByRole("combobox", { name: "Підтримуваний профіль" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Підключення RS-485" })).not.toBeInTheDocument();
  });

  it("does not use a step remembered for another record", async () => {
    window.sessionStorage.setItem(
      "nexolab.onboarding.step-after-save",
      JSON.stringify({ sessionId: "commissioning-other", step: 3, at: Date.now() }),
    );
    runtimeFactory.create.mockReturnValue(runtime(commissioningRepository(async () => persistedSession)));
    render(<CommissioningWizardScreen commissioningId="commissioning-a" />);
    await screen.findByRole("heading", { name: "Organization A Controller" });
    expect(screen.getByRole("combobox", { name: "Підтримуваний профіль" })).toBeInTheDocument();
    // a note for another record is not kept around
    expect(window.sessionStorage.getItem("nexolab.onboarding.step-after-save")).toBeNull();
  });
});
