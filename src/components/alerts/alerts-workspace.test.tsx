import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AlertInstance, AlertTransition } from "@/lib/alerts/types";

import { AlertsWorkspace } from "./alerts-workspace";

const mock = vi.hoisted(() => ({
  pages: [] as AlertInstance[][],
  transitions: {} as Record<string, AlertTransition[]>,
  acknowledged: [] as Array<{ id: string; reason: string }>,
}));

vi.mock("@/lib/alerts/api-client", () => ({
  createAlertIdempotencyKey: (scope: string) => `key:${scope}`,
  createAlertApiClient: () => ({
    listAlerts: async () => {
      const items = mock.pages.length > 1 ? mock.pages.shift()! : mock.pages[0];
      return { items, count: items.length, limit: 200, offset: 0, next_offset: null };
    },
    listTransitions: async (id: string) => ({
      items: mock.transitions[id] ?? [],
      count: (mock.transitions[id] ?? []).length,
      limit: 200,
      offset: 0,
      next_offset: null,
    }),
    acknowledge: async (id: string, reason: string) => {
      mock.acknowledged.push({ id, reason });
      const current = mock.pages.flat().find((item) => item.id === id)!;
      const acknowledgement: AlertTransition = {
        id: `ack-${id}`,
        alert_id: id,
        event_type: "alert_acknowledged",
        previous_state: "active",
        next_state: "acknowledged",
        actor_id: "ivan.petrenko",
        actor_source: "dashboard",
        reason,
        idempotency_key: `key:ack:${id}`,
        payload: {},
        occurred_at: "2026-12-04T08:05:00Z",
        inserted_at: "2026-12-04T08:05:00Z",
      };
      // the server history of this alert now starts with the acknowledgement
      mock.transitions[id] = [acknowledgement, ...(mock.transitions[id] ?? [])];
      return {
        alert: { ...current, state: "acknowledged" as const, lock_version: current.lock_version + 1 },
        transition: acknowledgement,
        replayed: false,
      };
    },
  }),
}));

vi.mock("@/features/overview/use-overview-alerts-read-model", () => ({
  invalidateOverviewAlertsReadModel: () => undefined,
}));

function alert(id: string, channel: string): AlertInstance {
  return {
    id,
    organization_id: "org-a",
    rule_id: "rule",
    rule_version_id: "rule-v1",
    resource_key: id,
    node_id: "edge-01",
    equipment_id: "K106",
    channel_id: channel,
    metric: "temperature.probe",
    state: "active",
    severity: "critical",
    trigger_value: 9,
    trigger_threshold: 8,
    clear_threshold: 7,
    maximum_deviation: 1,
    first_event_id: "e1",
    last_event_id: "e2",
    session_id: null,
    stage_id: null,
    binding_id: null,
    context: { unit: "degC" },
    triggered_at: "2026-12-04T08:00:00Z",
    acknowledged_at: null,
    resolved_at: null,
    closed_at: null,
    lock_version: 1,
    created_at: "2026-12-04T08:00:00Z",
    updated_at: "2026-12-04T08:00:00Z",
  };
}

function transition(alertId: string, reason: string): AlertTransition {
  return {
    id: `t-${alertId}`,
    alert_id: alertId,
    event_type: "triggered",
    previous_state: null,
    next_state: "active",
    actor_id: "system",
    actor_source: "rule",
    reason,
    idempotency_key: `k-${alertId}`,
    payload: {},
    occurred_at: "2026-12-04T08:00:00Z",
    inserted_at: "2026-12-04T08:00:00Z",
  };
}

describe("#2092 the reason and the history belong to the selected alert", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("drops the typed reason and the old history when a poll moves the selection", async () => {
    const first = alert("a1", "106-03");
    const second = alert("a2", "106-04");
    mock.pages = [[first, second], [second]];
    mock.transitions = { a1: [transition("a1", "Історія першої тривоги")], a2: [] };

    render(<AlertsWorkspace />);
    expect(await screen.findByText("Історія першої тривоги")).toBeInTheDocument();
    const textarea = screen.getByPlaceholderText("Що перевірено оператором…");
    fireEvent.change(textarea, { target: { value: "Перевірив перший датчик" } });
    expect(textarea).toHaveValue("Перевірив перший датчик");

    // another operator closed a1: the next poll no longer lists it and the selection moves to a2
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });

    expect(screen.queryByText("Історія першої тривоги")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Що перевірено оператором…")).toHaveValue("");
  });
});

describe("acceptance A11: a refresh reorders the rows while the chosen alert stays", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mock.acknowledged = [];
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the choice and the typed reason with the alert and acknowledges that alert", async () => {
    const first = alert("a1", "106-03");
    const second = alert("a2", "106-04");
    const third = alert("a3", "106-05");
    // the operator works on a2; the next poll brings a new alert on top and moves a2 to the end
    mock.pages = [
      [first, second],
      [third, first, second],
    ];
    mock.transitions = { a1: [], a2: [transition("a2", "Історія другої тривоги")], a3: [] };

    render(<AlertsWorkspace />);
    fireEvent.click(await screen.findByTestId("alert-row-a2"));
    expect(await screen.findByText("Історія другої тривоги")).toBeInTheDocument();
    const textarea = screen.getByPlaceholderText("Що перевірено оператором…");
    fireEvent.change(textarea, { target: { value: "Оглянув датчик 4, двері були відчинені" } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });

    // the list was reordered under the operator's hands
    const rows = screen.getAllByTestId(/^alert-row-/).map((row) => row.getAttribute("data-testid"));
    expect(rows).toEqual(["alert-row-a3", "alert-row-a1", "alert-row-a2"]);
    // the choice, its history and the typed reason are still those of a2
    expect(screen.getByTestId("alert-row-a2")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Історія другої тривоги")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Що перевірено оператором…")).toHaveValue(
      "Оглянув датчик 4, двері були відчинені",
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId("acknowledge-alert"));
    });

    expect(mock.acknowledged).toEqual([{ id: "a2", reason: "Оглянув датчик 4, двері були відчинені" }]);
    // the new state and the reason are shown on the acknowledged alert, not on its neighbours
    expect(await screen.findByText("Підтверджено оператором")).toBeInTheDocument();
    expect(screen.getByTestId("alert-transitions")).toHaveTextContent(
      "Оглянув датчик 4, двері були відчинені",
    );
    expect(screen.getByTestId("alert-row-a2")).toHaveTextContent("Підтверджена");
    expect(screen.getByTestId("alert-row-a1")).toHaveTextContent("Активна");
    expect(screen.getByTestId("alert-row-a3")).toHaveTextContent("Активна");
  });
});

describe("#1852 alerts use the operator's sensor names", () => {
  it("shows the user's sensor name and keeps the technical identity in the detail", async () => {
    mock.pages = [[alert("a1", "106-03")]];
    mock.transitions = { a1: [] };

    render(<AlertsWorkspace nameSources={{ userNames: { "edge-01/106-03": "Верхня полиця" } }} />);

    expect((await screen.findAllByText("K106 · Верхня полиця")).length).toBeGreaterThan(0);
    expect(screen.getByTestId("alert-technical-id")).toHaveTextContent("K106 · 106-03 · temperature.probe");
    expect(screen.queryByText("K106 / 106-03")).not.toBeInTheDocument();
  });

  it("falls back to the short automatic sensor name", async () => {
    mock.pages = [[alert("a1", "106-03")]];
    mock.transitions = { a1: [] };

    render(<AlertsWorkspace />);

    expect((await screen.findAllByText("K106 · Датчик 3")).length).toBeGreaterThan(0);
  });
});

describe("#2128 an alert reads in the operator's words", () => {
  it("names the reason with screen units, the events in words, and keeps identifiers under technical data", async () => {
    const first = alert("a1", "106-03");
    mock.pages = [[first]];
    mock.transitions = {
      a1: [
        {
          ...transition("a1", "Оглянув вітрину, двері були відчинені"),
          event_type: "alert_acknowledged",
          actor_id: "ivan.petrenko",
          actor_source: "dashboard",
          previous_state: "active",
          next_state: "acknowledged",
        },
        {
          ...transition("a1", ""),
          id: "t-a1-first",
          event_type: "alert_triggered",
          actor_id: "nexolab-alert-engine",
          actor_source: "system",
        },
      ],
    };

    render(<AlertsWorkspace />);

    // the row and the detail say why the alert exists
    expect((await screen.findAllByText("Температура 9 °C — вище межі 8 °C")).length).toBe(2);
    expect(screen.queryByText(/degC/)).not.toBeInTheDocument();
    // the history is in words: what happened and who did it
    const history = screen.getByTestId("alert-transitions");
    expect(await screen.findByText("Підтверджено оператором")).toBeInTheDocument();
    expect(history).toHaveTextContent("Тривога спрацювала");
    expect(history).toHaveTextContent("ivan.petrenko");
    expect(history).toHaveTextContent("автоматично");
    expect(history).not.toHaveTextContent("alert_acknowledged");
    expect(history).not.toHaveTextContent("nexolab-alert-engine");
    // identifiers stay reachable, but are not part of the default reading
    const technical = screen.getByText("Технічні дані").closest("details")!;
    expect(technical).not.toHaveAttribute("open");
    expect(technical).toHaveTextContent("rule-v1");
    expect(screen.getByTestId("alerts-summary")).toHaveTextContent("Усього 1");
  });
});

describe("#2130 from an alert to the chart of its sensor", () => {
  it("links an alert that still lasts to «Графіки» with its sensor and a rolling period", async () => {
    const lasting = {
      ...alert("a1", "106-03"),
      triggered_at: new Date(Date.now() - 20 * 60_000).toISOString(),
    };
    mock.pages = [[lasting]];
    mock.transitions = { a1: [] };

    render(<AlertsWorkspace />);

    const link = await screen.findByTestId("alert-history-link");
    const url = new URL(link.getAttribute("href")!, "http://nexolab.local");
    expect(url.pathname).toBe("/live");
    expect(url.searchParams.get("workspace")).toBe("explorer");
    expect(url.searchParams.get("range")).toBe("1h");
    expect(url.searchParams.getAll("compare")).toEqual(["edge-01|K106|106-03|temperature.probe|degC"]);
    expect(link).toHaveTextContent("Графік за час події");
  });

  it("explains why an old finished event has no chart link", async () => {
    const old = {
      ...alert("a1", "106-03"),
      state: "closed" as const,
      triggered_at: "2020-01-01T08:00:00Z",
      resolved_at: "2020-01-01T09:00:00Z",
      closed_at: "2020-01-01T09:30:00Z",
    };
    mock.pages = [[old]];
    mock.transitions = { a1: [] };

    render(<AlertsWorkspace />);

    expect(await screen.findByTestId("alert-history-unavailable")).toHaveTextContent(
      "Подія старша за 7 днів",
    );
    expect(screen.queryByTestId("alert-history-link")).not.toBeInTheDocument();
  });
});
