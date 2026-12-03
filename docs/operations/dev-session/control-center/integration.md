# DCC-02B — Dashboard and GitHub integration

Issue #2063. Draft integration candidate only. Dependencies #2048 and #2051 are included as exact source blobs on this branch and must be merged independently before the draft is made ready. After that, synchronize with current main, ensure only the integration scope remains in the diff, rerun required CI, and review.

## Runtime contract

The existing local-only dashboard starts without network polling by default. The optional `--github` flag starts one background worker that uses the existing authorized read-only GitHub adapter. There is a minimum 120-second delay between completed calls; no GitHub operation runs on the HTTP request path. The status cache is projected again on each request, even while local metrics use their 15-second cache.

Overview and Tasks display up to five PR identifiers, head SHA prefixes, draft status, exact-head gate evidence and observation age. Missing or invalid snapshots are unavailable; after 180 seconds gate results become unknown rather than remaining green. No task ownership or release readiness is inferred. No raw PR titles, credentials, or errors are exposed.

The listener remains on loopback, with the original Host guard and read-only routes. There is no deployment, new dependency, auth setup, Telegram or Tailscale change.

## Checks

From a trusted checkout of this candidate:

```bash
python3 -I -B docs/operations/dev-session/control-center/control_center.py --self-test
cd docs/operations/dev-session/control-center
python3 -B -m unittest -v test_github_panel
python3 -m py_compile control_center.py github_panel.py test_github_panel.py
```

Actually executed in isolated local Linux: four original dashboard self-tests PASS; four integration module tests PASS, including real ephemeral loopback HTTP while a synthetic fetch is blocked, fresh results on both UI routes, status JSON, redaction, POST 405 and foreign Host 403. All three files compiled. Exact tested blobs: control_center.py `6ffba830899af8a69270b8f4aa8a767c1027021c`, github_panel.py `e7a701c93138217d8359a57afe62821606a8bf40`, test_github_panel.py `783d926e21c8935173dd395016b8974643fadbba`.

Actual authorized gh network polling, Pi runtime, iPhone access, browser visual checks, complete integration with the event outbox and exact-head CI remain unverified. Worker shutdown waits one second; a bounded in-flight adapter call may still finish later, and production-grade service lifecycle remains outside this draft. No secrets, hardware writes, or production changes.

## Checkpoint

DCC-01 was synchronized to main c3420ffc at head f1e728d0, and its new CI started. DCC-02A and DCC-03A had green prior heads but remain behind main; DCC-04A was in CI. Do not bypass merge rules or repeatedly refresh all branches at once. The shared pilot sprint state remains untouched. This document and #2063 record the independent integration checkpoint.
