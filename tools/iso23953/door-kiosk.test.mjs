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
const review = { debug_10x: true, start_local: "2026-12-15T08:03", light_delay_minutes: 4379 };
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
  vi.unstubAllEnvs();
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
  function handshake(selected = program) {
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
      program: selected,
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

it.each([false, true])("allows a new selection on the first poll after return (paired %s)", (paired) => {
  const { popup, report, get, send, handshake, click } = kiosk();
  report();
  click("open");
  if (paired) send(hello);
  const oldNonce = popup.postMessage.mock.calls.at(-1)?.[0].nonce;
  popup.closed = true;
  report();
  expect(get("nexolab-open").hidden).toBe(false);
  expect(get("nexolab-open").disabled).toBe(false);
  expect(popup.close).not.toHaveBeenCalled();
  expect(get("mode").value).toBe("old");

  popup.closed = false;
  const plan = handshake();
  expect(win.open).toHaveBeenCalledTimes(2);
  expect(plan.nonce).not.toBe(oldNonce);
  send({ ...plan, nonce: oldNonce });
  expect(get("nexolab-fill").hidden).toBe(true);
  send(plan);
  expect(get("nexolab-fill").hidden).toBe(false);
});

it("closes only a pending window on expiry, never the window that delivered a preview", () => {
  const { popup, report, get, send, handshake } = kiosk();
  const old = handshake();
  vi.advanceTimersByTime(300000);
  expect(popup.close).toHaveBeenCalledTimes(1);
  send(old);
  expect(get("nexolab-fill").hidden).toBe(true);
  send(handshake());
  report();
  vi.advanceTimersByTime(300000);
  expect(get("nexolab-fill").hidden).toBe(true);
  expect(popup.close).toHaveBeenCalledTimes(1);
});

it("keeps discovery available across a remount and stops after cancellation", () => {
  const { popup, report, click, send } = kiosk();
  report();
  click("open");
  report({ server_time: "01/01/20 00:00:00" });
  expect(popup.postMessage).not.toHaveBeenCalled();
  report();
  expect(popup.postMessage).toHaveBeenCalledExactlyOnceWith({ type: "nexolab.door.discover" }, monitor);
  send(hello);
  const challenge = popup.postMessage.mock.calls[1][0];
  expect(challenge.type).toBe("nexolab.door.ready");
  report();
  expect(popup.postMessage).toHaveBeenLastCalledWith({ type: "nexolab.door.discover" }, monitor);
  send(hello);
  expect(popup.postMessage).toHaveBeenLastCalledWith(challenge, monitor);
  click("cancel");
  report();
  expect(popup.postMessage).toHaveBeenCalledTimes(4);
});

it("stops discovery after receipt even when the window is still open", () => {
  const { popup, report, handshake, send } = kiosk();
  const selected = handshake();
  report();
  send(selected);
  report();
  expect(popup.postMessage).toHaveBeenCalledTimes(3);
  expect(popup.postMessage).toHaveBeenLastCalledWith(
    { type: "nexolab.door.received", nonce: selected.nonce },
    monitor,
  );
});

it("binds a one-use challenge to the opened window, exact origin and organization", () => {
  const { get, popup, click, send, report } = kiosk();
  send(hello);
  expect(win.open).not.toHaveBeenCalled();
  report();
  click("open");
  expect(win.open).toHaveBeenCalledWith(monitor + "/doors", "_blank");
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
  const { get, popup, click, send, handshake, report } = kiosk();
  send(handshake());
  popup.closed = true;
  report();
  expect(get("nexolab-fill").hidden).toBe(false);
  expect(get("nexolab-review").hidden).toBe(true);
  expect(get("nexolab-review-consent").disabled).toBe(true);
  expect(get("nexolab-preview").textContent).toContain("Утримання 15 с");
  expect(get("nexolab-preview").textContent).toContain("S-42");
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

it("rejects incomplete or unsupported reviews, expired starts and both Kyiv DST anomalies", () => {
  vi.stubEnv("TZ", "Europe/Kyiv");
  const { popup, get, send, handshake } = kiosk();
  const plan = handshake();
  for (const invalid of [
    null,
    false,
    undefined,
    [],
    {},
    { debug_10x: true, start_local: "" },
    { ...review, debug_10x: 1 },
    { ...review, debug_10x: "false" },
    { ...review, start_local: null },
    { ...review, light_delay_minutes: -1 },
    { ...review, light_delay_minutes: 4380 },
    { ...review, light_delay_minutes: 0.2 },
    { ...review, light_delay_minutes: "1" },
    { ...review, light_delay_minutes: false },
    { ...review, command: "start" },
    { debug_10x: false, start_local: "", light_delay_minutes: null },
    ...[
      "2026-12-14T13:59",
      "2026-12-14T14:00",
      "2100-01-01T08:00",
      "2027-02-29T08:00",
      "2027-03-28T03:15",
      "2027-10-31T03:15",
      "2027-01-01T24:00",
      "2027-01-01T14:60",
      "2027-01-01T12:00:00",
      "2027-01-01T12:00Z",
      "2027-01-01 12:00",
    ].map((start_local) => ({ ...review, start_local })),
  ]) {
    send({ ...plan, program: { ...program, review: invalid } });
    expect(popup.postMessage).toHaveBeenCalledTimes(1);
  }
  expect(get("nexolab-review").hidden).toBe(true);
  expect(get("mode").value).toBe("old");
  expect(win.markFormDirty).not.toHaveBeenCalled();
});

it.each([
  ["MT", "1,5"],
  ["LT", "0,6"],
])(
  "previews accelerated %s and fills the existing fields only after local confirmation and a fresh poll",
  (mode, hold) => {
    vi.stubEnv("TZ", "Europe/Kyiv");
    const { popup, get, click, send, handshake, report } = kiosk();
    for (const key of options) get(key).checked = false;
    get("scheduled_start").type = "datetime-local";
    get("scheduled_start_display").readOnly = true;
    const plan = handshake({ ...program, mode, review });
    send(plan);
    expect(popup.postMessage).toHaveBeenLastCalledWith(
      { type: "nexolab.door.received", nonce: plan.nonce },
      monitor,
    );
    const preview = get("nexolab-preview").textContent;
    for (const text of [
      "Налагодження ×10",
      "Утримання " + hold + " с",
      "відкривання 0,01 с",
      "закривання 6,00 с",
      "тривалість 16 год 48 хв",
      "15/12/2026 08:03 за Києвом",
      "72 год 59 хв",
    ])
      expect(preview).toContain(text);
    expect(get("nexolab-review").hidden).toBe(false);
    expect(get("nexolab-debug-warning").hidden).toBe(false);
    expect(get("nexolab-review-consent").checked).toBe(false);
    expect(get("nexolab-fill").disabled).toBe(true);
    click("fill");
    vi.advanceTimersByTime(1100);
    report();
    expect(win.markFormDirty).not.toHaveBeenCalled();
    click("review-consent");
    expect(get("nexolab-fill").disabled).toBe(false);
    click("review-consent");
    expect(get("nexolab-fill").disabled).toBe(true);
    click("review-consent");
    expect(get("mode").value).toBe("old");
    click("fill");
    report();
    expect(win.markFormDirty).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1100);
    report();
    for (const [key, value] of Object.entries({ ...program, mode }))
      expect(get(key).value).toBe(String(value));
    for (const key of options) expect(get(key).checked).toBe(true);
    expect(schedule.map((key) => get(key).value)).toEqual([
      "2026-12-15T08:03",
      "15/12/2026 08:03",
      "72",
      "59",
    ]);
    expect(win.markFormDirty).toHaveBeenCalledTimes(1);
    expect(get("nexolab-review").hidden).toBe(true);
    expect(get("nexolab-review-consent").checked).toBe(false);
  },
);

it("rejects a schedule outside Kyiv but permits immediate light after a test with no scheduled start", () => {
  vi.stubEnv("TZ", "UTC");
  const { get, send, handshake, click, report } = kiosk();
  const plan = handshake({ ...program, review });
  send(plan);
  expect(get("nexolab-fill").hidden).toBe(true);
  expect(get("nexolab-status").textContent).toContain("часовий пояс Києва");
  send({
    ...plan,
    program: { ...program, review: { debug_10x: false, start_local: "", light_delay_minutes: 0 } },
  });
  const preview = get("nexolab-preview").textContent;
  expect(preview).toContain("Налагодження вимкнено");
  expect(preview).toContain("Розклад вимкнено");
  expect(preview).toContain("після тесту одразу");
  expect(get("nexolab-debug-warning").hidden).toBe(true);
  click("review-consent");
  click("fill");
  vi.advanceTimersByTime(1200);
  report();
  expect(options.map((key) => get(key).checked)).toEqual([false, false, true]);
  expect(schedule.map((key) => get(key).value)).toEqual(["", "", "0", "0"]);
  expect(win.markFormDirty).toHaveBeenCalledTimes(1);
});

it("fills a schedule-only programme with both light and debug off", () => {
  vi.stubEnv("TZ", "Europe/Kyiv");
  const { get, send, handshake, click, report } = kiosk();
  const selected = { debug_10x: false, start_local: "2028-02-29T00:05", light_delay_minutes: null };
  send(handshake({ ...program, review: selected }));
  expect(get("nexolab-fill").disabled).toBe(true);
  click("review-consent");
  click("fill");
  vi.advanceTimersByTime(1200);
  report();
  expect(options.map((key) => get(key).checked)).toEqual([false, true, false]);
  expect(schedule.map((key) => get(key).value)).toEqual([selected.start_local, "29/02/2028 00:05", "0", "0"]);
  expect(win.markFormDirty).toHaveBeenCalledTimes(1);
});

it("leaves every field untouched if one of the extended controls is disabled", () => {
  vi.stubEnv("TZ", "Europe/Kyiv");
  const { get, send, handshake, click, report } = kiosk();
  send(handshake({ ...program, review }));
  click("review-consent");
  click("fill");
  get("post_test_light_delay_minutes").disabled = true;
  vi.advanceTimersByTime(1200);
  report();
  expect(win.markFormDirty).not.toHaveBeenCalled();
  expect(get("mode").value).toBe("old");
  expect(schedule.map((key) => get(key).value)).toEqual(["old", "old", "old", "old"]);
  expect(get("nexolab-review-consent").checked).toBe(false);
});

it.each(["cancel", "withdraw", "busy", "timeout"])("does not reuse local consent after %s", (action) => {
  const { get, send, handshake, click, report } = kiosk();
  const selected = { ...program, review: { debug_10x: true, start_local: "", light_delay_minutes: null } };
  send(handshake(selected));
  click("review-consent");
  if (action === "cancel") click("cancel");
  if (action === "busy") report({ test_running: true });
  if (action === "timeout") vi.advanceTimersByTime(300000);
  if (action === "withdraw") {
    click("fill");
    click("review-consent");
  }
  vi.advanceTimersByTime(1200);
  report();
  expect(get("nexolab-review").hidden).toBe(true);
  expect(get("nexolab-review-consent").checked).toBe(false);
  send(handshake(selected));
  expect(get("nexolab-review").hidden).toBe(false);
  expect(get("nexolab-fill").disabled).toBe(true);
  expect(win.markFormDirty).not.toHaveBeenCalled();
});

it.each([0, 1200])(
  "refuses a start that elapses before the click or the final fresh poll (%i ms)",
  (beforeClick) => {
    vi.stubEnv("TZ", "Europe/Kiev");
    const { get, send, handshake, click, report } = kiosk();
    vi.advanceTimersByTime(59_000);
    send(handshake({ ...program, review: { ...review, start_local: "2026-12-14T14:01" } }));
    click("review-consent");
    expect(get("nexolab-fill").disabled).toBe(false);
    vi.advanceTimersByTime(beforeClick);
    click("fill");
    vi.advanceTimersByTime(1200);
    report();
    expect(get("nexolab-review").hidden).toBe(true);
    expect(get("nexolab-status").textContent).toContain("час старту");
    expect(win.markFormDirty).not.toHaveBeenCalled();
    expect(get("scheduled_start").value).toBe("old");
  },
);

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
