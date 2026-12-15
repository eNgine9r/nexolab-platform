# ADR 0015: Remembered browsers for local operator sign-in

- Status: Proposed
- Date: 2026-12-15
- Decision owners: Product Owner, NEXOLAB engineering
- Profile: `LOCAL_LAN`
- Work Package: Issue #2505
- Extends: [ADR 0009](0009-local-operator-authentication.md). Nothing in it is withdrawn.

The code is merged switched off. Two points need the Product Owner's decision before a site release: the trust period (the proposal is 30 days) and the lifetime of the Google gate session. Both are listed under [Open decisions](#open-decisions).

## Context

An operator reported having to sign in again after idle time. The duration, the screen and the cause on the site are not established: see the limit of the evidence in [the security record](../security/trusted-browser-sessions.md#what-was-reproduced).

Reading the code of `main` at `0097aa3e` and reproducing it in tests gives three independent causes. Each one alone produces a sign-in.

| Layer                           | What ends                                             | When                                                 |
| ------------------------------- | ----------------------------------------------------- | ---------------------------------------------------- |
| Browser tab                     | Both tokens live in `sessionStorage` only (ADR 0009). | When the last tab or the browser closes.             |
| Telemetry Service local session | The refresh session expires after an idle window.     | 8 hours without a refresh (`28800` s by default).    |
| Google gate on the HTTPS entry  | The oauth2-proxy cookie expires.                      | 2 hours without a request, by the repository policy. |

The short access token (5 minutes) is not a cause. It is refreshed silently while the two layers below it hold.

So «close the monitor on Friday, open the same graph on Monday» cannot work today on any entry: the tab state is gone, and the server session ended on Friday night.

## Decision

An operator may ask Telemetry Service to remember **one browser profile, for one account, on one entry address**, for a bounded period counted from an explicit sign-in.

1. **Opt-in at an explicit sign-in.** The local form has «Запам’ятати цей пристрій на N днів», unchecked by default. Google sign-in has no form, so the same choice is offered once after the first successful sign-in and can be made later from «Мої пристрої» for a short time after signing in.
2. **A separate random secret, held by the browser in a cookie only.**
   - Name `__Host-nexolab_device`, with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, and `Max-Age` equal to the time left.
   - Script cannot read it. Nothing that grants access is written to Web Storage, IndexedDB, a URL, a log or a report.
   - `localStorage` keeps one non-secret hint (account subject and expiry) so that an ordinary browser never asks for a restore.
3. **The server stores a hash and the binding.** Table `security_trusted_devices` holds the SHA-256 of the current secret, the account, the entry origin, how the operator signed in, a coarse browser and system label for the list, the absolute expiry and the revocation state. Sessions gain a nullable link to the row.
4. **One atomic exchange per rotation.** `POST /api/v1/auth/device/restore` swaps the presented secret for its successor under a row lock and a compare-and-swap, and opens one short session.
   - The successor is derived from the presented secret with a server key, like the refresh token in ADR 0009. A lost response repeated within 30 seconds gets the same successor and the same session.
   - The previous secret presented later, or any other secret for that device, revokes the device and its sessions.
5. **The limit is absolute and server-side.** `expires_at` is set from the explicit sign-in and never moves. Rotation, refresh and background traffic do not extend it. After it, remembering needs a new explicit choice.
6. **Short sessions are unchanged.** Access tokens stay at 5 minutes, the `sid` check, refresh rotation and the 30-second recovery window stay as they are, and no timeout is raised. There is no keep-alive traffic.
7. **Every end of trust is enforced by the server.**
   - Sign-out on a browser revokes its trust and the sessions opened from it.
   - «Мої пристрої» lists own sessions and remembered browsers, ends one row, or ends all others.
   - Password reset, disabling an account and «sign out everywhere» revoke all remembered browsers of the account.
   - An open WebSocket re-checks its session, rights and Google binding every 15 seconds. It is closed when the session is revoked, the account is disabled or the rights or the binding are gone. The idle window alone does not close a stream that stayed open: the stream is the use, as before this change. A request or a new connection still needs a session that has not expired. A session with an open stream stays in «Мої пристрої» for as long as the stream runs, so it can always be ended there.
   - When the server ends a stream this way, the page asks for the session once more, which restores a remembered browser, and resumes one stream from the last sample. If no session comes back, the page checks access and shows the sign-in.
8. **Off by default.** `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=0` issues nothing and refuses every cookie. The maximum the service accepts is 30 days.

## Trust boundaries

- **Proof of the browser** is the secret alone. The IP address, the network, the MAC address, the operating system, the User-Agent and any fingerprint are never evidence. A change of network does not end trust; another browser, another profile or cleared cookies do.
- **Address.** The secret is issued and accepted only when the browser's `Origin` is `https://` and names the host the request was served for, and Fetch Metadata does not report another site. The stored origin must match on every restore. Trust does not move between addresses.
- **Plain HTTP.** The LAN entry without TLS keeps the ordinary session. The service issues no secret there and the form says why.
- **CSRF.** Cookie-authenticated routes need the same-origin check above and are useless to another site, because `SameSite=Strict` keeps the cookie home and the answer is not readable cross-origin. Routes that list or change devices need the bearer access token, and an operator can touch only their own rows.
- **Google.** The gate stays in front and is not weakened.
  - A browser remembered after Google sign-in is restored only when the gateway vouches for the same person on that request, with a signed assertion of the new audience `urn:nexolab:google-device` checked against the current bridge binding.
  - A gateway identity that differs from the browser's account ends that browser's trust. Admission by Google alone never restores anyone's session.
  - The gateway relays the device cookie only on the device routes and sign-out, never to the identity provider or the dashboard, and passes back only a `Set-Cookie` that kept every attribute.
- **Remembering after sign-in.** The request must carry both tokens of a session that an explicit sign-in created in the last 15 minutes. A stolen 5-minute access token alone cannot be turned into a remembered browser.
- **Rights.** Roles and organizations are resolved by the server on each request, so a restored session gets the current rights. An account without an active membership is denied with 403 and its cookie is left intact.
- **Attempts.** Failed restores are limited per device and in total. The limit bounds noise. The secret has at least 256 bits, so guessing it is infeasible with or without the limit.

## The Google entry

The gate stays the first check on the HTTPS entry. Three additions make a remembered browser useful behind it.

### Back to the same page

Google returns to one fixed address, so the page an operator was opening has to be kept on this side.

- The handoff link names the page as `/login/google?returnTo=…`. The tab keeps that address for ten minutes, because Google may ask for one more action and then returns without it.
- The candidate gateway keeps the target of a signed-out navigation in `__Host-nexolab_return` for ten minutes and hands it to the handoff page after the callback. The cookie is `Secure`, `HttpOnly`, `SameSite=Lax`, host-only.
- Both sides accept only a path inside this site, never `/login`, `/api`, `/_next`, `/oauth2` or `/auth`, and the application checks the path again before it navigates.

### A gateway that redirects instead of refusing

The gateway on the site answers a signed-out request with a redirect to its own sign-in and keeps the requested address, API calls included. This was observed on 2026-12-15 with one anonymous request, the same one any visitor can send. A script cannot follow that redirect, so an open page used to see only a failed request.

The page now asks one same-origin question that changes nothing. A redirect in reply means the gateway wants its sign-in. The page then loads the same address once, and the gateway brings the operator back to it. A tab does this at most once in five minutes. After that it shows «Сеанс входу завершився» with one button, never a loop.

### The gate window for remembered browsers

**Prepared and tested. Not approved and not active.**

With `cookie_expire = "2h"` the proxy session ends after two idle hours for every browser, remembered or not. To let a remembered browser pass after a weekend, the proxy session has to live longer. That must not help anyone else, so the two-hour rule moves from the proxy cookie to the gateway.

- **Proxy.** `cookie_expire` may be raised to an approved whole number of hours from 24 to 720. `cookie_refresh` stays at 15 minutes, so Google confirms the account on every use. `scripts/inspection/nexolab_google_oauth_gate.py` accepts the longer value only with `--remembered-browser-hours N`, and nothing else in the profile may change with it. The shipped example keeps `2h`.
- **Gateway.** `infrastructure/external-access/gate-activity.mjs` issues `__Host-nexolab_recent`: an HMAC over the verified Google subject and an expiry two hours ahead, keyed from the gateway's private key. It is renewed at most every five minutes of use. It is not a credential and carries no identity.
- **Without the marker** the gateway serves the application shell, sign-out and one request: `POST /api/v1/auth/device/restore` that carries a device cookie. Everything else gets 401, the live stream included. Only the service's 200 on that restore, or a fresh Google sign-in, starts a new idle period.
- **Result.** After two idle hours a browser that was not remembered goes through Google exactly as today. A remembered browser continues without any action until its trust ends, and the service still restores it only for the same verified person.

The candidate gateway applies the rule always, so it is safe with either proxy setting. The gateway that runs on the site today has no such rule. With a longer proxy session there, every browser that passed Google would pass the gate for that long, and only the application sign-in would stand behind it. A longer session on the site therefore needs the owner's explicit approval, and the rule in the entry gateway first.

## Consequences

### Positive

- On an HTTPS entry a remembered personal browser reopens the graph without a sign-in for up to the trust period, also after the browser or the service restarted.
- Revocation is immediate and visible to the operator, per browser.
- A shared PC keeps today's behaviour unless someone ticks the box there.
- LAN operation needs no internet: every check is local.

### Costs and risks

- A stolen browser profile gives access until the device is revoked or the period ends. The mitigations are the opt-in, the hint on the form, the bounded period, reuse detection and the device list.
- One more table and two nullable columns. An older service image ignores them.
- The service now reads the `Origin` and `Host` headers for these routes. A reverse proxy that hides the port from `Host` makes the feature unavailable on that address (it fails closed).
- A database restored from an old backup would bring back revoked trust. See [Backup and restore](#backup-and-restore).
- The per-worker attempt limit is in memory.

## Backup and restore

`AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE` is an operator-set floor kept in the environment file, outside the database. Trust created before it is refused. After restoring PostgreSQL from a backup, set it to the restore time before starting the service: every remembered browser then needs one sign-in, and nothing revoked after the backup comes back. `python -m app.security.local_cli revoke-trusted-devices --all` does the same inside the database.

Restored short sessions need no such floor: a backup older than the 8-hour idle window contains only expired ones.

## Rollback

- **Configuration:** set `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=0` and restart the service. Old cookies are refused and cleared; operators sign in as before.
- **Service image:** the previous image ignores the new table and columns.
- **Schema:** migration `20261215_0047` is additive. Its downgrade drops the table and the two columns and leaves accounts, sessions, memberships and audit records untouched.

## Rejected alternatives

- **Keep the refresh token in `localStorage`.** A persistent bearer secret readable by any script on the origin. ADR 0009 excluded it and this ADR keeps that.
- **Raise the refresh idle window to days.** It lengthens every session, including the ones on shared PCs, and still loses the tab state when the browser closes.
- **Recognize the device by IP address, User-Agent or a fingerprint.** These identify nothing and can be copied.
- **Keep the session alive with background requests.** It hides idle time from the server and fails as soon as the laptop sleeps.
- **Let the Google gate stand in for the local session.** The gate admits a person; it does not prove which local account a browser was remembered for.

## Open decisions

1. **Trust period.** The proposal is 30 days from the explicit sign-in (`AUTH_LOCAL_TRUSTED_DEVICE_SECONDS=2592000`). The owner fixes the value before a site release.
2. **Gate window for remembered browsers.** The mechanism and its policy check are described in «The Google entry» above. Until the owner approves a window and the site gateway applies the two-hour rule itself, the proxy session stays at `2h`: after two idle hours the Google entry asks for one Google action and returns to the same page, and the local password is not asked on a remembered browser. «After the weekend without any action» on the Google entry stays **open** until then. Two facts need site evidence before approval: that Google renews the session after a long idle time, and that the installed proxy checks the allowlist on every request.
3. **Entry over HTTPS for the LAN.** The plain-HTTP LAN entry cannot remember a browser. Offering it there needs TLS on that entry, which is outside this Work Package.

## Verification

The decision is accepted only with evidence for:

- migration upgrade and downgrade on PostgreSQL, with accounts and sessions preserved;
- one rotation and one session for concurrent tabs, on PostgreSQL;
- restore before the limit at each idle boundary, refusal from the limit, and no extension by use;
- refusal without the choice, from another profile, after cleared cookies and from another site;
- revocation of one browser from another, with the API and the WebSocket closed for the first and kept for the second;
- no access for another operator's rows, after lost rights, after sign-out and from history;
- `Set-Cookie` attributes and the cookie relay in both directions at each gateway;
- a real browser profile closed and reopened on an HTTPS entry, in Chromium and WebKit, on a desktop and a phone profile, in the real interface with the same chart address;
- the return address through the Google round trip, and refusal of every address outside the site;
- the gateway's two-hour rule: no data without the marker, a new idle period only after the service restored a remembered browser;
- LAN operation with the WAN disconnected, and a sign-in after a night on the site. Software tests do not prove these two.
