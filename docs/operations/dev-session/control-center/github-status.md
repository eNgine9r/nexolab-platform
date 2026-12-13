# DCC-02A — GitHub evidence snapshot

Issue #2049. This independent source module prepares GitHub evidence for Development Control Center. The local dashboard (#2047 / PR #2048) does not import it yet; DCC-02B binds it after both branches pass review and merge.

## Contract

- Optional collection uses the already authorized GitHub CLI, fixed host github.com and repository eNgine9r/nexolab-platform. There is no token creation, credential export or browser authentication.
- At most five open PRs returned by the CLI are observed; this is not an exhaustive list or proof that a specific PR belongs to Claude.
- For each observed PR head SHA, require exactly one latest check named NEXOLAB Merge Gate from github-actions and matching that SHA. Pending, failure and success are observations of that check only. Missing, ambiguous, mismatched, skipped or unrecognized results are unknown. A new commit invalidates earlier head-specific evidence; compare the head before any decision.
- Successful list retrieval with zero rows differs from unavailable. The timestamp is captured before collection; observations older than 180 seconds are stale. Future or invalid timestamps are unknown.
- Output contains fixed keys, numeric PR identifiers, validated SHAs, boolean draft status, fixed gate labels and an observation timestamp. Raw titles, logs, errors, API payloads and credentials are not emitted. Release readiness is always false; merge and deployment gates are independent.
- Default invocation is offline and returns unavailable. Explicit collection uses at most six sequential CLI calls with an eight-second timeout each. Do not run this synchronously from an HTTP request. A future background worker must enforce one in-flight poll, at least 120 seconds between polls and bounded cache; no retry storm.

## Verification

From the source checkout:

```bash
python3 -I -B docs/operations/dev-session/control-center/github_status.py --self-test
python3 -m py_compile docs/operations/dev-session/control-center/github_status.py
```

Four offline tests passed in an isolated local environment: exact head and trusted app; pending/failure/missing/ambiguous; redaction, timestamp freshness and fail-closed release readiness; empty versus unavailable. Compilation passed and default invocation returned unavailable with exit code 1. Tested blob: `7e05b7829f215097e2591680250d8db20ec58eb7`. The same GitHub blob was verified. No live gh call, credential access or Pi deployment was attempted.

Only from the authorized development identity, inside existing resource limits, after source acceptance:

```bash
python3 -I -B docs/operations/dev-session/control-center/github_status.py --collect
```

This uses existing authorized GitHub access; do not authenticate from an untrusted environment, relax corporate policy, print tokens or change production. Exact-head CI remains required for this PR. Real CLI check-run association and mobile rendering remain unverified.

## Checkpoint and next step

DCC-02B integrates the optional adapter with the local dashboard, shows explicit observation age and per-PR gate state, and retains the offline UI when GitHub is unavailable. Reconcile actual sorting and exact-head check availability during live validation; never infer a green gate from other workflows or a merge SHA. DCC-03 event/notification reliability and DCC-04 private access remain separate. Concurrent pilot ownership of canonical project state is preserved; checkpoint here and in #2049.
