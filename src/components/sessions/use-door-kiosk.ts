"use client";

import { useMemo, useSyncExternalStore } from "react";
import { isDoorProgram, startStillValid, type DoorProgram } from "@/lib/sessions/door-program";

// Navigation can identify an older kiosk. After a login redirect, only an
// origin supplied by the browser on a message from our opener can rebind it.
function kioskOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port === "5000" &&
      !url.username &&
      !url.password &&
      (url.href === value || url.origin === value)
    )
      return url.origin;
  } catch {
    // Direct navigation and privacy policies can leave the referrer empty.
  }
  return null;
}

const LIFETIME = 5 * 60_000;
const ACK_TIMEOUT = 8_000;
const isId = (id: string) =>
  typeof id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id);
type Status = "unavailable" | "ready" | "sending" | "received" | "failed" | "expired";
type Plan = {
  organization_id: string;
  session_id: string;
  session_number: string;
  lock_version: number;
  program: DoorProgram;
};

// One window and one challenge per mounted organization. Keep the challenge
// out of React state, URLs and storage. A receipt only confirms kiosk review data.
function kioskChannel(organizationId: string) {
  let status: Status = "unavailable";
  let transmit: ((plan: Plan) => void) | undefined;

  function subscribe(changed: () => void) {
    const { protocol, hostname, port } = window.location;
    const secure =
      (protocol === "https:" && window.isSecureContext) ||
      (protocol === "http:" && hostname === "127.0.0.1" && port === "3000");
    let targetOrigin = kioskOrigin(document.referrer);
    const opener: Window | null = window.opener;
    if (
      status !== "unavailable" ||
      !secure ||
      !isId(organizationId) ||
      window.top !== window ||
      !opener ||
      opener === window ||
      opener.closed
    )
      return () => {};

    let nonce = "";
    // Either clock bounds the lifetime, including page suspension or a wall-clock correction.
    const started = Date.now();
    const monotonic = performance.now();
    const elapsed = () => Math.max(Date.now() - started, performance.now() - monotonic);
    let ackDue = Infinity;
    const timer = window.setInterval(check, 1000);

    function dispose() {
      window.removeEventListener("message", receive);
      window.removeEventListener("pagehide", expire);
      window.clearInterval(timer);
      transmit = undefined;
      nonce = "";
    }

    function update(next: Status) {
      status = next;
      if (next !== "ready" && next !== "sending") dispose();
      changed();
    }

    function expire() {
      update(nonce ? "expired" : "unavailable");
    }

    // Recheck synchronously too, since background tabs throttle timer delivery.
    function check() {
      if (elapsed() >= LIFETIME) expire();
      else if (window.opener !== opener || opener?.closed || elapsed() >= ackDue)
        update(nonce ? "failed" : "unavailable");
      else return true;
      return false;
    }

    function hello() {
      if (!targetOrigin || !opener) return;
      try {
        opener.postMessage({ type: "nexolab.door.hello" }, targetOrigin);
      } catch {
        dispose();
      }
    }

    function receive(event: MessageEvent<unknown>) {
      if (event.source !== opener || !check()) return;
      const data = event.data;
      if (!data || typeof data !== "object" || Array.isArray(data) || !("type" in data)) return;
      if (
        !targetOrigin &&
        status === "unavailable" &&
        data.type === "nexolab.door.discover" &&
        Object.keys(data).length === 1 &&
        kioskOrigin(event.origin) === event.origin
      ) {
        targetOrigin = event.origin;
        hello();
        return;
      }
      if (!targetOrigin || event.origin !== targetOrigin || !("nonce" in data)) return;
      if (
        status === "unavailable" &&
        data.type === "nexolab.door.ready" &&
        Object.keys(data).length === 3 &&
        "organization_id" in data &&
        data.organization_id === organizationId &&
        typeof data.nonce === "string" &&
        /^[0-9a-f]{32}$/.test(data.nonce)
      ) {
        nonce = data.nonce;
        update("ready");
      } else if (
        status === "sending" &&
        data.type === "nexolab.door.received" &&
        Object.keys(data).length === 2 &&
        data.nonce === nonce
      ) {
        update("received");
      }
    }

    transmit = ({ organization_id, session_id, session_number, lock_version, program }) => {
      if (status !== "ready" || !targetOrigin || !nonce || !check()) return;
      if (
        organization_id !== organizationId ||
        !isId(session_id) ||
        typeof session_number !== "string" ||
        !session_number.trim() ||
        session_number.length > 64 ||
        /[\p{Cc}\p{Bidi_Control}]/u.test(session_number) ||
        !Number.isSafeInteger(lock_version) ||
        lock_version < 1 ||
        !isDoorProgram(program) ||
        !startStillValid(program, Date.now())
      )
        return update("failed");
      ackDue = elapsed() + ACK_TIMEOUT;
      update("sending");
      try {
        opener.postMessage(
          {
            type: "nexolab.door.plan",
            nonce,
            organization_id,
            session_id,
            session_number,
            lock_version,
            program,
          },
          targetOrigin,
        );
      } catch {
        update("failed");
      }
    };
    window.addEventListener("message", receive);
    window.addEventListener("pagehide", expire);
    hello();
    return () => {
      dispose();
      if (status === "ready" || status === "sending") status = "expired";
    };
  }

  return { subscribe, snapshot: () => status, send: (plan: Plan) => transmit?.(plan) };
}

export function useDoorKiosk(organizationId: string) {
  const channel = useMemo(() => kioskChannel(organizationId), [organizationId]);
  const status = useSyncExternalStore(channel.subscribe, channel.snapshot, channel.snapshot);
  return { status, send: channel.send };
}
