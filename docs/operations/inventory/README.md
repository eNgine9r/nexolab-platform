# Instrument registry report (read-only, owner-run)

`nexolab-instrument-report.sh` (#1980, for #1963) lists the real instrument registry so obsolete sensors and meters
can be retired from working lists with their history kept.

- Run on the Pi as the account that operates Docker: `bash nexolab-instrument-report.sh`.
- Every query runs in a PostgreSQL `READ ONLY` transaction (`default_transaction_read_only=on`); the script contains
  only `SELECT` statements. It changes, retires or deletes nothing and prints no credentials.
- Output (CSV): `commissioned-devices` (adapter, bus, Modbus address, profile, activation state), `reporting-devices`
  and `reporting-series` (last measurement, status live < 5 min / stale < 24 h / silent), `cabinet-sensor-bindings`,
  `cabinet-controller-bindings`, `registered-instruments`.
- Copy the output directory to `/home/nexolab-dev/operator-inbox/` with the command the script prints (sudo copy, then owned by `nexolab-dev`). Retirement then uses the existing
  reversible controls (unbind / archive in the UI); measurement history is never deleted.
