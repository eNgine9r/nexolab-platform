# NEXOLAB AI Lite — resource budget and Resource Governor

AI-00 (#2277), ADR 0012. Monitoring stability has priority over the assistant.

## Raspberry Pi facts (read 2026-12-11, `nexolab-edge-01`)

| Item            | Value                                                                                                 |
| --------------- | ----------------------------------------------------------------------------------------------------- |
| Model           | Raspberry Pi 5 Model B Rev 1.1, 4 cores, ARM64                                                        |
| RAM             | 4045 MiB total; `MemAvailable` 1436 MiB (owner, morning) and 1824 MiB (agent, afternoon)              |
| Swap            | 2 GiB zram; 365–493 MiB in use                                                                        |
| CPU temperature | 48.8–49.6 °C, `throttled=0x0` (owner)                                                                 |
| SSD             | 22.36 GiB free; reserve 20 GiB; PostgreSQL grows ~0.45 GiB/day until retention (#1551) after DR #1428 |

## Starting budget (limits, not measured capabilities)

| Parameter              | Limit                                               | How it is enforced                                        |
| ---------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| CPU                    | ≤ 1 core equivalent; 1–2 threads                    | `CPUQuota=100%`, `--threads 1..2`, low `CPUWeight`/`Nice` |
| RAM                    | ≤ 1024 MiB for the whole runtime                    | `MemoryMax=1024M`, `MemoryHigh` below it                  |
| Swap                   | 0                                                   | `MemorySwapMax=0`                                         |
| Context                | 1024–2048 tokens                                    | runtime flag                                              |
| Concurrent generations | 1                                                   | server queue length 0; governor lock                      |
| New tokens             | 128–256                                             | runtime flag                                              |
| Loading                | on demand; unload after 60 s idle                   | socket/unit activation and idle stop                      |
| Generation timeout     | 45 s                                                | runtime and caller                                        |
| RAM reserve            | `MemAvailable − predicted peak ≥ 512 MiB`           | governor check before each generation                     |
| SSD                    | never below the 20 GiB reserve, model file included | governor check; installation preflight                    |
| Network                | loopback only                                       | bind address; no published port                           |

Limits are verified on the target host (AI-04/AI-10); until then they are «unverified».

## Resource Governor

Before each generation it checks `MemAvailable` and the predicted peak, CPU load, free SSD against the reserve, CPU
temperature and throttling, Telemetry Service readiness and Device Agent health, polling latency and queue depth, and
that no other generation is running. It refuses with a clear reason when any check fails. During generation it stops
and unloads the runtime when monitoring degrades, keeps Fast Engineering Mode available while the core APIs work,
tells the user, and logs the reason. It never restarts the runtime in a loop and never queues requests without bound.

## Measurement method (AI-03, AI-10)

Baseline without AI first (≥ 60 min or an agreed representative set): CPU, `MemAvailable`, swap, disk, API p95,
polling latency and intervals, missed records, MQTT queue depth, PostgreSQL state, CPU temperature, throttling.
Then the same metrics under: Fast Mode, model load, generation, repeated and concurrent requests, cancel, unload, low
memory, runtime unavailable. Target: ≤ 10 % p95 degradation of core API and polling latency, zero lost telemetry, zero
limit violations, no AI-induced throttling. On the Pi any measurement runs in a transient cgroup with the limits above
and stops when monitoring degrades; anything that changes production needs the owner's approval.

## When nothing fits

If no model meets quality and resource targets, record it; Fast Mode still ships. An optional LAN inference node is
supported by configuration (loopback-equivalent trust, no internet), but no hardware is bought without approval and no
cloud API replaces the local model.
