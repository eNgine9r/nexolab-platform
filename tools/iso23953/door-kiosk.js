// Optional classic script for the d7f21ce kiosk. Load immediately after dashboard.js.
// No controller requests. Observe the existing refresh and edit the local form only.
(() => {
  "use strict";

  const { monitorOrigin: origin, organizationId } = document.currentScript.dataset;
  const uuid = (value) =>
    typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  function trustedOrigin(value) {
    try {
      const url = new URL(value);
      return (
        url.origin === value &&
        !url.hostname.includes("*") &&
        (url.protocol === "https:" || value === "http://127.0.0.1:3000")
      );
    } catch {
      return false;
    }
  }
  const hero = document.querySelector("main .hero");
  if (
    window.top !== window ||
    location.origin !== "http://127.0.0.1:5000" ||
    !trustedOrigin(origin) ||
    !uuid(organizationId) ||
    !hero ||
    document.getElementById("nexolab-door") ||
    typeof window.syncForm !== "function" ||
    typeof window.markFormDirty !== "function"
  )
    return;

  function exact(value, keys) {
    return (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((key) => Object.hasOwn(value, key))
    );
  }
  const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
  const travel = (n) => typeof n === "number" && integer(n * 10, 0, 600);
  const fields = ["mode", "door_count", "test_duration_hours", "door_open_time_sec", "door_close_time_sec"];
  function validStart(value) {
    if (value === "") return true;
    if (typeof value !== "string" || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (zone !== "Europe/Kyiv" && zone !== "Europe/Kiev") return false;
    const [year, month, day, hour, minute] = value.split(/\D/).map(Number);
    const matches = (date) =>
      date.getFullYear() === year &&
      date.getMonth() + 1 === month &&
      date.getDate() === day &&
      date.getHours() === hour &&
      date.getMinutes() === minute;
    // Try the local offsets on either side of a possible clock change. A skipped
    // or invalid minute has no match. A repeated one has two, even if one is past.
    const wall = Date.UTC(year, month - 1, day, hour, minute);
    const dayMs = 86_400_000;
    const offsets = new Set([wall - dayMs, wall + dayMs].map((at) => new Date(at).getTimezoneOffset()));
    const candidates = Array.from(offsets, (offset) => new Date(wall + offset * 60_000)).filter(matches);
    return candidates.length === 1 && candidates[0].getTime() > Date.now();
  }
  function validReview(review) {
    return (
      exact(review, ["debug_10x", "start_local", "light_delay_minutes"]) &&
      typeof review.debug_10x === "boolean" &&
      (review.light_delay_minutes === null || integer(review.light_delay_minutes, 0, 4379)) &&
      validStart(review.start_local) &&
      (review.debug_10x || review.start_local !== "" || review.light_delay_minutes !== null)
    );
  }
  function displayStart(value) {
    if (!value) return "";
    const [date, time] = value.split("T");
    return date.split("-").reverse().join("/") + " " + time;
  }
  const delayText = (minutes) => Math.floor(minutes / 60) + " год " + (minutes % 60) + " хв";

  function validEnvelope(data, nonce) {
    const p = data?.program;
    return (
      exact(data, [
        "type",
        "nonce",
        "organization_id",
        "session_id",
        "session_number",
        "lock_version",
        "program",
      ]) &&
      data.type === "nexolab.door.plan" &&
      data.nonce === nonce &&
      data.organization_id === organizationId &&
      uuid(data.session_id) &&
      typeof data.session_number === "string" &&
      data.session_number.trim().length > 0 &&
      data.session_number.length <= 64 &&
      !/[\p{Cc}\p{Bidi_Control}]/u.test(data.session_number) &&
      integer(data.lock_version, 1, Number.MAX_SAFE_INTEGER) &&
      (exact(p, fields) || exact(p, [...fields, "review"])) &&
      (p.mode === "MT" || p.mode === "LT") &&
      integer(p.door_count, 1, 5) &&
      integer(p.test_duration_hours, 1, 168) &&
      travel(p.door_open_time_sec) &&
      travel(p.door_close_time_sec)
    );
  }

  function element(tag, id, className, text = "") {
    const node = document.createElement(tag);
    node.id = "nexolab-" + id;
    node.className = className;
    node.textContent = text;
    if (tag === "button") node.type = "button";
    return node;
  }
  const panel = element("section", "door", "panel");
  const status = element("p", "status", "hint");
  status.setAttribute("role", "status");
  const preview = element("p", "preview", "");
  preview.style.overflowWrap = "anywhere";
  const reviewBlock = element("div", "review", "");
  const warning = element(
    "strong",
    "debug-warning",
    "",
    "Увага! У програмі час тесту, руху й утримання скорочено в 10 разів.",
  );
  const consent = element("input", "review-consent", "");
  consent.type = "checkbox";
  consent.autocomplete = "off";
  const label = element("label", "review-label", "checkbox-row");
  label.append(
    consent,
    element(
      "span",
      "review-text",
      "",
      "Підтверджую параметри налагодження, розкладу й світла для заповнення форми.",
    ),
  );
  reviewBlock.append(warning, label);
  const actions = element("div", "actions", "buttons");
  const choose = element("button", "open", "secondary", "Вибрати програму");
  const fill = element("button", "fill", "primary", "Заповнити форму");
  const cancel = element("button", "cancel", "secondary", "Скасувати");
  actions.append(choose, fill, cancel);
  panel.append(
    element("p", "title", "eyebrow", "NEXOLAB · Програма дверей"),
    preview,
    reviewBlock,
    status,
    actions,
  );
  hero.after(panel);

  const lifetime = 5 * 60 * 1000;
  const prompt = "Виберіть збережену програму. Випробування запускається окремо на стенді.";
  const blocked = "Стенд не готовий. Перевірте зв’язок, двері, розклад і таймер світла.";
  const invalidReview = "Перевірте додаткові параметри, час старту й часовий пояс Києва. Форму не змінено.";
  let lastIdle;
  let pending;
  let plan;
  let expiry;
  let deadline;
  let monotonicDeadline;
  const isExpired = () => Date.now() >= deadline || performance.now() >= monotonicDeadline;
  let check;
  function reset(message) {
    clearTimeout(expiry);
    clearTimeout(check?.timer);
    pending = plan = check = null;
    status.textContent = message;
    preview.textContent = "";
    consent.checked = false;
    reviewBlock.hidden = consent.disabled = true;
    preview.hidden = fill.hidden = cancel.hidden = true;
    choose.hidden = fill.disabled = false;
  }
  reset("Очікуємо підтвердження готовності стенда.");
  choose.disabled = true;
  function dismissPending(message) {
    const popup = pending?.popup;
    reset(message);
    if (popup && !popup.closed) popup.close();
  }
  const expired = () => dismissPending("Час вичерпано. Виберіть програму ще раз.");
  function renew() {
    clearTimeout(expiry);
    deadline = Date.now() + lifetime;
    monotonicDeadline = performance.now() + lifetime;
    expiry = setTimeout(expired, lifetime);
  }
  choose.onclick = () => {
    if (pending || plan) return;
    if (!lastIdle || performance.now() - lastIdle.at >= 3000 || !fresh(lastIdle.time)) {
      choose.disabled = true;
      return reset("Свіжого стану немає. Перевірте зв’язок зі стендом.");
    }
    const popup = window.open(origin + "/doors", "_blank");
    if (!popup || popup.closed) return reset("Дозвольте відкрити вікно NEXOLAB і повторіть спробу.");
    pending = { popup, nonce: null };
    renew();
    choose.hidden = true;
    cancel.hidden = false;
    status.textContent = "У вікні NEXOLAB виберіть сесію та передайте програму протягом 5 хв.";
  };
  cancel.onclick = () => reset("Вибір скасовано. Форму не змінено.");
  consent.onchange = () => {
    if (!plan?.review) return;
    if (check && !consent.checked) return cancel.onclick();
    fill.disabled = Boolean(check) || !consent.checked;
  };
  window.addEventListener("pagehide", cancel.onclick);
  window.addEventListener("message", ({ source, origin: sender, data }) => {
    if (!pending || source !== pending.popup || sender !== origin || source.closed) return;
    if (isExpired()) return expired();
    if (exact(data, ["type"]) && data.type === "nexolab.door.hello") {
      pending.nonce ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      source.postMessage(
        { type: "nexolab.door.ready", nonce: pending.nonce, organization_id: organizationId },
        origin,
      );
      return;
    }
    if (!pending.nonce || !validEnvelope(data, pending.nonce)) return;
    if (Object.hasOwn(data.program, "review") && !validReview(data.program.review)) {
      status.textContent = invalidReview;
      return;
    }
    pending = null;
    renew();
    plan = { ...data.program };
    if (plan.review) plan.review = { ...plan.review };
    const review = plan.review;
    const seconds = (n, precision = 1) => n.toFixed(precision).replace(".", ",") + " с";
    const hold = plan.mode === "MT" ? 15 : 6;
    const lines = [
      "Сесія " + data.session_number + " · версія " + data.lock_version,
      plan.mode + " · дверей " + plan.door_count + " · " + plan.test_duration_hours + " год",
      "Відкривання " +
        seconds(plan.door_open_time_sec) +
        " · закривання " +
        seconds(plan.door_close_time_sec),
      "Утримання " + (review?.debug_10x ? seconds(hold / 10) : hold + " с"),
    ];
    if (review) {
      const { debug_10x, start_local, light_delay_minutes } = review;
      warning.hidden = !debug_10x;
      consent.checked = false;
      reviewBlock.hidden = consent.disabled = false;
      fill.disabled = true;
      lines.push(
        debug_10x
          ? "Налагодження ×10 · тривалість " +
              delayText(plan.test_duration_hours * 6) +
              " · відкривання " +
              seconds(plan.door_open_time_sec / 10, 2) +
              " · закривання " +
              seconds(plan.door_close_time_sec / 10, 2)
          : "Налагодження вимкнено",
        start_local ? "Старт " + displayStart(start_local) + " за Києвом" : "Розклад вимкнено",
        light_delay_minutes === null
          ? "Світло після тесту вимкнено"
          : "Увімкнути світло після тесту " +
              (light_delay_minutes ? "через " + delayText(light_delay_minutes) : "одразу"),
      );
      status.textContent = "Перевірте параметри протягом 5 хв. Заповнення форми не запускає тест чи таймери.";
    } else {
      status.textContent =
        "Перевірте програму протягом 5 хв. Заповнення замінить параметри форми й вимкне налагодження, розклад та таймер світла.";
    }
    preview.textContent = lines.join(" • ");
    fill.hidden = preview.hidden = false;
    source.postMessage({ type: "nexolab.door.received", nonce: data.nonce }, origin);
  });

  function idle(s) {
    return (
      ["READY", "STOPPED"].includes(s.system_status) &&
      s.modbus_connected === true &&
      s.error_message === "" &&
      s.test_running === false &&
      s.schedule_enabled === false &&
      s.schedule_status === "IDLE" &&
      s.scheduled_start === "" &&
      ["IDLE", "COMPLETED", "CANCELED"].includes(s.post_test_light_status) &&
      exact(s.doors, ["door1", "door2", "door3", "door4", "door5", "door6"]) &&
      Object.values(s.doors).every((state) => state === "closed")
    );
  }
  // Both clocks are local to this Pi. Reject delayed or pre-click poll results, even
  // when Chromium resumes a suspended page. The kiosk clock has 1 second resolution.
  function fresh(time, since = 0) {
    if (typeof time !== "string") return false;
    const two = (n) => String(n).padStart(2, "0");
    // The check is bounded to 3 s. Compare literal timestamps, including at DST changes.
    const now = Date.now();
    for (let at = Math.floor(now / 1000) * 1000; at > Math.max(since, now - 3000); at -= 1000) {
      const d = new Date(at);
      const day = [d.getDate(), d.getMonth() + 1, d.getFullYear() % 100].map(two).join("/");
      const clock = [d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join(":");
      if (time === day + " " + clock) return true;
    }
    return false;
  }
  fill.onclick = () => {
    if (!plan || check) return;
    if (isExpired()) return expired();
    if (plan.review && (!consent.checked || !validReview(plan.review))) return reset(invalidReview);
    fill.disabled = true;
    status.textContent = "Перевіряємо стан стенда…";
    check = {
      since: Date.now(),
      started: performance.now(),
      timer: setTimeout(() => reset("Свіжого стану немає. Перевірте стенд і повторіть вибір."), 3000),
    };
  };

  // Do not race a local operator action, even if the previous poll said READY.
  function interrupt(event) {
    if (panel.contains(event.target)) return;
    lastIdle = null;
    choose.disabled = true;
    if (plan || pending) cancel.onclick();
  }
  document.addEventListener("input", interrupt, true);
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest("button")) interrupt(event);
    },
    true,
  );

  const syncForm = window.syncForm;
  window.syncForm = (state) => {
    syncForm(state);
    // A monitor popup must not cover the kiosk controls during a run.
    const available = idle(state);
    lastIdle =
      available && fresh(state.server_time) ? { time: state.server_time, at: performance.now() } : null;
    const previouslyDisabled = choose.disabled;
    choose.disabled = !lastIdle;
    if (pending && !available) return dismissPending(blocked);
    if (plan?.review && !available) return reset(blocked);
    if ((pending || plan) && isExpired()) return expired();
    // A return before receipt abandons only that window's challenge. After receipt
    // the preview has its own review period and no longer depends on the popup.
    if (pending?.popup.closed) return reset(lastIdle ? prompt : blocked);
    // A sign-in redirect can replace the popup's initial referrer. Announce
    // only that this opener is waiting, on existing fresh idle polls.
    if (pending && !pending.nonce && lastIdle) {
      try {
        pending.popup.postMessage({ type: "nexolab.door.discover" }, origin);
      } catch {
        return reset(blocked);
      }
    }
    if (!plan && !pending && choose.disabled !== previouslyDisabled) {
      status.textContent = lastIdle ? prompt : blocked;
    }
    if (!check) return;
    if (Date.now() - check.since >= 3000 || performance.now() - check.started >= 3000) return expired();
    if (!available) return reset(blocked);
    if (!fresh(state.server_time, check.since)) return;
    const { review, ...basic } = plan;
    if (review && (!consent.checked || !validReview(review))) return reset(invalidReview);
    const start = review?.start_local ?? "";
    const delay = review?.light_delay_minutes ?? null;
    const values = {
      ...basic,
      debug: review?.debug_10x ?? false,
      schedule_enabled: Boolean(start),
      scheduled_start: start,
      scheduled_start_display: displayStart(start),
      post_test_light_enabled: delay !== null,
      post_test_light_delay_hours: Math.floor((delay ?? 0) / 60),
      post_test_light_delay_minutes: (delay ?? 0) % 60,
    };
    const updates = Object.entries(values).map(([key, value]) => [document.getElementById(key), value]);
    if (updates.some(([node]) => !node || node.disabled)) return reset("Перевірте версію форми стенда.");
    for (const [node, value] of updates) {
      if (typeof value === "boolean") node.checked = value;
      else node.value = String(value);
    }
    window.markFormDirty();
    reset("Форму заповнено. Перевірте значення на стенді. Випробування не запущено.");
  };
})();
