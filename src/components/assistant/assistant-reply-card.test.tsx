import type React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AssistantReply } from "@/features/assistant/orchestration/orchestrate";

import { AssistantReplyCard } from "./assistant-reply-card";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const download = vi.hoisted(() => vi.fn());
vi.mock("@/features/live-dashboards/browser-download", () => ({ triggerBrowserBlobDownload: download }));

function reply(overrides: Partial<AssistantReply> = {}): AssistantReply {
  return {
    mode: "answer",
    source: "fast_mode",
    plan: { intent: "temperature_statistics" } as AssistantReply["plan"],
    text: "CoolesSlim VCC L1250 · останні 24 години\n115-2: макс 7.3 °C",
    facts: [],
    explanation: null,
    fallback: null,
    evidence: [
      {
        tool: "list_equipment",
        params: {},
        result: { items: [{ id: "cab-1", name: "CoolesSlim VCC L1250" }] },
      },
      {
        tool: "get_temperature_statistics",
        params: { equipmentId: "cab-1" },
        result: {
          items: [
            {
              compactLabel: "115-2",
              unit: "degC",
              minimum: -0.6,
              maximum: 7.25,
              average: 3.5,
              provenance: { recordCount: 8640, coveragePercent: 99, gapCount: 2 },
            },
          ],
        },
      },
    ],
    conversation: { version: 1, turns: [] },
    ...overrides,
  };
}

afterEach(() => {
  download.mockReset();
  vi.unstubAllGlobals();
});

describe("assistant answer evidence (#2285, AI-08)", () => {
  it("shows the tool results as a table with the cabinet's charts, copy and exports", () => {
    render(<AssistantReplyCard reply={reply()} />);
    const table = screen.getByTestId("assistant-evidence-table");
    expect(within(table).getByText("Статистика температури")).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Покриття, %" })).toBeInTheDocument();
    expect(within(table).getByRole("cell", { name: "7.3" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Графіки вітрини" })).toHaveAttribute(
      "href",
      "/refrigeration/cab-1?tab=graphs",
    );
    fireEvent.click(screen.getByRole("button", { name: "CSV" }));
    fireEvent.click(screen.getByRole("button", { name: "XLSX" }));
    expect(download).toHaveBeenCalledTimes(2);
    expect(download.mock.calls[0][0].filename).toMatch(/^assistant-\d{4}-\d{2}-\d{2}-\d{4}\.csv$/u);
    expect(download.mock.calls[1][0].filename).toMatch(/\.xlsx$/u);
  });

  it("copies the answer and the table, and says when copying failed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<AssistantReplyCard reply={reply()} />);
    fireEvent.click(screen.getByRole("button", { name: "Копіювати відповідь" }));
    expect(await screen.findByText("Відповідь скопійовано.")).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(reply().text);
    fireEvent.click(screen.getByRole("button", { name: "Копіювати таблицю" }));
    expect(await screen.findByText("Таблицю скопійовано.")).toBeInTheDocument();
    expect(writeText.mock.calls[1][0]).toContain("Датчик\tМін");

    writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(screen.getByRole("button", { name: "Копіювати відповідь" }));
    expect(await screen.findByText(/Не вдалося скопіювати/u)).toBeInTheDocument();
  });

  it("marks a conclusion as a draft and offers no evidence for a refusal", () => {
    const { rerender } = render(
      <AssistantReplyCard reply={reply({ plan: { intent: "conclusion" } as AssistantReply["plan"] })} />,
    );
    expect(screen.getByTestId("assistant-draft-conclusion")).toHaveTextContent("не затверджений протокол");

    rerender(<AssistantReplyCard reply={reply({ mode: "refusal", text: "Запит відхилено." })} />);
    expect(screen.queryByTestId("assistant-evidence-table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "CSV" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Графіки вітрини" })).not.toBeInTheDocument();
  });
});
