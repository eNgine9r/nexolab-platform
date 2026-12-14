// @vitest-environment node
import { readFileSync } from "node:fs";
import { Script } from "node:vm";
import { JSDOM } from "jsdom";
import { afterEach, expect, it, vi } from "vitest";

const script = new Script(readFileSync(new URL("./door-kiosk.js", import.meta.url), "utf8"));
const monitor = "https://monitor.example:4430";
const organization = "40000000-0000-4000-8000-000000000001";
const hello = { type: "nexolab.door.hello" };
const program = {
  mode: "MT",
  door_count: 5,
  test_duration_hours: 168,
  door_open_time_sec: 0.1,
  door_close_time_sec: 60,
};
const idle = {
  system_status: "READY",
  modbus_connected: true,
  error_message: "",
  schedule_status: "IDLE",
  schedule_enabled: false,
  test_running: false,
  scheduled_start: "",
  post_test_light_status: "IDLE",
  doors: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => ["door" + n, "closed"])),
  server_time: "14/12/26 14:00:01",
};
const options = ["debug", "schedule_enabled", "post_test_light_enabled"];
const schedule = [
  "scheduled_start",
  "scheduled_start_display",
  "post_test_light_delay_hours",
  "post_test_light_delay_minutes",
];

let win;
afterEach(() => {
  expect(win.fetch).not.toHaveBeenCalled();
  expect(win.postJson).not.toHaveBeenCalled();
  win.close();
  vi.useRealTimers();
});

function kiosk(origin = monitor, organizationId = organization, url = "http://127.0.0.1:5000/") {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 14, 14, 0, 0));
  const dom = new JSDOM(
    '<main><div class="hero"></div><button id="other"></button></main>' +
      [...Object.keys(program), ...schedule].map((id) => '<input value="old" id="' + id + '">').join("") +
      options.map((id) => '<input type="checkbox" checked id="' + id + '">').join(""),
    { url, runScripts: "outside-only" },
  );
  win = dom.window;
  const popup = { closed: false, postMessage: vi.fn(), close: vi.fn() };
  Object.assign(win, {
    Date,
    setTimeout,
    clearTimeout,
    open: vi.fn(() => popup),
    postJson: vi.fn(),
    fetch: vi.fn(),
    syncForm: vi.fn(),
    markFormDirty: vi.fn(),
  });
  const currentScript = win.document.createElement("script");
  Object.assign(currentScript.dataset, { monitorOrigin: origin, organizationId });
  Object.defineProperty(win.document, "currentScript", { value: currentScript });
  script.runInContext(dom.getInternalVMContext());
  const get = (id) => win.document.getElementById(id);
  const click = (id) => get("nexolab-" + id).click();
  function report(patch = {}) {
    const now = new Date();
    const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
    win.syncForm({ ...idle, server_time: "14/12/26 " + time, ...patch });
  }
  const send = (data, sender = origin, source = popup) =>
    win.dispatchEvent(new win.MessageEvent("message", { source, origin: sender, data }));
  function handshake() {
    report();
    click("open");
    send(hello);
    const nonce = popup.postMessage.mock.calls.at(-1)[0].nonce;
    return {
      type: "nexolab.door.plan",
      nonce,
      organization_id: organizationId,
      session_number: "S-42",
      session_id: "70000000-0000-4000-8000-000000000002",
      lock_version: 3,
      program,
    };
  }
  return { popup, get, click, send, handshake, report };
}

it.each([
  ["http://monitor.example"],
  ["https://*.example"],
  ["https://monitor.example/path"],
  ["https://user@monitor.example"],
  [monitor, "wrong"],
  [monitor, organization, "http://localhost:5000/"],
])("rejects bad kiosk configuration %#", (origin, id, url) => {
  const { get } = kiosk(origin, id, url);
  expect(get("nexolab-door")).toBeNull();
});

it("never opens over kiosk controls without a recent, idle and healthy sign of life", () => {
  const { click, report, get } = kiosk();
  click("open");
  for (const patch of [
    { test_running: true },
    { modbus_connected: false },
    { error_message: "fault" },
    { server_time: "" },
  ]) {
    report(patch);
    expect(get("nexolab-open").disabled).toBe(true);
    click("open");
  }
  report();
  vi.advanceTimersByTime(3000);
  click("open");
  report();
  get("other").click();
  click("open");
  expect(win.open).not.toHaveBeenCalled();
});

it("closes the pending popup and invalidates its nonce when the kiosk gets busy", () => {
  const { popup, report, get, send, handshake } = kiosk();
  const plan = handshake();
  report({ system_status: "RUNNING", test_running: true });
  expect(popup.close).toHaveBeenCalledTimes(1);
  expect(get("nexolab-open").disabled).toBe(true);
  report();
  send(plan);
  expect(get("nexolab-fill").hidden).toBe(true);
  expect(get("nexolab-open").disabled).toBe(false);
});

it("binds a one-use challenge to the opened window, exact origin and organization", () => {
  const { get, popup, click, send, report } = kiosk();
  send(hello);
  expect(win.open).not.toHaveBeenCalled();
  report();
  click("open");
  expect(win.open).toHaveBeenCalledWith(monitor + "/sessions", "_blank");
  send(hello, monitor + ".bad");
  send(hello, monitor, { postMessage: popup.postMessage });
  send({ ...hello, extra: 0 });
  expect(popup.postMessage).not.toHaveBeenCalled();
  send(hello);
  const nonce = popup.postMessage.mock.calls[0][0].nonce;
  expect(nonce).toMatch(/^[a-f0-9]{32}$/);
  send(hello);
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    { type: "nexolab.door.ready", nonce, organization_id: organization },
    monitor,
  );
  expect(get("nexolab-fill").hidden).toBe(true);
  click("cancel");
  send(hello);
  expect(popup.postMessage).toHaveBeenCalledTimes(2);
});

it("rejects malformed, cross-organization and replayed plans, then acknowledges only a valid preview", () => {
  const { get, popup, send, handshake } = kiosk();
  const plan = handshake();
  send(plan, "https://monitor.example");
  send(plan, monitor, { postMessage: popup.postMessage });
  for (const patch of [
    { nonce: "" },
    { type: "start" },
    { organization_id: plan.session_id },
    { session_id: "bad" },
    { session_number: "  " },
    { session_number: "x".repeat(65) },
    { lock_version: -1 },
    { lock_version: 0 },
    { lock_version: 0.1 },
    { extra: 1 },
    { program: null },
  ])
    send({ ...plan, ...patch });
  for (const patch of [
    { mode: "lt" },
    { door_count: 0 },
    { door_count: 6 },
    { door_count: 1.5 },
    { test_duration_hours: 169 },
    { test_duration_hours: "1" },
    { door_open_time_sec: -1 },
    { door_open_time_sec: NaN },
    { door_open_time_sec: 0.05 },
    { door_close_time_sec: 60.1 },
    { door_close_time_sec: Infinity },
    { debug: false },
  ])
    send({ ...plan, program: { ...program, ...patch } });
  expect(popup.postMessage).toHaveBeenCalledTimes(1);
  expect(get("nexolab-fill").hidden).toBe(true);
  send(plan);
  send({ ...plan, session_number: "replay" });
  send(hello);
  expect(popup.postMessage).toHaveBeenCalledTimes(2);
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    { type: "nexolab.door.received", nonce: plan.nonce },
    monitor,
  );
  expect(get("nexolab-preview").textContent).toContain("S-42");
  expect(get("mode").value).toBe("old");
});

it("keeps the preview after popup close, fills once on fresh idle status and clears timers", () => {
  const { get, popup, click, send, handshake } = kiosk();
  send(handshake());
  popup.closed = true;
  click("fill");
  win.syncForm({ ...idle, server_time: "14/12/26 14:00:00" });
  expect(get("mode").value).toBe("old");
  vi.advanceTimersByTime(1200);
  win.syncForm(idle);
  for (const [key, value] of Object.entries(program)) expect(get(key).value).toBe(String(value));
  for (const key of options) expect(get(key).checked).toBe(false);
  expect(schedule.map((key) => get(key).value)).toEqual(["", "", "0", "0"]);
  win.syncForm(idle);
  expect(win.markFormDirty).toHaveBeenCalledTimes(1);
  expect(get("nexolab-fill").hidden).toBe(true);
});

it.each([
  { system_status: "ERROR" },
  { modbus_connected: false },
  { modbus_connected: undefined },
  { error_message: "Manual operation failed" },
  { error_message: undefined },
  { test_running: true },
  { schedule_status: "WAITING" },
  { schedule_enabled: true },
  { scheduled_start: "2026-12-16T12:00" },
  { post_test_light_status: "WAITING" },
  { doors: { ...idle.doors, door2: "open" } },
  { doors: {} },
  { server_time: "14/12/26 13:55:01" },
])("fails closed on active, stale or incomplete kiosk status %#", (patch) => {
  const { get, send, handshake, click } = kiosk();
  send(handshake());
  click("fill");
  vi.advanceTimersByTime(1200);
  win.syncForm({ ...idle, ...patch });
  vi.advanceTimersByTime(2000);
  win.syncForm(idle);
  expect(win.markFormDirty).not.toHaveBeenCalled();
  expect(get("mode").value).toBe("old");
});

it("expires both phases independently and cancels a pending fill on a manual action", () => {
  const { get, send, handshake, click } = kiosk();
  const old = handshake();
  vi.advanceTimersByTime(300000);
  send(old);
  expect(get("nexolab-fill").hidden).toBe(true);
  const current = handshake();
  expect(current.nonce).not.toBe(old.nonce);
  vi.advanceTimersByTime(299000);
  send(current);
  vi.advanceTimersByTime(299000);
  expect(get("nexolab-fill").hidden).toBe(false);
  vi.advanceTimersByTime(1000);
  expect(get("nexolab-fill").hidden).toBe(true);
  vi.setSystemTime(new Date(2026, 11, 14, 14, 0, 0));
  send(handshake());
  click("fill");
  get("other").click();
  vi.advanceTimersByTime(1200);
  win.syncForm(idle);
  expect(win.markFormDirty).not.toHaveBeenCalled();
});
