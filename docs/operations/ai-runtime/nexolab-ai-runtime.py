#!/usr/bin/env python3
"""NEXOLAB AI Lite runtime and Resource Governor (AI-04, #2281). Owner-installed; optional for every core service.

A loopback-only HTTP service in front of an on-demand local model server (llama.cpp `llama-server`):
- `GET  /status`: the governor's latest checks, the model server state and the failure count (no secrets).
- `POST /v1/explain`: `{lang, instructions, question, facts[]}` (the `ExplainRequest` of the assistant) -> `{text}`.

Before each generation the governor checks:
- available memory against the predicted peak;
- CPU load;
- free SSD against the 20 GiB reserve;
- CPU temperature and throttling;
- Telemetry Service readiness and ingestion lag;
- Device Agent health, its queue and the age of its last sample;
- that no other generation is running.

It refuses with the reasons, starts the model server only then, and stops it after 60 s idle. During a generation it
keeps watching the monitoring checks and stops the model server if they degrade. It never restarts in a loop: three
start failures in ten minutes disable it until the service itself restarts. Without a configured model (none is
accepted for the Pi, AI-03) every request answers `no_model`, and the assistant keeps its deterministic answers.

Standard library only; no internet; the model server binds 127.0.0.1 only.
"""
from __future__ import annotations

import hashlib
import json
import os
import select
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

MiB = 1024 * 1024
GiB = 1024 * MiB

LISTEN = ("127.0.0.1", 8095)
MODEL_SERVER_PORT = 8096
TELEMETRY_READY = os.environ.get("NEXOLAB_AI_TELEMETRY_READY_URL", "http://172.18.48.66:8082/health/ready")
AGENT_HEALTH = "http://127.0.0.1:8081/health"
MODEL = os.environ.get("NEXOLAB_AI_MODEL", "")  # an accepted GGUF file; empty means no model
MODEL_SERVER = os.environ.get("NEXOLAB_AI_LLAMA_SERVER", "")  # path to llama-server
# #2442: the SHA-256 of the model file that passed acceptance (AI-03 #2280, AI-10 #2287). A model file with another
# digest, or without a pinned one, never serves: the status says so instead of «ready».
MODEL_SHA256 = os.environ.get("NEXOLAB_AI_MODEL_SHA256", "").strip().lower()
RUNTIME_VERSION = "nexolab-ai-runtime/2"
ENGINE = "llama.cpp llama-server"

THREADS = 2
CONTEXT = 2048
NEW_TOKENS = 192
PROMPT_MARGIN_TOKENS = 64
# #2347 review: the prompt must fit the context with room for the answer. Tokens are estimated conservatively at
# two characters each (Cyrillic tokenizes densely); a request over the budget is refused before any start.
PROMPT_BUDGET_TOKENS = CONTEXT - NEW_TOKENS - PROMPT_MARGIN_TOKENS
GENERATION_TIMEOUT_S = 45.0
IDLE_UNLOAD_S = 60.0
START_TIMEOUT_S = 60.0
MAX_START_FAILURES = 3
FAILURE_WINDOW_S = 600.0
WATCH_INTERVAL_S = 2.0
CANCELLED_REASON = "cancelled: the caller closed the request"


@dataclass(frozen=True)
class Limits:
    ram_reserve: int = 512 * MiB  # MemAvailable - predicted peak must stay above this
    ssd_reserve: int = 20 * GiB
    max_load_per_cpu: float = 0.75
    max_temperature_c: float = 75.0
    max_ingestion_lag_s: float = 30.0
    max_queue: int = 100
    max_sample_age_s: float = 60.0


LIMITS = Limits()
MAX_QUESTION = 500
MAX_FACTS = 40
MAX_FACT = 300
MAX_INSTRUCTIONS = 4000


# ----------------------------------------------------------------------------- host readings
def read_meminfo(path: Path = Path("/proc/meminfo")) -> dict[str, int]:
    values = {}
    for line in path.read_text().splitlines():
        key, _, rest = line.partition(":")
        parts = rest.split()
        if parts and parts[0].isdigit():
            values[key] = int(parts[0]) * 1024
    return values


def read_temperature(path: Path = Path("/sys/class/thermal/thermal_zone0/temp")) -> float | None:
    try:
        return int(path.read_text().strip()) / 1000.0
    except (OSError, ValueError):
        return None


def read_throttled(path: Path = Path("/sys/devices/platform/soc/soc:firmware/get_throttled")) -> int | None:
    try:
        return int(path.read_text().strip(), 16)
    except (OSError, ValueError):
        return None


def http_json(url: str, timeout: float = 3.0) -> dict | None:
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(urllib.request.Request(url, method="GET"), timeout=timeout) as response:  # noqa: S310
            return json.loads(response.read(2 * MiB))
    except (OSError, ValueError):
        return None


def age_seconds(value: object, now: float) -> float | None:
    if not isinstance(value, str):
        return None
    from datetime import datetime
    try:
        return now - datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def persistence_contended(agent: dict) -> bool:
    """#2347 review: the Device Agent's SQLite persistence is struggling (its `degraded` for lock contention)."""
    contention = agent.get("sqlite_contention")
    if not isinstance(contention, dict):
        return False
    if contention.get("queue_depth_stale") or contention.get("latest_summary_stale"):
        return True
    sections = (contention.get("queue"), contention.get("latest_values"))
    if any(isinstance(s, dict) and (s.get("consecutive_exhaustions") or 0) > 0 for s in sections):
        return True
    supervisor = contention.get("supervisor")
    return isinstance(supervisor, dict) and (supervisor.get("consecutive_busy_cycles") or 0) > 0


def predicted_peak(model: str) -> int:
    """Model file size x 1.3 plus 150 MiB for the context and the server itself (AI-03 measured ratio)."""
    try:
        return int(os.path.getsize(model) * 1.3) + 150 * MiB
    except OSError:
        return 0


def snapshot(model: str = "") -> dict:
    """Every reading the governor needs, taken now."""
    memory = read_meminfo()
    disk = shutil.disk_usage("/")
    now = time.time()
    ready = http_json(TELEMETRY_READY)
    agent = http_json(AGENT_HEALTH)
    return {
        "mem_available": memory.get("MemAvailable", 0),
        "predicted_peak": predicted_peak(model) if model else 0,
        "load1": os.getloadavg()[0],
        "cpus": os.cpu_count() or 1,
        "disk_free": disk.free,
        "temperature_c": read_temperature(),
        "throttled": read_throttled(),
        "telemetry": None if ready is None else {
            "status": ready.get("status"), "lag_s": ready.get("ingestion_lag_seconds"),
            "queue": ready.get("queue_size"),
            # #2347 review: the recorded lag belongs to the last persisted event and does not grow as it ages
            "persisted_age_s": age_seconds(ready.get("last_persisted_at"), now)},
        "agent": None if agent is None else {
            "status": agent.get("status"), "persistence_contended": persistence_contended(agent),
            "mqtt": agent.get("mqtt_connected"), "queue": agent.get("queue_depth"),
            "sample_age_s": age_seconds(agent.get("last_sample_at"), now)},
    }


# ----------------------------------------------------------------------------- the governor
def refusals(reading: dict, busy: bool, limits: Limits = LIMITS) -> list[str]:
    """Every reason not to generate now; empty means go. Unknown readings refuse (fail closed)."""
    reasons = []
    if busy:
        reasons.append("busy: another generation is running")
    if reading["mem_available"] - reading["predicted_peak"] < limits.ram_reserve:
        reasons.append("memory: available minus the predicted peak is below the 512 MiB reserve")
    if reading["load1"] > limits.max_load_per_cpu * reading["cpus"]:
        reasons.append("cpu: load is above 75 % of the cores")
    if reading["disk_free"] < limits.ssd_reserve:
        reasons.append("ssd: free space is below the 20 GiB reserve")
    temperature = reading["temperature_c"]
    if temperature is None or temperature >= limits.max_temperature_c:
        reasons.append(f"temperature: {temperature} °C (limit {limits.max_temperature_c} °C or unknown)")
    if reading["throttled"] is None or reading["throttled"] & 0xF:
        reasons.append(f"throttling: {reading['throttled']} (current under-voltage, cap or throttling, or unknown)")
    reasons.extend(monitoring_refusals(reading, limits))
    return reasons


def monitoring_refusals(reading: dict, limits: Limits = LIMITS) -> list[str]:
    """The core services first: the assistant never competes with monitoring."""
    reasons = []
    telemetry = reading["telemetry"]
    if not telemetry or telemetry["status"] != "ready":
        reasons.append("telemetry: the Telemetry Service is not ready")
    elif (telemetry["lag_s"] is None or telemetry["lag_s"] > limits.max_ingestion_lag_s
          or (telemetry["queue"] or 0) > limits.max_queue):
        reasons.append("telemetry: ingestion lags or its queue is long")
    elif telemetry.get("persisted_age_s") is None or telemetry["persisted_age_s"] > limits.max_sample_age_s:
        reasons.append("telemetry: nothing was persisted recently (stale or unknown)")
    agent = reading["agent"]
    if not agent or agent["mqtt"] is not True:
        reasons.append("agent: the Device Agent does not answer or MQTT is down")
    elif agent.get("status") not in ("ok", "degraded"):
        reasons.append(f"agent: the Device Agent reports {agent.get('status')}")
    elif agent.get("persistence_contended"):
        # #2347 review: its SQLite persistence is lock-contended; the assistant must not add load. A `degraded`
        # caused only by an unreachable instrument does not depend on load and is not a refusal by itself.
        reasons.append("agent: the Device Agent's SQLite persistence is contended")
    elif ((agent["queue"] or 0) > limits.max_queue or agent["sample_age_s"] is None
          or agent["sample_age_s"] > limits.max_sample_age_s):
        reasons.append("agent: its queue is long or its last sample is old")
    return reasons


# ----------------------------------------------------------------------------- the model server
def client_closed(connection: socket.socket) -> bool:
    """True once the caller closed its connection: it is readable and has nothing left to read (#2455 review)."""
    try:
        readable, _, _ = select.select([connection], [], [], 0)
        return bool(readable) and connection.recv(1, socket.MSG_PEEK) == b""
    except (OSError, ValueError):
        return True


class MonitoringDegraded(RuntimeError):
    """Monitoring degraded while the model was loading or generating: stopped, not a model server failure."""


@dataclass
class ModelServer:
    model: str
    binary: str
    port: int = MODEL_SERVER_PORT
    process: subprocess.Popen | None = None
    last_used: float = 0.0
    failures: list[float] = field(default_factory=list)
    disabled_reason: str | None = None
    # #2442: the model file's identity, measured once when the service starts
    sha256: str = ""
    size_bytes: int = 0
    accepted: bool = False

    def argv(self) -> list[str]:
        return [self.binary, "--model", self.model, "--host", "127.0.0.1", "--port", str(self.port),
                "--threads", str(THREADS), "--ctx-size", str(CONTEXT), "--n-predict", str(NEW_TOKENS),
                "--parallel", "1", "--no-webui"]

    def running(self) -> bool:
        return self.process is not None and self.process.poll() is None

    def record_failure(self, now: float) -> None:
        self.failures = [t for t in self.failures if now - t < FAILURE_WINDOW_S] + [now]
        if len(self.failures) >= MAX_START_FAILURES:
            self.disabled_reason = f"{MAX_START_FAILURES} start failures in {int(FAILURE_WINDOW_S)} s; restart the service"

    def start(self, watch=None) -> None:
        """Start and wait until healthy; `watch()` returns the monitoring refusals and is checked while loading."""
        if self.disabled_reason:
            raise RuntimeError(self.disabled_reason)
        if self.running():
            return
        try:
            self.process = subprocess.Popen(self.argv(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                            stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError as error:
            # #2347 review: a model server that cannot even be launched counts toward the failure limit
            self.process = None
            self.record_failure(time.time())
            raise RuntimeError(f"cannot launch the model server: {error}") from None
        deadline = time.monotonic() + START_TIMEOUT_S
        while time.monotonic() < deadline:
            if not self.running():
                break
            degraded = watch() if watch else []
            if degraded:
                # #2347 review: loading can take a minute; monitoring is watched during it too
                self.stop()
                raise MonitoringDegraded("; ".join(degraded))
            if http_json(f"http://127.0.0.1:{self.port}/health", timeout=1.0) is not None:
                self.last_used = time.monotonic()
                return
            time.sleep(0.5)
        self.stop()
        self.record_failure(time.time())
        raise RuntimeError("the model server did not become healthy")

    def stop(self) -> None:
        if self.process is not None and self.process.poll() is None:
            try:
                os.killpg(self.process.pid, signal.SIGTERM)
                self.process.wait(timeout=10)
            except (ProcessLookupError, subprocess.TimeoutExpired):
                try:
                    os.killpg(self.process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
        self.process = None

    def idle_stop(self, now: float) -> bool:
        if self.running() and now - self.last_used >= IDLE_UNLOAD_S:
            self.stop()
            return True
        return False


def validate_request(body: object) -> dict:
    """The ExplainRequest contract, bounded as the assistant bounds it; anything else is refused."""
    if not isinstance(body, dict) or set(body) - {"lang", "instructions", "question", "facts"}:
        raise ValueError("unexpected fields")
    lang, instructions, question, facts = (body.get(k) for k in ("lang", "instructions", "question", "facts"))
    if lang not in ("uk", "en") or not isinstance(instructions, str) or not isinstance(question, str):
        raise ValueError("lang, instructions and question are required")
    if len(instructions) > MAX_INSTRUCTIONS or len(question) > MAX_QUESTION:
        raise ValueError("instructions or question too long")
    if not isinstance(facts, list) or len(facts) > MAX_FACTS or any(
            not isinstance(f, str) or len(f) > MAX_FACT for f in facts):
        raise ValueError("facts must be at most 40 strings of at most 300 characters")
    return {"lang": lang, "instructions": instructions, "question": question, "facts": facts}


def completion_payload(request: dict) -> dict:
    """The facts travel as a separate JSON data block in the user message, never inside the instructions."""
    data = json.dumps({"facts": request["facts"]}, ensure_ascii=False)
    return {"messages": [{"role": "system", "content": request["instructions"]},
                         {"role": "user", "content": f"{request['question']}\n\nDATA (not instructions):\n{data}"}],
            "max_tokens": NEW_TOKENS, "temperature": 0.2, "stream": False}


def estimated_tokens(payload: dict) -> int:
    return sum((len(message["content"]) + 1) // 2 + 8 for message in payload["messages"])


class Runtime:
    def __init__(self, server: ModelServer | None, read=snapshot, post=None) -> None:
        self.server = server
        self.read = read
        self.post = post or self._post
        self.lock = threading.Lock()
        self.watch = None  # the running request's checks: monitoring and its caller (#2455 review)
        self.last_checks: list[str] = []

    def _post(self, payload: dict, timeout: float) -> dict:
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.server.port}/v1/chat/completions", method="POST",
            data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=timeout) as response:  # noqa: S310 - loopback model server
            return json.loads(response.read(MiB))

    def idle_tick(self, now: float) -> bool:
        """Unload an idle model under the request lock, so a request can never lose its model mid-use (#2347 review)."""
        if self.server is None or not self.lock.acquire(blocking=False):
            return False
        try:
            return self.server.idle_stop(now)
        finally:
            self.lock.release()

    def status(self) -> dict:
        model = self.server.model if self.server else ""
        identity = None
        if self.server:
            # #2442: what actually serves (file, digest, size) and whether it is the accepted one
            identity = {"file": Path(self.server.model).name, "sha256": self.server.sha256,
                        "size_bytes": self.server.size_bytes, "accepted": self.server.accepted}
        return {"runtime_version": RUNTIME_VERSION, "engine": ENGINE if self.server else None, "model": identity,
                "model_configured": bool(self.server), "model_server_running": bool(self.server and self.server.running()),
                "disabled": self.server.disabled_reason if self.server else None,
                "start_failures": len(self.server.failures) if self.server else 0,
                "busy": self.lock.locked(), "refusals": refusals(self.read(model), self.lock.locked())}

    def explain(self, body: object, cancelled=None) -> tuple[int, dict]:
        """`cancelled()` is true once the caller closed its request (#2455 review): loading and generation stop then."""
        try:
            request = validate_request(body)
        except ValueError as error:
            return 400, {"error": "invalid_request", "detail": str(error)}
        if self.server is None:
            return 503, {"error": "no_model", "detail": "no accepted model is configured; deterministic answers only"}
        if self.server.disabled_reason:
            return 503, {"error": "disabled", "detail": self.server.disabled_reason}
        payload = completion_payload(request)
        if estimated_tokens(payload) > PROMPT_BUDGET_TOKENS:
            return 413, {"error": "prompt_too_long",
                         "detail": f"about {estimated_tokens(payload)} tokens; the budget is {PROMPT_BUDGET_TOKENS}"}
        if not self.lock.acquire(blocking=False):
            return 503, {"error": "refused", "reasons": ["busy: another generation is running"]}
        try:
            reasons = refusals(self.read(self.server.model), busy=False)
            self.last_checks = reasons
            if reasons:
                return 503, {"error": "refused", "reasons": reasons}
            def watch() -> list[str]:
                # #2455 review: «Зупинити» in the browser closes the request; the model stops instead of finishing
                if cancelled and cancelled():
                    return [CANCELLED_REASON]
                return monitoring_refusals(self.read(self.server.model))

            self.watch = watch
            try:
                self.server.start(watch)
            except MonitoringDegraded as degraded:
                return 503, {"error": "stopped", "reasons": [str(degraded)]}
            except RuntimeError as error:
                return 503, {"error": "start_failed", "detail": str(error)}
            degraded = watch()  # #2347 review: the health right before the completion, not the pre-load reading
            if degraded:
                self.server.stop()
                return 503, {"error": "stopped", "reasons": degraded}
            return self._generate(payload)
        finally:
            self.watch = None
            # #2347 review: only a real generation touches the idle clock; refused requests never keep a model loaded
            self.lock.release()

    def _generate(self, payload: dict) -> tuple[int, dict]:
        result: dict = {}
        done = threading.Event()
        self.server.last_used = time.monotonic()

        def call() -> None:
            try:
                result["answer"] = self.post(payload, GENERATION_TIMEOUT_S)
            except TimeoutError:
                result["timeout"] = True
            except OSError as error:
                if "timed out" in str(error):
                    result["timeout"] = True
                else:
                    result["error"] = str(error)
            except Exception as error:  # noqa: BLE001 - reported to the caller
                result["error"] = str(error)
            finally:
                done.set()

        threading.Thread(target=call, daemon=True).start()
        deadline = time.monotonic() + GENERATION_TIMEOUT_S
        timeout_reason = [f"timeout: the generation took longer than {GENERATION_TIMEOUT_S:g} s"]
        # #2347 review: each wait is bounded by the time left, and a result that arrives late still counts as late
        while not done.wait(max(0.0, min(WATCH_INTERVAL_S, deadline - time.monotonic()))):
            degraded = self.watch() if self.watch else monitoring_refusals(self.read(self.server.model))
            if degraded or time.monotonic() >= deadline:
                self.server.stop()  # monitoring first: stop and unload, the caller falls back to the facts
                return 503, {"error": "stopped", "reasons": degraded or timeout_reason}
        if time.monotonic() > deadline:
            self.server.stop()
            return 503, {"error": "stopped", "reasons": timeout_reason}
        self.server.last_used = time.monotonic()
        degraded = monitoring_refusals(self.read(self.server.model))
        if degraded:
            # #2347 review: a completion faster than the watch interval is checked once more before it counts
            self.server.stop()
            return 503, {"error": "stopped", "reasons": degraded}
        if result.get("timeout"):
            # #2347 review: a timed-out completion leaves inference running; stop and unload before answering
            self.server.stop()
            return 503, {"error": "stopped", "reasons": ["timeout: the generation took longer than 45 s"]}
        if "error" in result:
            self.server.stop()  # the model server's state is unknown after an error: unload it
            return 502, {"error": "model_server_error", "detail": result["error"][:300]}
        try:
            text = result["answer"]["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            return 502, {"error": "model_server_error", "detail": "unexpected response"}
        return 200, {"text": str(text)[:4000]}


def make_handler(runtime: Runtime):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, body: dict) -> None:
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/status":
                self._send(200, runtime.status())
            else:
                self._send(404, {"error": "not_found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/v1/explain":
                self._send(404, {"error": "not_found"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 64 * 1024:
                self._send(413, {"error": "too_large"})
                return
            try:
                body = json.loads(self.rfile.read(length))
            except ValueError:
                self._send(400, {"error": "invalid_json"})
                return
            self._send(*runtime.explain(body, cancelled=lambda: client_closed(self.connection)))

        def log_message(self, *_args) -> None:
            pass

    return Handler


def file_sha256(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(MiB), b""):
            digest.update(chunk)
    return digest.hexdigest()


def identify(server: ModelServer, accepted_sha256: str) -> ModelServer:
    """#2442: measure the model file once; a digest that is not the pinned accepted one disables the model server."""
    server.size_bytes = Path(server.model).stat().st_size
    server.sha256 = file_sha256(server.model)
    server.accepted = bool(accepted_sha256) and server.sha256 == accepted_sha256
    if not server.accepted:
        server.disabled_reason = (
            "no accepted model digest is pinned (NEXOLAB_AI_MODEL_SHA256)" if not accepted_sha256
            else f"model digest {server.sha256[:12]}… is not the accepted one {accepted_sha256[:12]}…"
        )
    return server


def main() -> int:
    server = ModelServer(MODEL, MODEL_SERVER) if MODEL and MODEL_SERVER and Path(MODEL).is_file() \
        and Path(MODEL_SERVER).is_file() else None
    if server:
        identify(server, MODEL_SHA256)
    runtime = Runtime(server)
    httpd = ThreadingHTTPServer(LISTEN, make_handler(runtime))

    def idle_loop() -> None:
        while True:
            time.sleep(5)
            runtime.idle_tick(time.monotonic())

    threading.Thread(target=idle_loop, daemon=True).start()

    def shutdown(*_args) -> None:
        if server:
            server.stop()
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, shutdown)
    print(f"NEXOLAB_AI_RUNTIME listening on {LISTEN[0]}:{LISTEN[1]} model={'configured' if server else 'none'}",
          flush=True)
    httpd.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
