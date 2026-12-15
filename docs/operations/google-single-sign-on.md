# Google sign-in for the external monitor (#2365)

**Candidate only.** This work does not change Funnel, running services, account approvals, DNS, the private LAN entrance or any instrument. It does not resolve the historical 403 without a matching event. The existing external gateway and the offline NGINX fixture do not implement this handoff. The new gateway is an alternative entry process, never a second parallel dashboard or a public API.

## Trust and deployment contract

1. Keep the existing dedicated HTTPS origin and exact Google callback. The Node 22 gateway (`infrastructure/external-access/google-gateway.mjs` plus `entry.html`, `entry.mjs`, `app-relay.mjs`, `verified-google.mjs`) binds only to loopback port 18790. Only the approved HTTPS terminator may reach it. Require preserved Host and Origin. Confirm the private dashboard on loopback 3105, telemetry on loopback 8082 and OAuth2 Proxy on loopback 4180. If telemetry is only on an isolated container address, arrange a reviewed loopback-only route before activation. Do not expose a service port.
2. Build the dashboard with `NEXT_PUBLIC_NEXOLAB_DATA_MODE=live`, `NEXT_PUBLIC_NEXOLAB_AUTH_PROVIDER=local` and both `NEXT_PUBLIC_NEXOLAB_API_BASE_URL` and `NEXT_PUBLIC_NEXOLAB_WEBSOCKET_URL` set to `same-origin`. The external entrance is a self-contained public document with no dashboard requests, client scripts or third-party resource loads. LAN continues to use local credentials without calling Google. The external URL still requires internet for Google sign-in.
3. Use a **separate staged copy** of the restrictive `oauth2-proxy-google.example.cfg`. The only extra settings are `set_authorization_header = true` and `prompt = "select_account"`. Verify the copy with the existing Google policy checker and its explicit `--google-handoff` flag. Retain the protected exact-email allowlist, secure host-only cookie, MFA policy, callback validation and logging restrictions. Do not enable forwarding access tokens or identity headers to the dashboard. The legacy profile rejects these extra keys. The gateway never proxies the OAuth auth-request endpoint to the browser.
4. Independently confirm that the installed proxy sets a Google ID token (not an access token) in the Authorization response of its **private** auth-request endpoint, after fresh login and again after cookie renewal. Check for the presence and verified type only. Neither headers nor tokens may be printed. A missing token, stale key or unsupported proxy behavior blocks activation. The gateway checks Google public signing keys at a fixed HTTPS URL, issuer, audience, signature, expiration and verified email. Only the verified immutable subject selects an account.
5. Stage `NEXOLAB_GOOGLE_CLIENT_ID_FILE` (client ID text) and `NEXOLAB_GOOGLE_SIGNING_KEY_FILE` (dedicated Ed25519 private PEM) as protected files for the gateway only. Never reuse Google credentials or the local session signing key. The private key must be owner-only. Mount `AUTH_GOOGLE_BRIDGE_FILE` separately, read-only, to both the gateway and telemetry. Use absolute regular files, root or service ownership, no group/other writes, no links. Keep every file outside Git, UI and logs.
6. The bridge file is a JSON object with exactly two keys. `public_key` contains the corresponding Ed25519 SPKI public PEM. `bindings` maps each approved decimal Google subject string to one distinct existing local account UUID (also its local identity subject). Obtain the subject in an independently verified operator enrollment, never via an email guess or a value supplied by a browser. Start with the individually approved operator. No automatic registration or permissions changes. Missing bindings deny access. Keep the two mounted views synchronized. Removing a binding must also revoke the local sessions for that operator and close existing connections.

### Remembered browsers behind the gate (#2505)

[ADR 0015](../adr/0015-remembered-browsers-for-local-sign-in.md) lets an operator ask to be remembered on a personal browser. Behind this gateway it works under three rules, all covered by `google-gateway.test.mjs` and `app-relay.test.mjs`.

- **One cookie, on its own routes.** The relay passes `__Host-nexolab_device` to Telemetry Service only on `/api/v1/auth/device/...` and on sign-out, and never to oauth2-proxy or the dashboard. It passes a `Set-Cookie` back only for that name with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain` and a `Max-Age` of at most 30 days.
- **The same verified person.** Every state-changing device route carries a signed assertion with the audience `urn:nexolab:google-device`. The service restores a browser only when that person is still bound to the browser's account. Admission by Google alone restores nobody, and another person on a browser that holds the secret ends its trust.
- **The gate keeps its own idle rule.** The gateway marks recent use by the verified person in `__Host-nexolab_recent` for two hours (`gate-activity.mjs`). Without the marker it serves only the application shell, sign-out and a remembered browser's restore request, and only the service's 200 on that request starts a new idle period. A fresh Google sign-in starts one too.
- **A longer proxy session is optional and explicit.** With `cookie_expire = "2h"` a remembered browser needs one Google action after 2 idle hours, then continues without a second sign-in. To remove that action, stage `cookie_expire` as an approved number of hours from 24 to 720 and verify the copy with `--remembered-browser-hours N`. Keep `cookie_refresh = "15m"`. Do this only on this gateway, which applies the two-hour rule itself, and only with the owner's approval of [ADR 0015](../adr/0015-remembered-browsers-for-local-sign-in.md).
- **Back to the same page.** A signed-out navigation keeps its target in `__Host-nexolab_return` for ten minutes, and the callback returns to `/login/google?returnTo=…`. Only a path inside this site is accepted, and the dashboard checks it again.

The existing external gateway on the Raspberry Pi is not in this repository. One anonymous request on 2026-12-15 showed that it answers a signed-out request, API calls included, with a redirect to `/oauth2/start` and keeps the requested address in `rd`. So a chart link survives its Google sign-in, and the dashboard recognises that redirect instead of reporting a lost connection. Whether it passes `Cookie` and `Set-Cookie` on `/api/v1/auth/` cannot be seen without a Google session. The first sign-in with «Запам’ятати цей пристрій» on that entry answers it: the form reports when the cookie did not come back.

## Acceptance before any approved switch

- Run the external-access Vitest suite and the Google policy unittest suite. With an isolated local-auth database run the telemetry Google bridge, authorization, refresh and WebSocket tests. Keep the existing offline checks green.
- On the isolated site verify a signed-out mobile and desktop GET of the root. Confirm a single explicit Google action, no redirects for unsigned APIs, no technical errors in the page, no public app assets and a fixed callback return to `/login/google`. A valid session should resume. A missing local session gets one automatic exchange, with manual recovery if storage is blocked.
- Exercise owner-approved accounts, unknown account, wrong account, provider denial, expired cookie, mapping removal, disabled or locked local account, organization permissions, account switch, multiple tabs, logout, browser Back and refresh after expiry. Reject forged assertions, replay and cross-site POSTs. Check live graphs, WebSocket first-frame binding, image uploads, device-agent reads and reconnect. No hardware writes.
- Verify offline local sign-in, password visibility controls, organization checks, telemetry and logout with external identity unavailable. No fallback to the local password form on the external host. Record only outcomes, route class, time and safe status, never identifiers, credentials, cookies, OAuth URLs or private telemetry.
- Require separate site approval and current release/restore checks. If any verification fails, keep or restore the previous approved gateway, OAuth profile and application pair. Disable the bridge by removing the optional file setting, revoke affected sessions and repeat the LAN and access checks. No database migration is needed.

## Entrance on the existing Raspberry Pi gateway (#2380)

This narrower installation changes only the signed-out screen and its button. The existing Google gate and the separate application session stay in effect. This step does not activate the account exchange above or diagnose a provider 403. It needs no keys, account data, new listener, or application release.

With owner approval, stage the reviewed `entry.html`, `entry.mjs` and `legacy-entry.mjs` together in a private, versioned directory beside the existing user gateway. Check their digests. Save the previous gateway and check that its digest and that of its WebSocket helper still match the inspected pair. In a candidate copy, load the adapter once with Node 22.23.1 and insert its call immediately after the existing validation. The exact host guard, private auth-request guard, OAuth proxy, upstream routes and socket handler stay in place.

```js
const { handleEntry } = require("./entry-2380/legacy-entry.mjs");
// Inside the original HTTP callback, keep the original session check.
const access = await validateSession(req);
if (handleEntry(req, res, HOST, access)) return;
// Continue with the existing deny, error and allow handlers.
```

Rehearse both versions on an unused loopback port. Check anonymous GET and HEAD, origin rejection, fixed POST redirect and the real provider destination without following it. Check private API, auth-request, socket rejection, the previous sign-in route, and local availability. Stop the rehearsal. After green review and a fresh comparison, replace only the user gateway script atomically, restart its user unit and repeat checks over HTTPS. A restart can briefly interrupt external sockets. On failure restore the pinned original atomically, restart that same unit and check the original redirect and private routes. Keep the rollback copy. Record outcomes in #2380 without login URLs or session material. When the full gateway is accepted, retire this integration with the old gateway.

## First owner association, isolated rehearsal (#2382)

Use one existing, individually approved owner profile. Other users keep their own local accounts. The public entrance cannot enroll anyone. `owner-enrollment.mjs` is an operator-side preflight library. It has no public route, session issuer, database connection, proxy listener or file writer. The automated rehearsal supplies synthetic adapters. A reviewed private site adapter and owner presence are still required for a real association.

### Private operator procedure

1. Confirm the intended local profile and organization with the owner out of band. Resolve their exact canonical account and organization UUIDs on the protected host. A role, display label, email or identity row ID cannot select the account. Verify owner control of the Google account and the owner's entry in the approved named allowlist separately. Preserve the other entries. Obtain the Google client ID from protected configuration and the Ed25519 **public** key from the dedicated gateway signing pair. Keep values out of argv, URLs, output and shared history.
2. In one isolated operator process, pass these pinned inputs to `prepareOwnerBinding`. Implement `readLocal(accountId, organizationId)` with a fresh read-only snapshot on each call. Return `rows` from the query below and positive evidence of absence at both planned mount destinations as `gatewayAbsent` and `telemetryAbsent`. Treat unreadable paths, existing entries including symlinks, errors or an unknown state as a refusal. An installation with existing trust needs a separate rotation procedure.
3. The private `privateAuth(phase)` adapter must supervise the owner's fresh Google sign-in, enforce the approved restrictive provider profile and check renewal of **that same** proxy session. For each phase return only the direct, non-redirected private auth-request Response in memory. Reject any other source, another login in place of renewal or a failed renewal. Never ask for tokens or cookies, accept browser-supplied identity fields or enable header logging. Two valid tokens alone cannot establish continuity. The first proof must postdate the start of the check (whole seconds), the renewed proof must have a later issuance, and both must still be valid at confirmation. If the proxy cannot demonstrate this, leave the current site intact.
4. Use `confirmOwner()` for explicit, local operator confirmation of this selected pairing after the two checks. Recheck the local account and absence of existing trust before accepting the result. A refusal discards the attempt. No fallback association, automatic registration or retry under a different identity is allowed.
5. The private return value is an in-memory proposal. Do not print it. A separate approved site action must revalidate the selected account, protect against simultaneous creation with exclusive file creation and confirm matching protected views on both services. Never overwrite existing trust. Keep the current entrance in place until the full site acceptance above. Record only pass/fail, phase and time.

The read-only query uses two bound parameters in account, organization order. Bind them through the local database driver. Return typed booleans, never text flags. Preserve the exact field names.

```sql
SELECT a.id, i.subject, i.provider, o.id AS "organizationId",
       a.is_active AS "accountActive", i.is_active AS "identityActive",
       (a.locked_until IS NULL OR a.locked_until <= CURRENT_TIMESTAMP) AS unlocked,
       m.is_active AS "membershipActive", o.is_active AS "organizationActive",
       EXISTS (SELECT 1 FROM security_membership_roles r
                WHERE r.membership_id=m.id AND r.role='administrator') AS administrator
  FROM security_local_accounts a
  JOIN security_identities i ON i.id=a.identity_id
  JOIN security_organization_memberships m ON m.identity_id=i.id
  JOIN security_organizations o ON o.id=m.organization_id
 WHERE a.id=$1 AND o.id=$2
```

### Supervised session adapter (#2395)

Use `prepareSupervisedOwner(options, host)` from `infrastructure/external-access/private-session.mjs` for the first proposal. Use `prepareSupervisedColleague(options, host)` for subsequent individual proposals. Pass the options of the corresponding enrollment helper without `privateAuth`. The adapter provides that function, owns the private session for one attempt and returns only the frozen proposal to the trusted operator process.

The protected host integration under #2387 must provide both of these methods before an operator can use the adapter.

- `profileRevision()` must independently validate the effective restrictive handoff profile, approved roster, client, proxy instance, protected paths and exact callback routing every time. Return the same 64-character lowercase hexadecimal SHA-256 of the approved configuration and instance identity while all checks hold. Refuse unknown state. Never use a constant, a browser assertion or a template hash as site evidence. Run with a clean environment and direct loopback transport, without HTTP tracing or forwarding proxies.
- `openGoogle(url, signal)` must supervise one interactive authorization in the owner's private browser and return the exact callback URL in memory from the approved HTTPS terminator. The browser follows the Google action only. Bind this callback to the operator's single outstanding transaction. On abort, discard the pending action. Never ask a user to copy a URL, token or cookie. Do not log requests, route the callback to the ordinary gateway first or expose an enrollment endpoint. The public gateway does not implement this integration.

The adapter pins one proxy start, checks the Google destination, offline authorization request, client, scopes and state, and gives the operator five minutes to complete the interaction. It passes only the matched code and state plus the proxy's own CSRF cookie back to the fixed loopback callback. It retains the issued session privately for both authorization checks. It waits 901 seconds for the configured 15-minute refresh interval. The second response must rotate the cookie and supply a newly issued, independently verified ID token for the same subject. An unchanged cookie split into different parts is insufficient. Profile drift or any failed check discards the proposal. No second interactive login can substitute for renewal.

Run `node_modules/.bin/vitest run infrastructure/external-access/private-session.test.mjs` with synthetic keys and a simulated clock. Passing tests do not establish that the deployed provider renews ID tokens. The operator must still witness login and renewal, confirm the pairing, and verify both views under the release lock. This adapter does not mount keys, modify an account or start a listener.

### Repeat the software check

Use an isolated development checkout with dependencies already installed. The Vitest fixture uses generated keys, simulated time and a local replacement for the public-key fetch. Only synthetic associations are written to a temporary directory. The service tests use temporary SQLite databases. Neither test suite proves actual Google sign-in, renewal or recovery.

```sh
node_modules/.bin/vitest run infrastructure/external-access
python3 -m unittest discover -s tests -p 'test_nexolab_google_oauth_gate.py'
(cd services/telemetry-service && python3 -m pytest -q tests/test_google_bridge.py)
```

## Add a colleague to the private proposal (#2385)

Keep the production entrance and existing local permissions intact. Approval to use the gateway and an email on a profile do not establish the association. Each participant must personally sign in. Associate the individual owner first under #2382, then process one confirmed colleague at a time. This procedure supports an offline rehearsal and a supervised operator integration. The helper cannot log in, edit an account or install a binding.

1. Pin the previously approved owner account, immutable Google subject and exact approved address as `ownerAccountId`, `ownerSubject` and `ownerEmail`. Independently verify the selected colleague and their existing account and organization. Supply their `accountId`, `organizationId` and `allowedEmail`, the same Google client ID and public key, and the complete approved array `approvedEmails`. Never select accounts by matching email, display name, role or order.
2. In a trusted private process call `prepareColleagueBinding` from `team-enrollment.mjs`. Keep the fresh-login, same-session renewal and explicit independent `confirmOwner` requirements from #2382 for this pair. No browser input may supply the evidence. Never display, persist or transport the proofs through an issue, command line, chat or shared log.
3. Supply `queryPair(sql, values)` through a read-only database driver. Execute the provided single statement with bound parameters. Return the two rows with typed booleans from a fresh snapshot each time. The selected owner must still be an active administrator. A locked or inactive account, missing role, ambiguous identity, inactive organization or an administrator membership for the colleague in any organization stops this procedure. Review all memberships before approval because the resulting session is account-wide.
4. Supply `readViews()` from the protected host. Return `activeEmails` from a fresh check of the effective named admission list and `gatewayTrust` and `telemetryTrust` from the two protected views of the last approved proposal. Use the file policy above and fatal UTF-8 decoding. Both views must be the exact compact strings produced by `JSON.stringify(proposal)`, without a trailing line break. Never reserialize an existing input to pass the comparison. Reject unreadable, missing or uncertain evidence. The helper checks both views and the roster around each database read and compares the observations before and after confirmation.
5. The frozen return value adds one binding. Independently review it in private. Keep the previous version intact. Any future writer must acquire the exclusive site lock, recheck the approved list, database and both prior views under lock and abort on drift. A successful proposal is neither a write nor permission to switch services. The supervised host adapters and the protected release remain separate site work.

### Isolated acceptance

Run `node infrastructure/external-access/team-rehearsal.mjs` as a standalone process with Node 22. It accepts no inputs, generates temporary signing material in memory and replaces the Google key lookup inside that process. It exercises an owner, five distinct colleagues, wrong-user proof and duplicate refusal. Run the Vitest suite above for split-view, role, account, roster and concurrent-change tests. Neither command requires a production key, network, database or Google account. Before activation verify actual sign-in, renewal and local permissions following the site acceptance checklist above.
