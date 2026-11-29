# Development notification audit (DEV-01, #1888)

Development-only; independent of the laboratory Telegram gateway and telemetry runtime. Follow #1706 and the existing development-session resource gates. No new service is installed by this work package.

## Current evidence

On 2026-11-29 the operator demonstrated remote tmux access, five configured user hooks (Notification, Stop, StopFailure), preserved settings and a delivered explicit Telegram test message. Actual automatic event delivery, hook execution latency, duplicates and token isolation remain unverified. The private development home refused the authorized remote directory listing (EACCES); the remote terminal diagnostic was refused by policy. Do not change permissions, read token files or bypass these restrictions.

Storage work #1876/#1877 remains the primary P0 programme. Keep the 20 GiB reserve and existing sandbox; reuse the #1710 reboot/resume mechanism. No parallel build or new daemon is required for this audit.

## Event contract

| Event                             | Meaning                                 | Never infer                        |
| --------------------------------- | --------------------------------------- | ---------------------------------- |
| Notification / permission_prompt  | A permission prompt needs attention     | Approval granted                   |
| Notification / elicitation_dialog | An MCP elicitation form needs attention | Every question or blocker detected |
| Stop                              | One response ended                      | Work Package finished, CI GREEN    |
| StopFailure / rate_limit          | Turn ended with a rate-limit error      | Reset time or automatic recovery   |
| StopFailure / other API error     | Turn ended with another API error       | Root cause or production failure   |

See [Claude hooks reference](https://code.claude.com/docs/en/hooks). Only fixed, generic status messages may be exported to an approved notification channel. No transcripts, prompts, tool input, command lines, paths, credentials or internal code. Notification hooks must not decide permissions, block the turn or modify production. Production approvals remain with the existing owner/broker boundary.

## Offline structural check

Run the following in the authorized development context, not as a new privileged agent:

```bash
python3 -I -B docs/operations/dev-session/audit-notification-hooks.py --self-test
python3 -I -B docs/operations/dev-session/audit-notification-hooks.py
```

For a non-default Claude configuration directory, supply the exact settings file with `--settings`. The audit never executes hooks, opens the Telegram configuration, writes files or uses the network. It reads at most 256 KiB from a regular settings file and emits only counts and fixed statuses. The output must not be pasted together with surrounding secret-bearing terminal output.

The audit counts command entries in one settings file for the two notification types above, `Stop` and all documented `StopFailure` error values. It returns exit code 1 if coverage differs from one entry per value, a matcher falls outside the supported subset, or the file cannot be read or parsed. Supported matchers include exact target values, match-all, the existing rate-limit exclusion and literal `Notification` alternatives separated by `|` or `,`. For example, one entry for `elicitation_dialog|elicitation_url_dialog` covers the audited form notification. Check `/hooks` for effective registrations and review unclassified matchers locally. Handler behavior, other settings scopes, organization policies and actual delivery require separate verification.

In a terminal session, the permission and MCP form notifications can take about six seconds to fire. Use natural prompts and leave the terminal idle during that window.

## Acceptance checklist

- [x] Synthetic five-handler layout, literal Notification alternatives, missing/duplicate handlers, a partial API-error matcher, unclassified matcher redaction and malformed/oversized input exercised locally.
- [ ] Structural audit in the actual development identity.
- [ ] At a natural turn boundary, a harmless response produces one notification with Termius disconnected.
- [ ] At the next legitimate permission request, exactly one notification arrives; the decision stays in the authorized console.
- [ ] When an actual elicitation/API failure occurs, confirm its matching message; do not induce a production failure, quota exhaustion or authentication failure.
- [ ] No message claims release readiness solely from Stop.
- [ ] Token isolation and bounded asynchronous delivery verified in DEV-02/03 before replacing the current live hooks.

## Follow-up design

DEV-02: an independently permissioned, fixed-event notification service, with credentials inaccessible to Claude; no arbitrary payloads or inbound execution. DEV-03: small durable outbox with size and age bounds, deduplication, retry/backoff and no sensitive content; delivery failure never blocks the agent. DEV-04/05: verified exact-head CI and release evidence before a distinct release-ready notification; no implicit approval. DEV-06: reuse existing recovery gates and add read-only status/heartbeat, not a second Claude launcher. DEV-07/08: owner-authenticated read-only commands and private dashboard. DEV-09: two-way integration only after organizational authorization; no unrestricted remote shell or approval bypass.

## Checkpoint

Issue #1888 records the first operator-run audit under `nexolab-dev`. A sanitized follow-up identified one literal Notification matcher covering both MCP prompt forms. Issue #1893 tracks the parser fix and the repeat structural audit. The automatic Telegram acceptance checklist above tracks delivery evidence.
