#!/usr/bin/env bash
# NEXOLAB AI Lite benchmark on the Raspberry Pi under the ADR 0012 limits (#2280, AI-03).
#
# Starts a pinned llama.cpp server on loopback inside a transient user scope (CPU ≤ 1 core, memory ≤ 1 GiB, no swap,
# lowest priority), runs the control queries, and stops at once when monitoring degrades: Telemetry Service not ready,
# Device Agent unhealthy, MemAvailable below 512 MiB, or free disk below the 20 GiB reserve. Read-only for NEXOLAB;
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

model_kib=$(( $(stat -c %s "$model") / 1024 ))
if (( $(free_kib) < reserve_kib )); then echo "REFUSED: free disk below the 20 GiB reserve" >&2; exit 78; fi
if (( $(available_kib) - model_kib < min_available_kib )); then echo "REFUSED: not enough memory headroom" >&2; exit 78; fi

guard() {
  while sleep 5; do
    curl -fsS --max-time 3 "$telemetry_ready" >/dev/null || { echo "STOP: telemetry not ready" >&2; return 1; }
    curl -fsS --max-time 3 "$agent_health" | grep -q '"mqtt_connected": true' || { echo "STOP: agent unhealthy" >&2; return 1; }
    (( $(available_kib) >= min_available_kib )) || { echo "STOP: MemAvailable below 512 MiB" >&2; return 1; }
    (( $(free_kib) >= reserve_kib )) || { echo "STOP: disk below reserve" >&2; return 1; }
  done
}

systemd-run --user --scope --quiet --unit="nexolab-ai-benchmark-$$" \
  -p CPUQuota=100% -p MemoryMax=1024M -p MemorySwapMax=0 -p CPUWeight=1 -p IOWeight=1 \
  nice -n 19 "$server_bin" --model "$model" --host 127.0.0.1 --port "$port" \
  --threads "$threads" --ctx-size 2048 --parallel 1 --n-predict 128 --no-mmap &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 60); do curl -fsS --max-time 2 "http://127.0.0.1:$port/health" >/dev/null 2>&1 && break; sleep 2; done

guard & guard_pid=$!
python3 -I "$(dirname "$0")/ai-lite-benchmark.py" --server "http://127.0.0.1:$port" --model-file "$model" \
  --engine "$engine" --output "$report" &
bench_pid=$!
while kill -0 "$bench_pid" 2>/dev/null; do
  if ! kill -0 "$guard_pid" 2>/dev/null; then kill "$bench_pid" 2>/dev/null || true; echo "ABORTED by the monitoring guard" >&2; exit 75; fi
  sleep 2
done
kill "$guard_pid" 2>/dev/null || true
wait "$bench_pid"
