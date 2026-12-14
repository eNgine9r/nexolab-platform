import type React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CredentialProviderFactory,
  ToolRunnerFactory,
} from "@/features/assistant/client/use-assistant-dialogue";

import { AssistantScreen } from "./assistant-screen";
import { AssistantWorkspace } from "./assistant-workspace";

const security = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("@/hooks/use-dashboard-security", () => ({
  useDashboardSecurity: () => security.value,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/dashboard/sidebar", () => ({ Sidebar: () => null }));
vi.mock("@/components/dashboard/topbar", () => ({ Topbar: () => null }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/assistant",
}));

function statistics(compactLabel: string, minimum: number, maximum: number, average: number) {
  return {
    channelId: `rs485:${compactLabel}`,
    label: compactLabel,
    compactLabel,
    metric: "temperature",
    unit: "degC",
    minimum,
    maximum,
    average,
    validCount: 8600,
    invalidCount: 0,
    provenance: { recordCount: 8640, coveragePercent: 99, gapCount: 0, gapTotalSeconds: 0 },
  };
}

function fakeRunner(options: { hang?: boolean } = {}) {
  const calls: string[] = [];
  const createRunner: ToolRunnerFactory = (context) => async (name) => {
    calls.push(name);
    if (name === "list_equipment") {
      return {
        status: "available",
        items: [
          { id: "cab-1", code: "CS", name: "CoolesSlim VCC L1250" },
          { id: "cab-2", code: "OC", name: "OtherCabinet" },
        ],
      };
    }
    if (options.hang) {
      return new Promise((_, reject) =>
        context.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
      );
    }
    switch (name) {
      case "get_current_readings":
        return {
          status: "available",
          items: [
            {
              channelId: "rs485:115-1",
              label: "DIX-115-T01",
              compactLabel: "115-1",
              metric: "temperature",
              unit: "degC",
              value: 4.2,
              quality: "valid",
              capturedAt: "2026-12-11T11:59:55Z",
              fresh: true,
            },
          ],
        };
      case "get_temperature_statistics":
      case "get_data_quality":
        return {
          status: "available",
          items: [statistics("115-1", 2.1, 6.8, 4.1), statistics("115-2", -0.6, 7.3, 3.5)],
        };
      default:
        return { status: "available", items: [], total: 0 };
    }
  };
  return { createRunner, calls };
}

// a fixed signed-in user: the runtime provider would refresh a local token here
const credentials: CredentialProviderFactory = () => () => ({
  accessToken: "token",
  organizationId: "lab-a",
});

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_API_BASE_URL", "http://127.0.0.1:8082");
  // #2288: these tests use a build with the assistant turned on
  vi.stubEnv("NEXT_PUBLIC_NEXOLAB_ASSISTANT", "on");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("«AI Асистент» page (#2284, AI-07)", () => {
  it("is off unless the build turns it on, and reads nothing then (#2288)", () => {
    vi.stubEnv("NEXT_PUBLIC_NEXOLAB_ASSISTANT", "");
    const { createRunner, calls } = fakeRunner();
    security.value = {
      mode: "live",
      state: "ready",
      session: { identity: { id: "user-1" } },
      membership: { organizationId: "lab-a", permissions: ["dashboard.read", "telemetry.read"] },
    };
    render(<AssistantScreen createRunner={createRunner} credentialProvider={credentials} />);
    expect(screen.getByText("AI Асистент вимкнено на цій установці")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-workspace")).not.toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("shows no assistant in demo mode", () => {
    security.value = { mode: "demo", state: "demo", session: null, membership: null };
    render(<AssistantScreen />);
    expect(screen.getByText("AI Асистент доступний лише після входу в локальну систему")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-workspace")).not.toBeInTheDocument();
  });

  it("re-checks access: without equipment and telemetry reading nothing is asked", () => {
    security.value = {
      mode: "live",
      state: "ready",
      session: { identity: { id: "user-1" } },
      membership: { organizationId: "lab-a", permissions: ["dashboard.read"] },
    };
    render(<AssistantScreen />);
    expect(screen.getByText("Немає доступу до AI Асистента")).toBeInTheDocument();
    expect(screen.queryByTestId("assistant-workspace")).not.toBeInTheDocument();
  });

  it("shows the local model's real state and lets an accepted, ready model only explain checked facts (#2442)", async () => {
    const { createRunner } = fakeRunner();
    security.value = {
      mode: "live",
      state: "ready",
      session: { identity: { id: "user-1" } },
      membership: { organizationId: "lab-a", permissions: ["dashboard.read", "telemetry.read"] },
    };
    const explanations = ["Температура трималася від 2.1 до 6.8 °C.", "Температура сягала 99 °C."];
    const requests: { url: string; init?: RequestInit }[] = [];
    const runtimeFetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(url), init });
      if (String(url) === "/api/assistant/runtime") {
        return Response.json({
          state: "ready",
          runtimeVersion: "nexolab-ai-runtime/2",
          engine: "llama.cpp llama-server",
          model: { file: "candidate.gguf", sha256: "a".repeat(64), sizeBytes: 1024, accepted: true },
          reasons: [],
          checkedAt: "2026-12-14T10:00:00.000Z",
        });
      }
      return Response.json({ text: explanations.shift() });
    }) as typeof fetch;
    render(
      <AssistantScreen
        createRunner={createRunner}
        credentialProvider={credentials}
        runtimeFetch={runtimeFetch}
      />,
    );
    await waitFor(() =>
      expect(screen.getByTestId("assistant-status")).toHaveTextContent("Локальна модель готова"),
    );
    expect(screen.getByTestId("assistant-status")).toHaveTextContent("candidate.gguf");

    const input = screen.getByLabelText("Запитання");
    fireEvent.change(input, { target: { value: "Проаналізуй температуру вітрини CoolesSlim за добу" } });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    await screen.findByText(/Пояснення згенеровано локальною моделлю/u);
    const explain = requests.find((request) => request.url === "/api/assistant/explain");
    expect(explain?.init?.method).toBe("POST");
    expect((explain?.init?.headers as Record<string, string>).Authorization).toBe("Bearer token");
    // the model receives the checked facts and the fixed instructions only, never tools or credentials in the body
    const body = JSON.parse(String(explain?.init?.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["facts", "instructions", "lang", "question"]);

    // an explanation with a number that is not in the facts is never shown: the facts are
    fireEvent.change(screen.getByLabelText("Запитання"), {
      target: { value: "Проаналізуй температуру вітрини CoolesSlim за добу" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    await waitFor(() => expect(screen.getAllByTestId("assistant-entry")).toHaveLength(2));
    await waitFor(() =>
      expect(screen.getAllByTestId("assistant-entry")[1]).toHaveTextContent("Факти з інструментів"),
    );
    expect(screen.getAllByTestId("assistant-entry")[1]).not.toHaveTextContent("99 °C");
  });

  it("keeps the dialogue while the same session is revalidated (#2284 review)", async () => {
    const { createRunner } = fakeRunner();
    const ready = {
      mode: "live",
      state: "ready",
      session: { identity: { id: "user-1" } },
      membership: { organizationId: "lab-a", permissions: ["dashboard.read", "telemetry.read"] },
    };
    security.value = ready;
    const { rerender } = render(
      <AssistantScreen createRunner={createRunner} credentialProvider={credentials} />,
    );
    const input = screen.getByLabelText("Запитання");
    fireEvent.change(input, { target: { value: "Яка максимальна температура за добу?" } });

    security.value = { ...ready, state: "loading" };
    rerender(<AssistantScreen createRunner={createRunner} credentialProvider={credentials} />);
    expect(screen.getByTestId("assistant-workspace")).toBeInTheDocument();
    expect(screen.getByLabelText("Запитання")).toHaveValue("Яка максимальна температура за добу?");

    // another user starts afresh
    security.value = { ...ready, session: { identity: { id: "user-2" } } };
    rerender(<AssistantScreen createRunner={createRunner} credentialProvider={credentials} />);
    expect(screen.getByLabelText("Запитання")).toHaveValue("");
  });

  it("answers with Fast Mode for the selected cabinet and names the source", async () => {
    const { createRunner, calls } = fakeRunner();
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId="cab-1"
        createRunner={createRunner}
      />,
    );
    const select = screen.getByLabelText("Обладнання");
    await waitFor(() => expect(select).toHaveValue("cab-1"));
    expect(screen.getByTestId("assistant-status")).toHaveTextContent("без мовної моделі");

    fireEvent.change(screen.getByLabelText("Запитання"), {
      target: { value: "Яка максимальна температура за добу?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));

    const reply = await screen.findByTestId("assistant-reply");
    expect(reply).toHaveAttribute("data-mode", "answer");
    expect(within(reply).getByTestId("assistant-reply-status")).toHaveTextContent("Відповідь");
    expect(reply).toHaveTextContent("Швидкий режим");
    expect(within(reply).getByTestId("assistant-reply-text")).toHaveTextContent("115-2: макс 7.3 °C");
    expect(calls).toContain("get_temperature_statistics");
  });

  it("refuses a command without calling a tool and offers only permitted suggestions", async () => {
    const { createRunner, calls } = fakeRunner();
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId={null}
        createRunner={createRunner}
      />,
    );
    await waitFor(() => expect(calls).toEqual(["list_equipment"]));
    expect(screen.queryByRole("button", { name: "Які зараз активні тривоги?" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Запитання"), { target: { value: "Встанови уставку 4 °C" } });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    const reply = await screen.findByTestId("assistant-reply");
    expect(reply).toHaveAttribute("data-mode", "refusal");
    expect(within(reply).getByTestId("assistant-reply-status")).toHaveTextContent("Відхилено");
    expect(calls).toEqual(["list_equipment"]);
  });

  it("adds a period to the question and starts a new dialogue", async () => {
    const { createRunner } = fakeRunner();
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId="cab-1"
        createRunner={createRunner}
      />,
    );
    const input = screen.getByLabelText("Запитання");
    fireEvent.change(input, { target: { value: "Яка максимальна температура?" } });
    fireEvent.click(screen.getByRole("button", { name: "1 година" }));
    expect(input).toHaveValue("Яка максимальна температура за останню годину?");

    fireEvent.click(screen.getByRole("button", { name: "Яка зараз температура на всіх датчиках?" }));
    await screen.findByTestId("assistant-reply");
    fireEvent.click(screen.getByRole("button", { name: "Новий діалог" }));
    expect(screen.queryByTestId("assistant-entry")).not.toBeInTheDocument();
  });

  it("does not carry the previous cabinet over to a newly selected one (#2284 review)", async () => {
    const { createRunner } = fakeRunner();
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId="cab-1"
        createRunner={createRunner}
      />,
    );
    const select = screen.getByLabelText("Обладнання");
    await waitFor(() => expect(select).toHaveValue("cab-1"));
    const input = screen.getByLabelText("Запитання");
    fireEvent.change(input, { target: { value: "Яка максимальна температура за добу?" } });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    await screen.findByTestId("assistant-reply");

    fireEvent.change(select, { target: { value: "cab-2" } });
    fireEvent.change(input, { target: { value: "а за останню годину?" } });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    await waitFor(() => expect(screen.getAllByTestId("assistant-reply")).toHaveLength(2));
    // the follow-up has no previous question for the new cabinet, so it is not answered about the old one
    expect(screen.getAllByTestId("assistant-reply")[1]).toHaveAttribute("data-mode", "clarification");
  });

  it("stops a request about the previous cabinet when another is selected (#2284 review)", async () => {
    const { createRunner } = fakeRunner({ hang: true });
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId="cab-1"
        createRunner={createRunner}
      />,
    );
    const select = screen.getByLabelText("Обладнання");
    await waitFor(() => expect(select).toHaveValue("cab-1"));
    fireEvent.change(screen.getByLabelText("Запитання"), {
      target: { value: "Яка максимальна температура за добу?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    await screen.findByRole("button", { name: "Зупинити" });
    fireEvent.change(select, { target: { value: "cab-2" } });
    expect(await screen.findByTestId("assistant-error")).toHaveTextContent("Запит зупинено.");
    expect(select).toHaveValue("cab-2");
    expect(screen.queryByRole("button", { name: "Зупинити" })).not.toBeInTheDocument();
  });

  it("stops a request that is still reading", async () => {
    const { createRunner } = fakeRunner({ hang: true });
    render(
      <AssistantWorkspace
        permissions={["dashboard.read", "telemetry.read"]}
        organizationId="lab-a"
        credentialProvider={credentials}
        initialEquipmentId="cab-1"
        createRunner={createRunner}
      />,
    );
    await waitFor(() => expect(screen.getByLabelText("Обладнання")).toHaveValue("cab-1"));
    fireEvent.change(screen.getByLabelText("Запитання"), {
      target: { value: "Яка максимальна температура за добу?" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Надіслати" }));
    fireEvent.click(await screen.findByRole("button", { name: "Зупинити" }));
    expect(await screen.findByTestId("assistant-error")).toHaveTextContent("Запит зупинено.");
  });
});
