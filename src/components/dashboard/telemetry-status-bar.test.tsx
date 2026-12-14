import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TelemetryStatusBar } from "./telemetry-status-bar";

vi.mock("@/hooks/use-display-time-zone", () => ({
  useDisplayTimeZone: () => "Europe/Kyiv",
}));

describe("TelemetryStatusBar", () => {
  it.each(["connecting", "reconnecting"] as const)("keeps the last sample visible while %s", (status) => {
    const props = {
      mode: "live" as const,
      lastCapturedAt: "2026-11-06T12:00:00Z",
      ageMs: 12_000,
      rejectedFutureSamples: 0,
      error: null,
      onRetry: vi.fn(),
    };
    const view = render(<TelemetryStatusBar {...props} status={status} />);
    expect(screen.getByText("12 с тому")).toBeVisible();
    expect(screen.queryByText("Наживо")).toBeNull();
    expect(view.container.querySelector('svg[aria-hidden="true"] path[pathLength]')).not.toBeNull();
    view.rerender(<TelemetryStatusBar {...props} status="live" />);
    expect(view.container.querySelector("path[pathLength]")).toBeNull();
    expect(screen.getByText("Наживо")).toBeVisible();
  });

  it("retains readable last-sample freshness in healthy live mode", () => {
    render(
      <TelemetryStatusBar
        mode="live"
        status="live"
        lastCapturedAt="2026-11-06T12:00:00Z"
        ageMs={12_000}
        rejectedFutureSamples={0}
        error={null}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Наживо")).toBeVisible();
    expect(screen.getByText("Актуальність:")).toBeVisible();
    expect(screen.getByText("12 с тому")).toBeVisible();
    expect(screen.getByTestId("telemetry-last-captured-at")).toHaveAttribute(
      "datetime",
      "2026-11-06T12:00:00Z",
    );
    expect(screen.queryByRole("button", { name: "Повторити" })).not.toBeInTheDocument();
  });

  it("keeps error and retry explicit and actionable", () => {
    const onRetry = vi.fn();
    render(
      <TelemetryStatusBar
        mode="live"
        status="error"
        lastCapturedAt={null}
        ageMs={null}
        rejectedFutureSamples={2}
        error={new Error("Telemetry service returned invalid JSON")}
        onRetry={onRetry}
      />,
    );

    expect(screen.getByText("Помилка")).toBeVisible();
    expect(screen.getByText("Робочі дані")).toBeVisible();
    // #2158: the state is explained in operator words; the client's own message waits under «Технічні дані»
    expect(
      screen.getByText("Сервер вимірювань недоступний або відповідає в неочікуваному форматі"),
    ).toBeVisible();
    const technical = screen.getByTestId("telemetry-status-technical");
    expect(technical).not.toHaveAttribute("open");
    expect(technical).toHaveTextContent("Технічні дані");
    expect(technical).toHaveTextContent("Telemetry service returned invalid JSON");
    expect(screen.getByText("даних ще немає")).toBeVisible();
    expect(screen.getByText("Відхилено майбутніх часових міток: 2")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Повторити" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("#2158 names a lost connection in operator words and keeps the last reading time", () => {
    render(
      <TelemetryStatusBar
        mode="live"
        status="offline"
        lastCapturedAt="2026-12-05T08:00:00Z"
        ageMs={240_000}
        rejectedFutureSamples={0}
        error={new Error("Telemetry WebSocket reconnect limit reached")}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Немає з’єднання")).toBeVisible();
    expect(
      screen.getByText("Сервер вимірювань тривалий час недоступний; останні значення збережено"),
    ).toBeVisible();
    expect(screen.getByTestId("telemetry-last-captured-at")).toHaveAttribute(
      "datetime",
      "2026-12-05T08:00:00Z",
    );
    expect(screen.getByRole("button", { name: "Повторити" })).toBeVisible();
    expect(screen.getByTestId("telemetry-status-technical")).toHaveTextContent(
      "Telemetry WebSocket reconnect limit reached",
    );
  });

  it("#2158 shows no technical block when there is no client error", () => {
    render(
      <TelemetryStatusBar
        mode="live"
        status="stale"
        lastCapturedAt="2026-12-05T08:00:00Z"
        ageMs={240_000}
        rejectedFutureSamples={0}
        error={null}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Останні значення прострочені й не вважаються актуальними")).toBeVisible();
    expect(screen.queryByTestId("telemetry-status-technical")).not.toBeInTheDocument();
  });

  it("does not promote stale data to live status", () => {
    render(
      <TelemetryStatusBar
        mode="live"
        status="stale"
        lastCapturedAt="2026-11-06T11:00:00Z"
        ageMs={60_000}
        rejectedFutureSamples={0}
        error={null}
        onRetry={vi.fn()}
      />,
    );

    expect(screen.getByText("Дані застарілі")).toBeVisible();
    expect(screen.getByText("1 хв тому")).toBeVisible();
    expect(screen.queryByText("Наживо")).not.toBeInTheDocument();
  });
});
