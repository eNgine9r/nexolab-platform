import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const API = "https://lab.example.test";
const state = vi.hoisted(() => ({
  replace: vi.fn(),
  exchange: vi.fn(),
  offer: vi.fn(),
  remember: vi.fn(),
  decline: vi.fn(),
}));
vi.mock("@/features/security/login-navigation", () => ({ replaceAfterLogin: state.replace }));
vi.mock("@/features/security/auth-runtime", () => ({ runtimeAuthProvider: () => "local" }));
vi.mock("@/features/security/local-auth", () => ({
  exchangeGoogleSession: state.exchange,
  deviceTrustOffer: state.offer,
  rememberThisDevice: state.remember,
  declineDeviceTrustOffer: state.decline,
}));
vi.mock("@/lib/telemetry/runtime-config", () => ({
  getTelemetryRuntimeConfig: () => ({ mode: "live", apiBaseUrl: "https://lab.example.test" }),
}));

import { GoogleSessionHandoff } from "./google-session-handoff";

beforeEach(() => {
  vi.clearAllMocks();
  state.exchange.mockResolvedValue({ ok: true });
  state.offer.mockResolvedValue({ enabled: true, trustDays: 30 });
  state.remember.mockResolvedValue(null);
});

function offered() {
  return screen.findByRole("checkbox", { name: /Запам’ятати цей пристрій на 30 днів/ });
}

describe("#2505 remembering this device after Google sign-in", () => {
  it("goes straight to the monitor when there is nothing to offer", async () => {
    state.offer.mockResolvedValue(null);
    render(<GoogleSessionHandoff />);

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/"));
    expect(state.offer).toHaveBeenCalledWith(API);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(state.decline).not.toHaveBeenCalled();
    expect(state.remember).not.toHaveBeenCalled();
  });

  it("offers the choice once, switched off, without a second sign-in form", async () => {
    render(<GoogleSessionHandoff />);
    const box = await offered();

    expect(box).not.toBeChecked();
    expect(box).toHaveAccessibleDescription("Вмикайте лише на особистому ПК або телефоні.");
    expect(screen.getByRole("heading", { name: "Вхід виконано" })).toBeVisible();
    expect(screen.queryByLabelText(/Пароль/)).toBeNull();
    expect(state.replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));

    // Continuing without the tick is remembered as an answer, so the question is not repeated.
    expect(state.decline).toHaveBeenCalledOnce();
    expect(state.remember).not.toHaveBeenCalled();
    expect(state.replace).toHaveBeenCalledWith("/");
  });

  it("remembers the browser when ticked, then opens the monitor", async () => {
    render(<GoogleSessionHandoff />);
    fireEvent.click(await offered());

    fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));

    await waitFor(() => expect(state.replace).toHaveBeenCalledWith("/"));
    expect(state.remember).toHaveBeenCalledWith(API);
    expect(state.decline).not.toHaveBeenCalled();
  });

  it("says why the browser was not remembered and still lets the operator in", async () => {
    state.remember.mockResolvedValue("storage_blocked");
    render(<GoogleSessionHandoff />);
    fireEvent.click(await offered());
    fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));

    expect(await screen.findByRole("status")).toHaveTextContent("cookie заблоковано");
    expect(state.replace).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Продовжити" }));
    expect(state.replace).toHaveBeenCalledWith("/");
  });

  it("does not offer anything when Google sign-in failed", async () => {
    state.exchange.mockResolvedValue({ ok: false, reason: "forbidden" });
    render(<GoogleSessionHandoff />);

    expect(await screen.findByRole("alert")).toHaveTextContent("не має доступу до моніторингу");
    expect(state.offer).not.toHaveBeenCalled();
    expect(state.replace).not.toHaveBeenCalled();
  });
});
