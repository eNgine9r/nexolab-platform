# Remembered browsers

[Issue #2505](https://github.com/eNgine9r/nexolab-platform/issues/2505) · [ADR 0015](../adr/0015-remembered-browsers-for-local-sign-in.md) · [Local operator authentication](local-operator-authentication.md) · [Check and rollback plan before a release](../operations/trusted-browser-release-plan.md)

An operator can ask NEXOLAB to remember a personal PC or phone. On an HTTPS entry the monitor then opens without a sign-in for a bounded period, also after the browser was closed. This page records what was reproduced, how the mechanism works, how to operate it and what is still unverified.

Nothing on this page is installed on the site. The policy is off until the owner sets it.

## What was reproduced

The operator's report gives no duration, screen or time. The site evidence that can be read without credentials is one 10-minute window of the service log (the last 400 lines on 2026-12-15, 13:03–13:12 UTC): four successful refreshes and no sign-in. It shows a healthy open session and nothing about the reported case. **The cause on the site is unconfirmed.**

The code of `main` at `0097aa3e` gives the causes below. Each row is a test in this change, run against the service or the browser code, not against the site.

| Entry                        | Idle time or event                    | What the browser got before                                             | Cause                                                           | After this change                                                                                                |
| ---------------------------- | ------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Any                          | Browser closed, any idle time         | No request at all, then «Потрібен вхід»                                 | Tokens live only in the tab (`sessionStorage`)                  | Remembered browser: one cookie-only request, new short session, no sign-in                                       |
| Any                          | Tab open, under 8 h idle              | Refresh 200                                                             | None                                                            | Unchanged                                                                                                        |
| Any                          | Tab open, 8 h idle or more            | Refresh 401, then sign-in                                               | Server idle window, `AUTH_LOCAL_REFRESH_TOKEN_SECONDS`          | Remembered browser: refresh 401, restore 200, the page continues                                                 |
| HTTPS, remembered            | 5 min, 15 min, 2 h, 8 h, 24 h, 72 h   | As the two rows above                                                   | As above                                                        | Restore 200 at every boundary                                                                                    |
| HTTPS, remembered            | From the trust limit (30 days)        | Not applicable                                                          | Absolute server limit                                           | Restore 401, the cookie is cleared, one sign-in                                                                  |
| LAN over plain HTTP          | Any                                   | As the first three rows                                                 | A `Secure` cookie cannot exist on HTTP                          | Ordinary session. The form says why remembering is unavailable                                                   |
| HTTPS behind the Google gate | 2 h idle or more (repository policy)  | Gateway redirect, Google again, the start page, then the local password | Gate cookie `cookie_expire = "2h"`, plus the first row          | One Google action remains, then the same graph opens. The local password is no longer asked. **Open**, see below |
| Any                          | Timeout, no network, 5xx              | «Не вдалося перевірити доступ», nothing erased                          | Transport                                                       | «Немає зв’язку», automatic retry, nothing erased, no sign-in form                                                |
| HTTPS behind the Google gate | Tab open, gate session ended          | A failed request, shown as a lost connection                            | The gateway answers with a redirect that a script cannot follow | The same address is loaded once and the gateway returns to it. Then «Сеанс входу завершився» with «Продовжити»   |
| Any                          | Account lost its rights               | 403 «Доступ обмежено»                                                   | Server authorization                                            | Unchanged. A remembered browser gets the denial, not a sign-in loop                                              |
| Any                          | Session revoked while a graph is open | REST 401 at once. The WebSocket kept streaming                          | The socket was authenticated once, when it opened               | The socket is closed within 15 s                                                                                 |

Request types behave differently, and the table reflects that:

- **REST** is checked on every request against the session row, so revocation is immediate.
- **The gate cookie** is renewed by oauth2-proxy on a request after 15 minutes and expires 2 hours after the last renewal. The lifetimes on the site were not read; the repository values are a template.
- **The gateway on the site** answers a signed-out request with a redirect to its own sign-in, API calls included, and keeps the requested address. One anonymous request on 2026-12-15 showed this. A graph link therefore survives the Google sign-in there.
- **The WebSocket** outlives the 5-minute access token by design. It now re-checks its session, rights and Google binding while open, and is closed on revocation, a disabled account or lost rights. The idle window alone does not close a stream that stayed open, so a screen that only shows the live graph keeps running as before. After such a close the page asks for the session once, resumes one stream from the last sample, and otherwise checks access and shows the sign-in.

### Google action at each boundary

By the repository policy for the handoff profile (`prompt = "select_account"`):

| Idle time            | Google action needed                              | Local sign-in after this change |
| -------------------- | ------------------------------------------------- | ------------------------------- |
| 5 min, 15 min        | No                                                | No                              |
| 2 h, 8 h, 24 h, 72 h | Yes, one: choose the account on the Google screen | No, on a remembered browser     |

This is derived from the policy file and the gateway tests. It was not exercised against Google. After that one action the browser returns to the graph it asked for.

Removing the Google action for remembered browsers is prepared and not active. The candidate gateway keeps the two-hour rule itself and lets only a remembered browser's restore pass without recent use, so the proxy session can be made longer without admitting anyone else (ADR 0015, «The Google entry»). It needs the owner's approval, that rule in the entry gateway of the site, and two facts from the site: that Google renews the session after a long idle time, and that the installed proxy checks the allowlist on every request. Until then a sign-in after a night on the Google entry means one Google action and no password.

## How it works

1. The operator ticks «Запам’ятати цей пристрій на 30 днів» at sign-in. After Google sign-in the same choice is offered once.
2. The service creates a random secret, stores its SHA-256 with the account, the entry origin and the sign-in method, and sends the secret in the cookie `__Host-nexolab_device` (`Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, `Max-Age` = time left).
3. On a later visit without tab state the page shows «Перевіряємо доступ» and sends one `POST /api/v1/auth/device/restore`. Tabs take turns through a Web Lock, and a second tab adopts the first one's session.
4. The service swaps the secret for its successor and opens a short session linked to the device. The response sets the new cookie.
5. The page stays on its address with its graph parameters, loads the session, the organization and the rights from the server, and opens one WebSocket.

A restore never repeats a command. It only obtains tokens; requests that change data are sent again only by the operator.

### What the operator sees

| Situation                                | Screen                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------- |
| Remembered browser, server reachable     | «Перевіряємо доступ», then the page. No sign-in form in between                              |
| Server unreachable, timeout or 5xx       | «Немає зв’язку» and «Спробувати ще раз». Retries on reconnect, on return and every 15 s      |
| Trust ended, revoked or expired          | One sign-in                                                                                  |
| Account without rights                   | «Доступ обмежено». No automatic sign-in and no automatic change of account                   |
| Sign-out not confirmed by the server     | Signed out locally. The sign-in page says that revocation is unconfirmed; restore is blocked |
| Plain HTTP or the API on another address | A disabled choice with the reason                                                            |
| The browser refused the cookie           | «Вхід виконано» with the reason, then «Продовжити»                                           |
| The entry gateway asks for its sign-in   | The same address loads once. Then «Сеанс входу завершився» and «Продовжити»                  |

### «Мої пристрої»

The button is next to sign-out. Each row shows the browser and the system, «Цей пристрій», the last activity, the state and the trust limit. A remembered browser is one row however many tabs or refreshes it has, and it stays listed after its short session ended. Browsers that are not remembered appear as active sessions. A screen that only shows the live graph stays in the list while its stream is open, also after its idle window, so its owner can end it from another browser.

- **«Завершити сеанс»** ends one row on the server. Ending the current browser signs it out.
- **«Вийти на всіх інших пристроях»** asks for confirmation and keeps only the calling browser.
- **«Вийти»** on a browser also removes its trust.

## Configuration

Set in the operator-owned `.env.central`; `compose.local-auth.yaml` passes them to the service.

| Variable                                      | Default   | Meaning                                                                             |
| --------------------------------------------- | --------- | ----------------------------------------------------------------------------------- |
| `AUTH_LOCAL_TRUSTED_DEVICE_SECONDS`           | `0` (off) | Trust period from the explicit sign-in. `0`, or 86400 to 2592000 (1 to 30 days)     |
| `AUTH_LOCAL_TRUSTED_DEVICE_RETENTION_SECONDS` | `7776000` | How long ended records are kept before they are deleted (90 days)                   |
| `AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE`        | empty     | ISO 8601 time with an offset. Trust created earlier is refused. Use after a restore |

The entry must be HTTPS and must serve the page and `/api/v1/` from one origin, and the proxy in front must pass `Host`, `Origin`, `Cookie` and `Set-Cookie` unchanged on `/api/v1/auth/`. The LAN gateway does. The Google gateway relays the cookie only on the device routes and sign-out.

## Operation

Run inside the service container, as for the other local-auth commands:

```bash
# End remembered browsers and their sessions for one account
python -m app.security.local_cli revoke-trusted-devices --username operator

# End them for every account, for example after an incident
python -m app.security.local_cli revoke-trusted-devices --all

# Delete records that ended before the retention period
python -m app.security.local_cli purge-trusted-devices
```

- `reset-password` and `revoke-sessions` also end the remembered browsers of that account.
- In the administrator screen, a password reset, «sign out everywhere» and disabling an account end them too. A change of role or rights ends the short sessions; the next restore gets the new rights from the server.
- Removing a Google binding refuses the restore for that person at once and closes their open stream.
- Ended records are deleted in small batches when a browser is remembered, and by `purge-trusted-devices`. Audit records stay.

### Audit

Three actions are written to the immutable audit log with entity type `trusted_device`: `security.trusted_device.issued`, `.restored` and `.revoked` (with the reason: `logout`, `user`, `revoke_others`, `superseded`, `not_stored`, `reuse_detected`, `identity_changed`, `password_reset`, `sessions_revoked`, `account_disabled`, `forgotten`, `operator`). The secret and its hash are never written. The entity id is a one-way reference (`td-…`), not the identifier carried in the cookie, so reading the audit log gives nothing that addresses a device.

### After restoring PostgreSQL from a backup

Before starting the service, set `AUTH_LOCAL_TRUSTED_DEVICE_NOT_BEFORE` to the restore time. Otherwise a browser revoked after the backup was taken would be trusted again until its original limit.

## What is verified and what is not

Status on 2026-12-15. «CI» means the run on the pull request; see the PR for the exact head.

| Acceptance scenario of #2505                                           | Evidence                                                                                                                                                                                   | Status                                                                                     |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Remembered, idle 5 min to 72 h                                         | `test_trusted_devices.py`, idle boundaries with stored time moved back                                                                                                                     | Service: passed locally (SQLite). Google action: derived, not run                          |
| All tabs and the browser closed, same link                             | `local-auth.trusted-device.test.ts`; `e2e/trusted-browser.production.e2e.ts`: a persistent profile on one HTTPS address, closed and reopened on the same graph link, in the real interface | CI: Chromium and WebKit, desktop and phone profiles. Phone sleep on a device: not verified |
| Service restart                                                        | `test_a_service_restart_keeps_remembered_browsers_and_the_lost_response_window`: three service instances over one database                                                                 | Passed locally                                                                             |
| Before and after 30 days                                               | `test_the_limit_is_absolute_and_use_does_not_extend_it`                                                                                                                                    | Passed locally                                                                             |
| Without the choice, new profile, private window, cleared cookies       | Service tests; a new browser context in both browser specs, after a sign-in with and without the choice                                                                                    | Service: passed locally. Browser: CI                                                       |
| Browser blocks storage                                                 | Hook tests; in the browser spec the entry withholds the cookie, the form explains it, and the next start asks for a sign-in                                                                | CI. The browser’s own blocking setting: not verified                                       |
| Two tabs, parallel restore                                             | Thread race on SQLite; six-way race on PostgreSQL in `test_trusted_devices_postgres.py`                                                                                                    | SQLite: passed locally. PostgreSQL: CI                                                     |
| PC and phone, revoke the phone from the PC                             | Service test; WebSocket test; browser spec with two profiles                                                                                                                               | Service and socket: passed locally. Browser: CI                                            |
| Wi-Fi change                                                           | The address and the network are not inputs to any check                                                                                                                                    | By design. Not exercised on a device                                                       |
| Another user, changed Google account, lost rights, sign-out and «Back» | Service and gateway tests; hook test for a page revived from history                                                                                                                       | Service and gateway: passed locally. Hook: CI                                              |
| Same graph after sign-in, also through Google                          | `login-navigation.test.ts`, handoff and hook tests; `gate-activity.test.mjs` and `google-gateway.test.mjs` for the gateway round trip; the browser spec for the local sign-in              | Gateway: passed locally. Rest: CI. Real Google: not verified                               |
| Gate session ended while a graph is open                               | `gateway-sign-in.test.ts`, hook and gate tests                                                                                                                                             | CI. Against the site gateway: not verified                                                 |
| WAN down, temporary API failure, 401, 403                              | Hook and gate tests; the browser spec stops the API on the next start and brings it back; no external call exists in the mechanism                                                         | CI. LAN with the WAN physically disconnected: not verified                                 |

Not verified by this change, and not claimed:

- a sign-in after a night **on the site**, on either entry;
- real Google sign-in, renewal and the account chooser;
- any physical phone, and Safari, Chrome and Edge as installed products. The browser spec runs the Chromium and WebKit engines with desktop and phone profiles on a test stand. That proves the flow in those engines and not on a device;
- a browser configured to block cookies or storage. The spec withholds the cookie at the entry, which shows what the operator sees and not the browser setting itself;
- the gateway that runs on the site: its cookie relay on `/api/v1/auth/` and its redirect on an expired session were not exercised with a signed-in browser;
- LAN operation with the WAN cable out (A6).
