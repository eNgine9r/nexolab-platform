# Development notification audit (DEV-01, #1888)

Development-only; independent of the laboratory Telegram gateway and telemetry runtime. Follow #1706 and the existing development-session resource gates. No new service is installed by this work package.

## Current evidence

On 2026-11-29 the operator demonstrated remote tmux access, five configured user hooks (Notification, Stop, StopFailure), preserved settings and a delivered explicit Telegram test message. Actual automatic event delivery, hook execution latency, duplicates and token isolation remain unverified. The private development home refused the authorized remote directory listing (EACCES); the remote terminal diagnostic was refused by policy. Do not change permissions, read token files or bypass these restrictions.

Storage work #1876/#1877 remains the primary P0 programme. Keep the 20 GiB reserve and existing sandbox; reuse the #1710 reboot/resume mechanism. No parallel build or new daemon is required for this audit.

## Event contract

| Event | Meaning | Never infer |
| --- | --- | --- |
| Notification / permission_prompt | A permission prompt needs attention | Approval granted |
| Notification / elicitation_dialog | An MCP elicitation form needs attention | Every question or blocker detected |
| Stop | One response ended | Work Package finished, CI GREEN |
| StopFailure / rate_limit | Turn ended with a rate-limit error | Reset time or automatic recovery |
| StopFailure / other error | API failure | Root cause or production failure |

See [Claude hooks reference](https://code.claude.com/docs/en/hooks). Only fixed, generic status messages may be exported to an approved notification channel. No transcripts, prompts, tool input, command lines, paths, credentials or internal code. Notification hooks must not decide permissions, block the turn or modify production. Production approvals remain with the existing owner/broker boundary.

## Offline structural check

Run the following in the authorized development context, not as a new privileged agent:

```bash
python3 -I -B docs/operations/dev-session/audit-notification-hooks.py --self-test
python3 -I -B docs/operations/dev-session/audit-notification-hooks.py
```

For a non-default Claude configuration directory, supply the exact settings file with `--settings`. The audit never executes hooks, opens the Telegram configuration, writes files or uses the network. It reads at most 256 KiB from a regular settings file and emits only counts and fixed statuses. The output must not be pasted together with surrounding secret-bearing terminal output.

The audit is deliberately limited to one file, command hooks and representative sample events; unknown matchers need manual assessment. It does not validate handler targets, other settings scopes, organization policies, effective settings, or actual delivery. A passing sample count is not an end-to-end pass. Check `/hooks` in the current session for effective registrations. Do not change permission mode to manufacture an approval prompt.

## Acceptance checklist

- [x] Synthetic five-handler layout, missing/duplicate handlers, malformed/oversized input and output redaction exercised locally.
- [ ] Structural audit in the actual development identity.
- [ ] At a natural turn boundary, a harmless response produces one notification with Termius disconnected.
- [ ] At the next legitimate permission request, exactly one notification arrives; the decision stays in the authorized console.
- [ ] When an actual elicitation/API failure occurs, confirm its matching message; do not induce a production failure, quota exhaustion or authentication failure.
- [ ] No message claims release readiness solely from Stop.
- [ ] Token isolation and bounded asynchronous delivery verified in DEV-02/03 before replacing the current live hooks.

## Follow-up design

DEV-02: an independently permissioned, fixed-event notification service, with credentials inaccessible to Claude; no arbitrary payloads or inbound execution. DEV-03: small durable outbox with size and age bounds, deduplication, retry/backoff and no sensitive content; delivery failure never blocks the agent. DEV-04/05: verified exact-head CI and release evidence before a distinct release-ready notification; no implicit approval. DEV-06: reuse existing recovery gates and add read-only status/heartbeat, not a second Claude launcher. DEV-07/08: owner-authenticated read-only commands and private dashboard. DEV-09: two-way integration only after organizational authorization; no unrestricted remote shell or approval bypass.

## Checkpoint

Source-only DEV-01 candidate; the live settings were not inspected or modified. No production, hardware or network changes. Do not overwrite the active storage programme's state/checkpoint while it is being edited by Claude. Issue #1888 and its focused PR carry the work-package evidence pending coordinated project-state reconciliation. CI and real automatic notification acceptance remain gates.
