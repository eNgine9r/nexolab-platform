import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  defaultOverviewLayout,
  OVERVIEW_MODULE_TYPES,
  type OverviewModuleType,
} from "@/features/dashboard/overview-layout";

import {
  OverviewAttentionSignal,
  OverviewCustomizeButton,
  OverviewEditorPanel,
  OverviewEditorSaveBar,
  OverviewEmptyLayout,
} from "./overview-layout-editor";
import { overviewSensorGroups } from "@/features/dashboard/overview-sensor-rows";
import { useUnsavedChanges } from "@/features/navigation/unsaved-changes";
import type { TelemetrySample } from "@/lib/telemetry/types";

import type { OverviewLayoutEditor } from "./use-overview-layout";

function editor(overrides: Partial<OverviewLayoutEditor> = {}): OverviewLayoutEditor {
  return {
    ready: true,
    storageAvailable: true,
    recordStatus: "ok",
    modules: defaultOverviewLayout().modules,
    savedModules: defaultOverviewLayout().modules,
    editing: true,
    dirty: false,
    conflict: false,
    saveFailed: false,
    defaultPreview: false,
    removed: null,
    startEditing: vi.fn(),
    change: vi.fn(),
    remove: vi.fn(),
    undoRemove: vi.fn(),
    restoreDefault: vi.fn(),
    cancel: vi.fn(),
    save: vi.fn(() => true),
    takeSaved: vi.fn(),
    ...overrides,
  };
}

const ALL = new Set<OverviewModuleType>(OVERVIEW_MODULE_TYPES);

const alertsModel = vi.hoisted(() => ({
  current: {
    value: [] as unknown[] | null,
    status: "ready",
    error: null as string | null,
    freshness: "fresh",
    retry: () => undefined,
  },
}));
vi.mock("@/features/overview/use-overview-alerts-read-model", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/overview/use-overview-alerts-read-model")>()),
  useOverviewAlertsReadModel: () => alertsModel.current,
}));

function signal() {
  return render(
    <OverviewAttentionSignal
      groups={[]}
      now={Date.parse("2026-12-10T10:00:00Z")}
      timeZone="UTC"
      canSeeAlerts
      organizationId="org"
      live
    />,
  );
}

describe("Overview shell signal without «Потребує уваги» (#2224)", () => {
  it("shows nothing in the ordinary state", () => {
    alertsModel.current = {
      value: [],
      status: "ready",
      error: null,
      freshness: "fresh",
      retry: () => undefined,
    };
    signal();
    expect(screen.queryByTestId("overview-attention-signal")).toBeNull();
  });

  it("names open events of the alert journal", () => {
    alertsModel.current = {
      value: [{}, {}],
      status: "ready",
      error: null,
      freshness: "fresh",
      retry: () => undefined,
    };
    signal();
    expect(screen.getByTestId("overview-attention-signal")).toHaveTextContent(
      "відкритих подій журналу тривог — 2",
    );
    expect(screen.queryByTestId("overview-attention-signal-unverified")).toBeNull();
    expect(screen.getByRole("link", { name: "Всі тривоги" })).toHaveAttribute("href", "/alerts");
  });

  it("a full preview of the journal is «at least», not a count", () => {
    alertsModel.current = {
      value: Array.from({ length: 8 }, () => ({})),
      status: "ready",
      error: null,
      freshness: "fresh",
      retry: () => undefined,
    };
    signal();
    expect(screen.getByTestId("overview-attention-signal")).toHaveTextContent(
      "відкритих подій журналу тривог — щонайменше 8",
    );
  });

  it("the 24-hour chart of a listed deviation asks before it leaves with an unsaved draft", () => {
    alertsModel.current = {
      value: [],
      status: "ready",
      error: null,
      freshness: "fresh",
      retry: () => undefined,
    };
    const now = Date.parse("2026-12-10T10:00:00Z");
    const failed: TelemetrySample = {
      event_id: "event-106-02",
      node_id: "edge-01",
      captured_at: "2026-12-10T09:59:55Z",
      metric: "temperature.probe",
      value: null,
      unit: "degC",
      quality: "sensor_error",
      source: "test",
      equipment_id: "K106",
      channel_id: "106-02",
      alarm: null,
      raw_value: null,
      raw_status: null,
    };
    function Unsaved() {
      useUnsavedChanges(true);
      return null;
    }
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <>
        <Unsaved />
        <OverviewAttentionSignal
          groups={overviewSensorGroups([failed], now)}
          now={now}
          timeZone="UTC"
          canSeeAlerts
          organizationId="org"
          live
        />
      </>,
    );
    expect(screen.getByTestId("overview-attention-signal")).toHaveTextContent("відхилень датчиків — 1");
    fireEvent.click(screen.getByRole("button", { name: "Показати відхилення" }));
    // refused: neither the chart of the deviation nor «Всі тривоги» leaves the page
    expect(fireEvent.click(screen.getByTestId("overview-deviation"))).toBe(false);
    expect(fireEvent.click(screen.getByRole("link", { name: "Всі тривоги" }))).toBe(false);
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockRestore();
  });

  it("a journal that cannot be read is not shown as «no events»", () => {
    const retry = vi.fn();
    alertsModel.current = {
      value: null,
      status: "error",
      error: "alerts_unavailable",
      freshness: "missing",
      retry,
    };
    signal();
    expect(screen.getByTestId("overview-attention-signal-unverified")).toHaveTextContent(
      "Журнал тривог не вдалося оновити: стан подій не підтверджено",
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("an empty list that is no longer fresh is not confirmed either; a first load is not a failure", () => {
    alertsModel.current = {
      value: [],
      status: "ready",
      error: null,
      freshness: "stale",
      retry: () => undefined,
    };
    const first = signal();
    expect(screen.getByTestId("overview-attention-signal-unverified")).toBeInTheDocument();
    first.unmount();
    alertsModel.current = {
      value: null,
      status: "loading",
      error: null,
      freshness: "missing",
      retry: () => undefined,
    };
    signal();
    expect(screen.queryByTestId("overview-attention-signal")).toBeNull();
  });
});

describe("Overview layout editor (#2224)", () => {
  it("«Налаштувати Огляд» is one named button of the header", () => {
    const onClick = vi.fn();
    render(<OverviewCustomizeButton onClick={onClick} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Налаштувати Огляд" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("the catalogue lists only the modules the user may see and marks the ones already placed", () => {
    const onAdd = vi.fn();
    const restricted = new Set<OverviewModuleType>(["sensors", "history", "telemetry", "summary"]);
    const modules = defaultOverviewLayout().modules.filter(
      (entry) => entry.type === "telemetry" || entry.type === "summary",
    );
    render(
      <OverviewEditorPanel
        editor={editor({ modules })}
        available={restricted}
        catalogOpen
        onCatalogOpenChange={() => undefined}
        onAdd={onAdd}
        onUndoRemove={() => undefined}
      />,
    );
    const catalog = screen.getByTestId("overview-module-catalog");
    const items = within(catalog).getAllByTestId("overview-catalog-item");
    expect(items.map((item) => item.getAttribute("data-module"))).toEqual([
      "sensors",
      "history",
      "telemetry",
      "summary",
    ]);
    expect(within(catalog).queryByText("Потребує уваги")).toBeNull();
    expect(within(catalog).queryByText("Камери")).toBeNull();
    // already placed: marked, and there is no second «Додати» for it
    expect(within(items[2]!).getByText("Уже на Огляді")).toBeInTheDocument();
    expect(within(items[2]!).queryByRole("button")).toBeNull();
    fireEvent.click(within(catalog).getByRole("button", { name: "Додати модуль «Вітрини й датчики»" }));
    expect(onAdd).toHaveBeenCalledWith("sensors");
    // every item says what the module is for
    for (const item of items) expect(item.textContent?.length ?? 0).toBeGreaterThan(30);
  });

  it("the catalogue opens with the focus inside and closes with Esc", () => {
    const onCatalogOpenChange = vi.fn();
    render(
      <OverviewEditorPanel
        editor={editor()}
        available={ALL}
        catalogOpen
        onCatalogOpenChange={onCatalogOpenChange}
        onAdd={() => undefined}
        onUndoRemove={() => undefined}
      />,
    );
    const catalog = screen.getByTestId("overview-module-catalog");
    expect(catalog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(catalog, { key: "Escape" });
    expect(onCatalogOpenChange).toHaveBeenCalledWith(false);
  });

  it("a removed module can be returned before saving", () => {
    const onUndoRemove = vi.fn();
    render(
      <OverviewEditorPanel
        editor={editor({ removed: { type: "sensors", size: "two_thirds", settings: {} } })}
        available={ALL}
        catalogOpen={false}
        onCatalogOpenChange={() => undefined}
        onAdd={() => undefined}
        onUndoRemove={onUndoRemove}
      />,
    );
    const notice = screen.getByTestId("overview-removed-notice");
    expect(notice).toHaveTextContent("Модуль «Вітрини й датчики» прибрано з Огляду");
    expect(notice).toHaveTextContent("залишилися без змін");
    fireEvent.click(within(notice).getByRole("button", { name: "Повернути" }));
    expect(onUndoRemove).toHaveBeenCalledTimes(1);
  });

  it("a conflict asks for a choice and blocks the plain save", () => {
    const save = vi.fn(() => true);
    const takeSaved = vi.fn();
    const state = editor({ conflict: true, dirty: true, save, takeSaved });
    render(
      <>
        <OverviewEditorPanel
          editor={state}
          available={ALL}
          catalogOpen={false}
          onCatalogOpenChange={() => undefined}
          onAdd={() => undefined}
          onUndoRemove={() => undefined}
        />
        <OverviewEditorSaveBar editor={state} onDone={() => undefined} />
      </>,
    );
    const conflict = screen.getByTestId("overview-layout-conflict");
    expect(conflict).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("overview-editor-save")).toBeDisabled();
    fireEvent.click(within(conflict).getByRole("button", { name: "Зберегти мою чернетку замість новішої" }));
    expect(save).toHaveBeenCalledWith({ overwrite: true });
    fireEvent.click(within(conflict).getByRole("button", { name: "Відкинути чернетку й показати новішу" }));
    expect(takeSaved).toHaveBeenCalledTimes(1);
  });

  it("a failed save is explained and the draft can be saved again", () => {
    const save = vi.fn(() => false);
    const onDone = vi.fn();
    const state = editor({ saveFailed: true, dirty: true, save });
    render(
      <>
        <OverviewEditorPanel
          editor={state}
          available={ALL}
          catalogOpen={false}
          onCatalogOpenChange={() => undefined}
          onAdd={() => undefined}
          onUndoRemove={() => undefined}
        />
        <OverviewEditorSaveBar editor={state} onDone={onDone} />
      </>,
    );
    expect(screen.getByTestId("overview-layout-save-failed")).toHaveTextContent(
      "Не вдалося зберегти розкладку",
    );
    expect(screen.getByTestId("overview-layout-save-failed")).toHaveTextContent("спробуйте зберегти ще раз");
    fireEvent.click(screen.getByTestId("overview-editor-save"));
    expect(save).toHaveBeenCalledTimes(1);
    // the edit state stays open after a refused save
    expect(onDone).not.toHaveBeenCalled();
  });

  it("«Скасувати» drops the draft; «Зберегти» closes the editor only after a successful save", () => {
    const cancel = vi.fn();
    const save = vi.fn(() => true);
    const onDone = vi.fn();
    render(<OverviewEditorSaveBar editor={editor({ dirty: true, cancel, save })} onDone={onDone} />);
    expect(screen.getByText("Є незбережені зміни розкладки")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("overview-editor-save"));
    expect(save).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("overview-editor-cancel"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("the default layout is announced as a draft", () => {
    render(
      <OverviewEditorPanel
        editor={editor({ defaultPreview: true, dirty: true })}
        available={ALL}
        catalogOpen={false}
        onCatalogOpenChange={() => undefined}
        onAdd={() => undefined}
        onUndoRemove={() => undefined}
      />,
    );
    expect(screen.getByTestId("overview-default-preview")).toHaveTextContent(
      "набере чинності після «Зберегти»",
    );
  });

  it("an empty Overview offers the two ways back", () => {
    const onAdd = vi.fn();
    const onRestoreDefault = vi.fn();
    render(<OverviewEmptyLayout onAdd={onAdd} onRestoreDefault={onRestoreDefault} />);
    expect(screen.getByRole("heading", { name: "На Огляді немає модулів" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Додати модуль" }));
    fireEvent.click(screen.getByRole("button", { name: "Повернути типову розкладку" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onRestoreDefault).toHaveBeenCalledTimes(1);
  });
});
