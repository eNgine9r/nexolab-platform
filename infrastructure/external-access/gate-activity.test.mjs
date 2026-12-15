// @vitest-environment node
import { test } from "vitest";
import { strict as assert } from "node:assert";
import {
  ACTIVITY_COOKIE,
  IDLE_SECONDS,
  RETURN_COOKIE,
  createActivity,
  keepReturn,
  keptReturn,
  returnTarget,
} from "./gate-activity.mjs";

const origin = "https://lab.invalid";
const secret = Buffer.alloc(32, 3);

test("#2505 the idle period is two hours, bound to one person and to this gateway's key", () => {
  let clock = 1_800_000_000_000;
  const activity = createActivity(secret, () => clock);
  const line = activity.issue("125890");
  assert.match(
    line,
    /^__Host-nexolab_recent=v1\.1800007200\.[A-Za-z0-9_-]{43}; Max-Age=7200; Path=\/; Secure; HttpOnly; SameSite=Lax$/,
  );
  assert.equal(IDLE_SECONDS, 7200);
  const marker = line.split(";")[0];

  assert.equal(activity.check(marker, "125890"), "current");
  assert.equal(activity.check("other=1; " + marker + "; more=2", "125890"), "current");
  clock += 299_000;
  assert.equal(activity.check(marker, "125890"), "current");
  clock += 2_000;
  assert.equal(activity.check(marker, "125890"), "renew");
  clock = 1_800_000_000_000 + 7_199_000;
  assert.equal(activity.check(marker, "125890"), "renew");
  clock += 1_000;
  assert.equal(activity.check(marker, "125890"), null);

  clock = 1_800_000_000_000;
  assert.equal(activity.check(marker, "125891"), null);
  assert.equal(activity.check(marker, ""), null);
  assert.equal(activity.check(marker + "; " + marker, "125890"), null);
  assert.equal(activity.check(marker.replace("v1.1800007200", "v1.1800009999"), "125890"), null);
  assert.equal(activity.check(marker.slice(0, -1) + (marker.endsWith("A") ? "B" : "A"), "125890"), null);
  assert.equal(activity.check(undefined, "125890"), null);
  assert.equal(createActivity(Buffer.alloc(32, 4), () => clock).check(marker, "125890"), null);
  // A marker dated further ahead than one idle period was not issued by this gateway's clock.
  const ahead = createActivity(secret, () => clock + 60_000)
    .issue("125890")
    .split(";")[0];
  assert.equal(activity.check(ahead, "125890"), null);

  assert.equal(activity.clear, ACTIVITY_COOKIE + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax");
  assert.throws(() => createActivity(Buffer.alloc(16)));
  assert.throws(() => createActivity("0".repeat(64)));
  assert.throws(() => activity.issue(""));
});

test("#2505 only a page of this site can be a return address", () => {
  for (const good of [
    "/live",
    "/live?workspace=explorer&range=24h",
    "/refrigeration/7f1c?compare=a&compare=b&range=7d",
    "/reports/00000000-0000-0000-0000-000000000001",
    "/settings?tab=general",
  ]) {
    assert.equal(returnTarget(good, origin), good);
  }
  for (const bad of [
    undefined,
    "",
    "/",
    "/?x=1",
    "live",
    "//elsewhere.invalid/live",
    "https://elsewhere.invalid/live",
    "/\\elsewhere.invalid",
    "/live#chart",
    "/live\n",
    "/live page",
    "/a//b",
    "/a/%2e%2e/api",
    "/a%2fb",
    "/a%5cb",
    "/a%2500",
    "/a/../live",
    "/login",
    "/login/google",
    "/LOGIN?x=1",
    "/api/v1/auth/session",
    "/_next/static/chunk.js",
    "/oauth2/start",
    "/auth/google/start",
    "/" + "a".repeat(1024),
  ]) {
    assert.equal(returnTarget(bad, origin), null, String(bad));
  }
});

test("#2505 the kept return address is short-lived, host-only and validated when read", () => {
  const chart = "/live?workspace=explorer&range=24h";
  const line = keepReturn(chart);
  assert.equal(
    line,
    RETURN_COOKIE +
      "=" +
      Buffer.from(chart).toString("base64url") +
      "; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Lax",
  );
  assert.equal(keepReturn(null), RETURN_COOKIE + "=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax");
  const pair = line.split(";")[0];
  assert.equal(keptReturn("a=b; " + pair, origin), chart);
  assert.equal(keptReturn(pair + "; " + pair, origin), null);
  assert.equal(keptReturn(RETURN_COOKIE + "=", origin), null);
  assert.equal(keptReturn(RETURN_COOKIE + "=%2Flive", origin), null);
  assert.equal(keptReturn(undefined, origin), null);
  for (const forged of ["//elsewhere.invalid", "https://elsewhere.invalid/", "/api/v1/x", "/login", "/"]) {
    assert.equal(keptReturn(keepReturn(forged).split(";")[0], origin), null, forged);
  }
});
