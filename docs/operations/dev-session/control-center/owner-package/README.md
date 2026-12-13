# DCC owner package (#2082, programme #2065)

`owner-package-dcc-miniapp.template.sh` is the single root-level activation of the Development Control Center service and the Telegram Mini App over private Tailscale HTTPS. It needs no Claude organization setting. Claude Code Channels stay disabled, and two-way work from the phone uses Remote Control.

- `build.py <commit> <out>` embeds the three DCC units and `serve_tool.py` from an exact commit on main, with their SHA-256, and prints the package SHA-256. The owner runs the built file as `nexolab`: without arguments it only reports, `--apply` installs, `--rollback` undoes.
- `serve_tool.py` checks Tailscale Serve snapshots. It never calls `tailscale` itself.
- Review fixes in v3:
  1. A failed or invalid Serve read stops the package.
  2. `--rollback` removes 9443 only if it is still exactly the route this package recorded.
  3. A failed Telegram menu button stops before `OWNER_PACKAGE_DONE`.
  4. A different existing `dcc-url`/`dcc-owner-login` is copied to `<name>.before-<UTC>` and restored by `--rollback`.
  5. Snapshot before, the change, snapshot after and the comparison run in one root step under the broker mutation lock and the HTTPS release tool lock.
- Review of PR #2083:
  - A Serve read failure after the change reverts the route. If neither verification nor revert succeeds, an intent marker written before the change lets `--rollback` remove it, but only while the route is still exactly the intended HTTPS proxy to `127.0.0.1:8765`.
  - `--rollback` disables and moves aside only units that this package created or enabled. Each unit change is journalled durably before it is made, so a partial failure stays recoverable. Units it did not install stay untouched.
  - Snapshots written by the root step are handed to the package owner. The ownership record is saved before the pending intent is retired.
  - Owner-file backups get unique, never-overwritten names. The first record is kept until rollback. Owner files change in two phases (backup and durable journal first, then replacement), so a partial write is recoverable.
  - A package-level lock refuses a second concurrent run.
  - An existing 9443 route is accepted only if it is already the Control Center proxy. Anything else stops the package in preflight, before any change, and again inside the locked step, and is left untouched.
  - The Telegram menu button that existed before the first `--apply` is saved (`dev_supervisor.py menu --get`). `--rollback` restores it (`menu --restore-json`) and never touches a button this package did not change.
  - When `--rollback` restores owner files while `nexolab-dev-dcc.service` keeps running, it restarts the service. A failed restart stays recorded and is retried by the next `--rollback`.
- `tests/test_ci_dcc_owner_package.py` runs the built package end to end with stubbed `sudo`, `flock`, `tailscale`, `systemctl` and similar commands on a temporary root (`DCC_PKG_TEST_ROOT`, never set on the Raspberry Pi). It covers each fix, the report mode, a busy lock, an unexpected Serve difference and the rollback.
