#!/usr/bin/env bash
# NEXOLAB AI Lite benchmark on the Raspberry Pi under the ADR 0012 limits (#2280, AI-03).
#
# Starts a pinned llama.cpp server on loopback inside a transient user scope (CPU ≤ 1 core, memory ≤ 1 GiB, no swap,
# lowest priority), runs the control queries, and stops at once when monitoring degrades: Telemetry Service not ready,
# Device Agent not «ok» or MQTT disconnected, MemAvailable below 512 MiB, or free disk below the 20 GiB reserve. The
# monitoring is checked before the model is loaded and watched during loading and inference. Read-only for NEXOLAB;
# no Modbus, no production change, no network beyond loopback. Model and engine come from local files only.
#
#   scripts/ai-lite-benchmark-pi.sh <llama-server binary> <model.gguf> <engine label> <report.json> [threads]
set -euo pipefail

server_bin=$1 model=$2 engine=$3 report=$4 threads=${5:-2}
port=8095
reserve_kib=$((20 * 1024 * 1024))
min_available_kib=$((512 * 1024))
telemetry_ready=${NEXOLAB_TELEMETRY_READY_URL:-http://172.18.48.66:8082/health/ready}
agent_health=${NEXOLAB_AGENT_HEALTH_URL:-http://127.0.0.1:8081/health}

free_kib() { df --output=avail -k / | tail -1 | tr -d ' '; }
available_kib() { awk '/^MemAvailable:/ {print $2}' /proc/meminfo; }

# #2280 review: the agent must report status «ok» (not «degraded», e.g. SQLite contention or a blocked outbox) and MQTT
agent_healthy() {
  curl -fsS --max-time 3 "$agent_health" | python3 -I -c '
import json, sys
payload = json.load(sys.stdin)
sys.exit(0 if payload.get("status") == "ok" and payload.get("mqtt_connected") is True else 1)
'
}

# one check of everything the benchmark must never degrade; prints the reason and fails when something is wrong
monitoring_ok() {
  curl -fsS --max-time 3 "$telemetry_ready" >/dev/null || { echo "telemetry not ready" >&2; return 1; }
  agent_healthy || { echo "Device Agent not ok" >&2; return 1; }
  (( $(available_kib) >= min_available_kib )) || { echo "MemAvailable below 512 MiB" >&2; return 1; }
  (( $(free_kib) >= reserve_kib )) || { echo "disk below the 20 GiB reserve" >&2; return 1; }
}

model_kib=$(( $(stat -c %s "$model") / 1024 ))
if (( $(free_kib) < reserve_kib )); then echo "REFUSED: free disk below the 20 GiB reserve" >&2; exit 78; fi
if (( $(available_kib) - model_kib < min_available_kib )); then echo "REFUSED: not enough memory headroom" >&2; exit 78; fi
# #2280 review: never start loading a model while monitoring is already unhealthy
monitoring_ok || { echo "REFUSED: monitoring unhealthy before start" >&2; exit 78; }

guard() {
  while sleep 5; do
    monitoring_ok || { echo "STOP: monitoring degraded" >&2; return 1; }
  done
}

server_pid="" guard_pid="" bench_pid=""
cleanup() {
  for pid in "$bench_pid" "$server_pid" "$guard_pid"; do
    [[ -n "$pid" ]] && kill "$pid" 2>/dev/null || true
  done
  [[ -n "$server_pid" ]] && wait "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT

# the guard watches loading as well as inference
guard & guard_pid=$!

systemd-run --user --scope --quiet --unit="nexolab-ai-benchmark-$$" \
  -p CPUQuota=100% -p MemoryMax=1024M -p MemorySwapMax=0 -p CPUWeight=1 -p IOWeight=1 \
  nice -n 19 "$server_bin" --model "$model" --host 127.0.0.1 --port "$port" \
  --threads "$threads" --ctx-size 2048 --parallel 1 --n-predict 128 --load-mode none --jinja --reasoning-budget 0 &
server_pid=$!

ready=0
for _ in $(seq 1 60); do
  kill -0 "$guard_pid" 2>/dev/null || { echo "ABORTED by the monitoring guard while loading" >&2; exit 75; }
  kill -0 "$server_pid" 2>/dev/null || { echo "the model server exited while loading" >&2; exit 70; }
  if curl -fsS --max-time 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 2
done
(( ready )) || { echo "the model server did not become ready" >&2; exit 70; }

python3 -I "$(dirname "$0")/ai-lite-benchmark.py" --server "http://127.0.0.1:$port" --model-file "$model" \
  --engine "$engine" --output "$report" &
bench_pid=$!
while kill -0 "$bench_pid" 2>/dev/null; do
  if ! kill -0 "$guard_pid" 2>/dev/null; then echo "ABORTED by the monitoring guard" >&2; exit 75; fi
  sleep 2
done
wait "$bench_pid"
