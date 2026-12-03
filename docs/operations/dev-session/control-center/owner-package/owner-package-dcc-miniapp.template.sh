#!/usr/bin/env bash
# NEXOLAB owner package v3 — Development Control Center service + Telegram Mini App over private Tailscale HTTPS
# (#2065: DCC-05 #2071, DCC-04B #2072, DCC-06 #2079; fixes of #2082). Source: main @@SOURCE_SHA@@.
# Needs NO Claude Organization settings. Claude Code Channels stay disabled; two-way work uses Remote Control.
# Development only. Not changed: production containers, telemetry, Device Agent, Operator Broker, Docker, DNS,
# tailnet policy, the dev-session start script, Claude settings, any Serve route other than the one it creates.
#
#   bash owner-package-dcc-miniapp-v3.sh             # report only: shows every planned change, changes nothing
#   bash owner-package-dcc-miniapp-v3.sh --apply     # install (asks once to confirm the owner login)
#   bash owner-package-dcc-miniapp-v3.sh --rollback  # undo only what this package created (moves aside, no deletion)
#
# Exact changes of --apply:
#   A. $SYSTEMD_DIR/{nexolab-dev-dcc.service,nexolab-dev-notify-drain.service,nexolab-dev-notify-drain.timer}
#      (embedded, SHA-256 verified; an existing file with other content stops the package), enable, stop ONLY the
#      dev-owned preview on 127.0.0.1:8765, start.
#   B. ~nexolab-dev/.config/nexolab-dev/{dcc-url,dcc-owner-login} (0600); a different existing file is first copied
#      to <name>.before-<UTC> and recorded for rollback.
#   C. Tailscale Serve https:9443 -> http://127.0.0.1:8765 (tailnet only, never Funnel). Snapshot before, change,
#      snapshot after and comparison run in ONE root step under the broker mutation lock and the HTTPS release tool
#      lock; any read error stops it; any difference beyond the new route removes it again. The created route is
#      recorded, and --rollback removes 9443 only if it is still exactly that route.
#   D. Telegram menu button «DCC» (Mini App) for the existing private development chat; a failure stops the package.
# State of what was created: ~/.local/state/nexolab-dev-dcc-package/. Log without secrets: ~/owner-dcc-miniapp-<UTC>.log.
set -Eeuo pipefail
umask 077
MODE=report
case "${1:-}" in "") ;; --apply) MODE=apply ;; --rollback) MODE=rollback ;; *) echo "usage: $0 [--apply|--rollback]" >&2; exit 64 ;; esac
[ "$(id -un)" = nexolab ] || { echo "OWNER_PACKAGE_BLOCKED: run as nexolab" >&2; exit 1; }
T="${DCC_PKG_TEST_ROOT:-}"   # test harness only: prefixes every system path; never set it on the Raspberry Pi
DEV=nexolab-dev
DH="$T/home/nexolab-dev"
SYSTEMD_DIR="$T/etc/systemd/system"
MUTATION_LOCK="$T/run/nexolab-operator/mutation.lock"
HTTPS_LOCK="$T/var/lib/nexolab-https-frontend-release/lock"
SERVE_HOST=nexolab-edge-01.tail7f9b04.ts.net
SERVE_PORT=9443
DCC_URL="https://${SERVE_HOST}:${SERVE_PORT}/"
CURRENT=$DH/.local/lib/nexolab-dev-dcc/current
UNITS="nexolab-dev-dcc.service nexolab-dev-notify-drain.service nexolab-dev-notify-drain.timer"
STATE="$HOME/.local/state/nexolab-dev-dcc-package"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
LOG="$HOME/owner-dcc-miniapp-$STAMP.log"
if [ -n "$T" ]; then ROOT_ENV=(env); DEV_PATH="$PATH"; else ROOT_ENV=(env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin); DEV_PATH=/usr/bin:/bin; fi
exec > >(tee -a "$LOG") 2>&1
asdev() { sudo -u "$DEV" -H env HOME="$DH" PATH="$DEV_PATH" PYTHONDONTWRITEBYTECODE=1 "$@"; }
fail() { echo "OWNER_PACKAGE_BLOCKED: $*"; exit 1; }
step() { echo; echo "== $*"; }
echo "owner package v3 (source main @@SOURCE_SHA@@), mode $MODE, $(date -u +%FT%TZ)${T:+ TEST ROOT $T}"
sudo -v || fail "sudo required"

EMBEDDED=$(cat <<'EOF'
@@EMBEDDED@@
EOF
)
WORK=$(mktemp -d "$HOME/owner-dcc-miniapp-work-XXXXXX")
trap 'rm -r --one-file-system -- "$WORK"' EXIT
while IFS='|' read -r name digest b64; do
  [ -n "$name" ] || continue
  printf '%s' "$b64" | base64 -d >"$WORK/$name"
  [ "$(sha256sum "$WORK/$name" | cut -d' ' -f1)" = "$digest" ] || fail "embedded $name does not match its SHA-256"
  echo "  embedded $name sha256 $digest"
done <<<"$EMBEDDED"
TOOL="$WORK/serve_tool.py"

# Read-only Serve snapshot for the report; a failed or invalid read stops the package (#2082 item 1).
read_serve() {
  sudo tailscale serve status --json >"$1" || fail "cannot read Tailscale Serve status"
  python3 -I "$TOOL" validate "$1" || fail "Tailscale Serve status is not a valid JSON object"
}

# One root step under both locks: snapshot, change, snapshot, compare, revert on mismatch (#2082 item 5).
ROOT_SERVE='
set -Eeuo pipefail
mode=$1 port=$2 work=$3 tool=$4 marker=${5:-}
# files written here by root are handed to the owner of the work directory, so the package can read them
handoff() { chown --reference="$work" -- "$work"/serve-*.json 2>/dev/null || true; }
trap handoff EXIT
snap() { tailscale serve status --json >"$1" || exit 3; python3 -I "$tool" validate "$1" || exit 3; }
case "$mode" in
  add)
    snap "$work/serve-before.json"
    if python3 -I "$tool" has "$work/serve-before.json" "$port"; then
      python3 -I "$tool" intended "$work/serve-before.json" "$port" http://127.0.0.1:8765 && exit 10   # already the DCC proxy
      exit 13                                                                                      # something else: untouched
    fi
    tailscale serve --bg --https="$port" http://127.0.0.1:8765 >/dev/null || exit 4
    # A read failure AFTER the change must not look like "nothing changed": revert, report 8, or 9 if the revert fails.
    if ! { tailscale serve status --json >"$work/serve-after.json" && python3 -I "$tool" validate "$work/serve-after.json"; }; then
      tailscale serve --https="$port" off >/dev/null || exit 9
      exit 8
    fi
    if python3 -I "$tool" added "$work/serve-before.json" "$work/serve-after.json" "$port" "$work/serve-added.json"; then exit 0; fi
    tailscale serve --https="$port" off >/dev/null || exit 6
    exit 5 ;;
  remove)
    snap "$work/serve-current.json"
    python3 -I "$tool" has "$work/serve-current.json" "$port" || exit 11
    python3 -I "$tool" ours "$work/serve-current.json" "$marker" "$port" || exit 12
    tailscale serve --https="$port" off >/dev/null || exit 4
    snap "$work/serve-removed.json"
    python3 -I "$tool" removed "$work/serve-current.json" "$work/serve-removed.json" "$port" || exit 7
    exit 0 ;;
  remove-pending)   # an earlier --apply added the port but could not verify or revert it
    snap "$work/serve-current.json"
    python3 -I "$tool" has "$work/serve-current.json" "$port" || exit 11
    python3 -I "$tool" intended "$work/serve-current.json" "$port" http://127.0.0.1:8765 || exit 12
    tailscale serve --https="$port" off >/dev/null || exit 4
    snap "$work/serve-removed.json"
    python3 -I "$tool" removed "$work/serve-current.json" "$work/serve-removed.json" "$port" || exit 7
    exit 0 ;;
esac
exit 2'
serve_locked() {
  sudo test -d "$(dirname "$MUTATION_LOCK")" || fail "broker lock directory missing"
  sudo test -f "$HTTPS_LOCK" || fail "HTTPS release tool lock missing"
  local rc=0
  sudo flock -n -E 75 "$MUTATION_LOCK" flock -n -E 75 "$HTTPS_LOCK" "${ROOT_ENV[@]}" bash -c "$ROOT_SERVE" -- "$@" || rc=$?
  return "$rc"
}

package_lock() {   # one run of this package at a time (apply or rollback)
  mkdir -p -m 0700 "$STATE"
  exec 9>"$STATE/.package.lock"
  flock -n 9 || fail "another run of this package is in progress"
}
journal_unit() {   # durable record BEFORE the unit mutation it describes (kind: created|enabled)
  python3 -I - "$STATE/units.json" "$1" "$2" <<'PY'
import json, os, sys
path, kind, unit = sys.argv[1:4]
record = json.load(open(path)) if os.path.exists(path) else {"created": [], "enabled": []}
record[kind] = sorted(set(record[kind]) | {unit})
tmp = path + ".new"
with open(tmp, "w") as handle:
    json.dump(record, handle)
    handle.flush()
    os.fsync(handle.fileno())
os.replace(tmp, path)
PY
}

production() {
  for u in http://192.168.1.220 https://${SERVE_HOST}:8443 https://${SERVE_HOST}:8444 http://127.0.0.1:3105; do
    printf '  %-48s %s\n' "$u" "$(curl -s -m 8 "$u/api/runtime-identity" | python3 -I -c 'import json,sys
try: d=json.load(sys.stdin); print(d["source_commit"][:8], d["build_id"])
except Exception: print("UNAVAILABLE")')"
  done
  printf '  %-48s %s\n' "https://${SERVE_HOST}/ (443)" "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "https://${SERVE_HOST}/")"
  printf '  %-48s %s\n' "telemetry" "$(curl -s -m 5 http://172.18.48.66:8082/health/ready | python3 -I -c 'import json,sys
try: d=json.load(sys.stdin); print(d["status"], "queue", d["queue_size"], "last", d["last_persisted_at"])
except Exception: print("UNAVAILABLE")')"
  printf '  %-48s %s\n' "free / MemAvailable" "$(df -BG --output=avail / | tail -1 | tr -d ' ') / $(awk '/^MemAvailable:/{print int($2/1024)"MiB"}' /proc/meminfo)"
}

if [ "$MODE" = rollback ]; then
  step "rollback (only what this package created; moves aside, deletes nothing)"
  package_lock
  warnings=0
  if [ -f "$STATE/serve-$SERVE_PORT.json" ]; then
    rc=0; serve_locked remove "$SERVE_PORT" "$WORK" "$TOOL" "$STATE/serve-$SERVE_PORT.json" || rc=$?
    case "$rc" in
      0) mv "$STATE/serve-$SERVE_PORT.json" "$STATE/serve-$SERVE_PORT.json.removed-$STAMP"; echo "  serve $SERVE_PORT (created by this package) removed; other routes unchanged" ;;
      11) mv "$STATE/serve-$SERVE_PORT.json" "$STATE/serve-$SERVE_PORT.json.absent-$STAMP"; echo "  serve $SERVE_PORT already absent" ;;
      12) warnings=1; echo "  WARN: serve $SERVE_PORT differs from the route this package created; left unchanged" ;;
      75) fail "a deployment or broker operation is running; try the rollback again later" ;;
      *) fail "serve rollback stopped (code $rc); check 'tailscale serve status'" ;;
    esac
  elif [ -f "$STATE/serve-$SERVE_PORT.pending" ]; then
    rc=0; serve_locked remove-pending "$SERVE_PORT" "$WORK" "$TOOL" || rc=$?
    case "$rc" in
      0|11) mv "$STATE/serve-$SERVE_PORT.pending" "$STATE/serve-$SERVE_PORT.pending.retired-$STAMP"; echo "  serve $SERVE_PORT (added by an unfinished --apply) removed or already absent" ;;
      12) warnings=1; echo "  WARN: serve $SERVE_PORT is no longer the route the unfinished --apply intended; left unchanged" ;;
      75) fail "a deployment or broker operation is running; try the rollback again later" ;;
      *) fail "serve rollback stopped (code $rc); check 'tailscale serve status'" ;;
    esac
  else
    echo "  serve $SERVE_PORT was not created by this package; left unchanged"
  fi
  if [ -f "$STATE/menu.json" ]; then
    previous=$(python3 -I -c 'import json,sys; print(json.dumps(json.load(open(sys.argv[1]))["previous"], sort_keys=True))' "$STATE/menu.json")
    if asdev python3 -I -B "$CURRENT/dev_supervisor.py" menu --restore-json "$previous"; then
      mv "$STATE/menu.json" "$STATE/menu.json.restored-$STAMP"; echo "  menu button restored to its state before --apply"
    else
      warnings=1; echo "  WARN: menu button not restored; the record is kept — retry --rollback"
    fi
  else
    echo "  menu button was not changed by this package; left unchanged"
  fi
  if [ -f "$STATE/units.json" ]; then
    read -r -a enabled_by_pkg <<<"$(python3 -I -c 'import json,sys; print(" ".join(json.load(open(sys.argv[1]))["enabled"]))' "$STATE/units.json")"
    read -r -a created_by_pkg <<<"$(python3 -I -c 'import json,sys; print(" ".join(json.load(open(sys.argv[1]))["created"]))' "$STATE/units.json")"
    for u in "${enabled_by_pkg[@]}"; do
      sudo systemctl disable --now "$u" || fail "could not disable $u; the rollback record is kept — retry --rollback"
      echo "  $u disabled and stopped"
    done
    for u in "${created_by_pkg[@]}"; do
      if [ -f "$SYSTEMD_DIR/$u" ]; then sudo mv "$SYSTEMD_DIR/$u" "$SYSTEMD_DIR/$u.removed-$STAMP"; echo "  $u moved aside"; fi
    done
    sudo systemctl daemon-reload
    mv "$STATE/units.json" "$STATE/units.json.removed-$STAMP"
  else
    echo "  units were not installed by this package; left unchanged"
  fi
  if [ -f "$STATE/owner-files.json" ]; then
    asdev python3 -I - "$STAMP" "$(cat "$STATE/owner-files.json")" <<'PY'
import json, shutil, sys
from pathlib import Path
record = json.loads(sys.argv[2])
cfg = Path.home() / ".config/nexolab-dev"
for name, entry in record.items():
    path = cfg / name
    if path.exists():
        path.replace(cfg / f"{name}.removed-{sys.argv[1]}")
    if entry.get("backup"):
        shutil.copy2(cfg / entry["backup"], path)
        print(f"  {name}: restored from {entry['backup']}")
    else:
        print(f"  {name}: moved aside (did not exist before)")
PY
    printf '%s\n' "$STAMP" >"$STATE/owner-reload.pending"   # survives until the reload below succeeds
    mv "$STATE/owner-files.json" "$STATE/owner-files.json.restored-$STAMP"
  fi
  if [ -f "$STATE/owner-reload.pending" ]; then
    # A DCC service that rollback leaves running reads the owner login only at start: reload it.
    if sudo systemctl is-active --quiet nexolab-dev-dcc.service; then
      sudo systemctl try-restart nexolab-dev-dcc.service || fail "owner files restored, but nexolab-dev-dcc.service did not restart; retry --rollback"
      echo "  nexolab-dev-dcc.service restarted with the restored owner files"
    fi
    mv "$STATE/owner-reload.pending" "$STATE/owner-reload.done-$STAMP"
  fi
  production
  [ "$warnings" = 0 ] && echo "OWNER_ROLLBACK_DONE (log $LOG)" || echo "OWNER_ROLLBACK_DONE_WITH_WARNINGS (log $LOG)"
  exit 0
fi

step "preflight"
production
free_gib=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
[ "$free_gib" -ge 21 ] || fail "free space ${free_gib} GiB (keep the 20 GiB reserve)"
avail_mib=$(awk '/^MemAvailable:/{print int($2/1024)}' /proc/meminfo)
[ "$avail_mib" -ge 900 ] || fail "MemAvailable ${avail_mib} MiB < 900"
sudo systemctl is-active --quiet nexolab-dev-session.service || fail "the development session is not active"
asdev test -f "$CURRENT/control_center.py" || fail "DCC release missing ($CURRENT)"
asdev test -f "$CURRENT/dev_supervisor.py" || fail "Dev Supervisor missing ($CURRENT)"
for u in $UNITS; do
  if [ -e "$SYSTEMD_DIR/$u" ]; then
    cmp -s "$SYSTEMD_DIR/$u" "$WORK/$u" && echo "  $u already installed (identical)" || fail "$SYSTEMD_DIR/$u exists with other content"
  else
    echo "  will install $SYSTEMD_DIR/$u"
  fi
done
holder=$(sudo ss -ltnpH '( sport = :8765 )' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)
if [ -n "$holder" ]; then
  owner=$(ps -o user= -p "$holder" | tr -d ' '); cmd=$(ps -o args= -p "$holder")
  echo "  127.0.0.1:8765 held by pid $holder ($owner): ${cmd:0:120}"
  { [ "$owner" = "$DEV" ] && [[ "$cmd" == *control_center.py* ]]; } || fail "port 8765 is held by something other than the dev preview"
fi
read_serve "$WORK/serve-preflight.json"
python3 -I "$TOOL" summary "$WORK/serve-preflight.json" | sed 's/^/  /'
if python3 -I "$TOOL" has "$WORK/serve-preflight.json" "$SERVE_PORT"; then
  if [ -f "$STATE/serve-$SERVE_PORT.json" ]; then echo "  $SERVE_PORT was created by this package earlier (recorded)"
  elif [ -f "$STATE/serve-$SERVE_PORT.pending" ]; then echo "  NOTE: $SERVE_PORT is left from an unfinished --apply (pending); --rollback removes it"
  elif python3 -I "$TOOL" intended "$WORK/serve-preflight.json" "$SERVE_PORT" http://127.0.0.1:8765; then
    echo "  NOTE: $SERVE_PORT already proxies to the Control Center (not created by this package); it will be used, left unchanged and never removed by --rollback"
  else
    echo "  BLOCKER: $SERVE_PORT already serves something other than the Control Center; it is left untouched"
    serve_conflict=1
  fi
else
  echo "  will add Serve https:$SERVE_PORT -> http://127.0.0.1:8765 (tailnet only), recorded for rollback"
fi
login=$(sudo tailscale status --json | python3 -I -c 'import json,sys
d=json.load(sys.stdin); s=d.get("Self") or {}
u=(d.get("User") or {}).get(str(s.get("UserID")), {})
print("" if s.get("Tags") else u.get("LoginName",""))') || fail "cannot read tailscale status"
echo "  Tailscale login of this node's owner: ${login:-<tagged node: you will be asked>}"
echo "  will write ~$DEV/.config/nexolab-dev/dcc-url = $DCC_URL and dcc-owner-login (backup of a different existing file)"
echo "  will set the Telegram menu button «DCC» for the existing development chat"
if [ "$MODE" = report ]; then
  echo
  [ "${serve_conflict:-0}" = 0 ] || echo "REPORT_ONLY: --apply would stop: free port $SERVE_PORT first (it is not changed by this package)."
  echo "REPORT_ONLY: nothing changed (log $LOG). Run with --apply to install."; exit 0
fi
[ "${serve_conflict:-0}" = 0 ] || fail "port $SERVE_PORT serves something other than the Control Center; nothing changed — free it first"

step "owner login"
if [ -z "$login" ]; then read -r -p "  Your Tailscale login (as on your iPhone): " login; fi
read -r -p "  Allow ONLY '$login' to open the Control Center remotely? [y/N] " answer
[ "$answer" = y ] || fail "owner login not confirmed"
[[ "$login" =~ ^[^[:space:]]{3,256}$ ]] || fail "invalid login"
package_lock

step "B. owner files (backup and journal before overwrite)"
# Phase 1 (nexolab-dev): back up every file that will change; nothing is replaced yet.
plan=$(asdev python3 -I - "$DCC_URL" "$login" "$STAMP" <<'PY'
import json, os, stat, sys
from pathlib import Path
cfg = Path.home() / ".config/nexolab-dev"
cfg.mkdir(mode=0o700, parents=True, exist_ok=True)
plan = {}
for name, value in (("dcc-url", sys.argv[1]), ("dcc-owner-login", sys.argv[2])):
    path, text = cfg / name, value + "\n"
    info = path.lstat() if path.exists() or path.is_symlink() else None
    private = info is not None and stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid() and not info.st_mode & 0o077
    if private and path.read_text() == text:   # the dashboard rejects a non-private file, so 0644 is "changed"
        print(f"  {name}: unchanged", file=sys.stderr)
        continue
    backup = None
    if path.exists():
        data = path.read_bytes()
        for index in range(1000):   # a new, never-overwritten file even within the same second
            backup = f"{name}.before-{sys.argv[3]}" + (f".{index}" if index else "")
            try:
                fd = os.open(cfg / backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                continue
            with os.fdopen(fd, "wb") as handle:
                handle.write(data)
                handle.flush()
                os.fsync(handle.fileno())
            break
        else:
            raise SystemExit("no free backup name")
        print(f"  {name}: previous content kept as {backup}", file=sys.stderr)
    plan[name] = {"backup": backup, "value": text}
print(json.dumps(plan))
PY
) || fail "owner-file backups not created; nothing replaced"
# Journal (owner state, durable) before any replacement; the first record per file is kept until rollback.
python3 -I - "$STATE/owner-files.json" "$plan" <<'PY'
import json, os, sys
path, plan = sys.argv[1], json.loads(sys.argv[2])
record = json.load(open(path)) if os.path.exists(path) else {}
for name, entry in plan.items():
    record.setdefault(name, {"backup": entry["backup"]})
tmp = path + ".new"
with open(tmp, "w") as handle:
    json.dump(record, handle)
    handle.flush()
    os.fsync(handle.fileno())
os.replace(tmp, path)
PY
# Phase 2 (nexolab-dev): replace the planned files.
asdev python3 -I - "$plan" <<'PY' || fail "owner files not fully written; the journal allows --rollback"
import json, os, sys
from pathlib import Path
cfg = Path.home() / ".config/nexolab-dev"
for name, entry in json.loads(sys.argv[1]).items():
    tmp = cfg / (name + ".new")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
    os.fchmod(fd, 0o600)   # O_CREAT keeps the mode of a stale existing temporary file
    with os.fdopen(fd, "w") as handle:
        handle.write(entry["value"])
    tmp.replace(cfg / name)
    print(f"  {name}: written (0600)", file=sys.stderr)
PY

step "A. DCC units"
for u in $UNITS; do
  if [ ! -e "$SYSTEMD_DIR/$u" ]; then
    journal_unit created "$u"
    sudo install -o root -g root -m 0644 "$WORK/$u" "$SYSTEMD_DIR/$u"
    echo "  installed $u (recorded)"
  fi
done
sudo systemctl daemon-reload
for u in nexolab-dev-dcc.service nexolab-dev-notify-drain.timer; do
  if [ "$(sudo systemctl is-enabled "$u" 2>/dev/null || true)" != enabled ]; then
    journal_unit enabled "$u"
    sudo systemctl enable "$u"
    echo "  enabled $u (recorded)"
  fi
done
holder=$(sudo ss -ltnpH '( sport = :8765 )' | sed -n 's/.*pid=\([0-9]*\).*/\1/p' | head -1)
if [ -n "$holder" ] && [ "$(sudo systemctl show -p MainPID --value nexolab-dev-dcc.service)" != "$holder" ]; then
  owner=$(ps -o user= -p "$holder" | tr -d ' '); cmd=$(ps -o args= -p "$holder")
  { [ "$owner" = "$DEV" ] && [[ "$cmd" == *control_center.py* ]]; } || fail "port 8765 is held by something other than the dev preview"
  asdev kill -TERM "$holder"
  for _ in $(seq 1 20); do kill -0 "$holder" 2>/dev/null || break; sleep 0.5; done
  echo "  stopped the tmux preview (pid $holder)"
fi
sudo systemctl restart nexolab-dev-dcc.service
sudo systemctl start nexolab-dev-notify-drain.timer
for _ in $(seq 1 30); do [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/api/status)" = 200 ] && break; sleep 1; done
[ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/api/status)" = 200 ] || fail "dashboard not answering on 127.0.0.1:8765"
echo "  active: $(sudo systemctl is-active nexolab-dev-dcc.service) / timer $(sudo systemctl is-active nexolab-dev-notify-drain.timer)"

step "C. Tailscale Serve :$SERVE_PORT (one locked step)"
PENDING="$STATE/serve-$SERVE_PORT.pending"
new_pending=0
if [ ! -f "$STATE/serve-$SERVE_PORT.json" ] && [ ! -f "$PENDING" ]; then
  printf '%s\n' "$STAMP" >"$PENDING"; new_pending=1   # durable intent before any change
fi
rc=0; serve_locked add "$SERVE_PORT" "$WORK" "$TOOL" || rc=$?
case "$rc" in
  3|5|8|10|13|75) [ "$new_pending" = 0 ] || rm -f -- "$PENDING" ;;   # nothing of this run left unverified
esac
case "$rc" in
  0) cp "$WORK/serve-added.json" "$STATE/serve-$SERVE_PORT.json.new" && mv "$STATE/serve-$SERVE_PORT.json.new" "$STATE/serve-$SERVE_PORT.json" \
       || fail "$SERVE_PORT added but its ownership record could not be saved; kept as pending — run --rollback or --apply again"
     rm -f -- "$PENDING"   # retired only after the ownership record is durable
     echo "  only $SERVE_PORT added; existing routes, Funnel and Services unchanged (recorded for rollback)" ;;
  10) echo "  $SERVE_PORT already proxies to the Control Center; left unchanged" ;;
  13) fail "port $SERVE_PORT now serves something other than the Control Center; Serve left untouched — free it and re-run --apply" ;;
  75) fail "a deployment or broker operation is running; nothing changed in Serve; re-run --apply later" ;;
  3) fail "cannot read Tailscale Serve status; nothing changed in Serve" ;;
  4) fail "tailscale serve command failed; recorded as pending (--rollback removes $SERVE_PORT if it is present)" ;;
  5) fail "Serve snapshot differed beyond the new route; $SERVE_PORT removed again" ;;
  8) fail "Serve could not be read after adding $SERVE_PORT; the route was removed again" ;;
  6|9) fail "$SERVE_PORT was added but could not be verified or removed; it is recorded as pending — run --rollback when Serve is readable" ;;
  *) fail "Serve step stopped (code $rc); check 'tailscale serve status' now" ;;
esac

step "D. Telegram menu button (Mini App)"
if [ ! -f "$STATE/menu.json" ]; then   # keep the button from before the first --apply for --rollback
  previous=$(asdev python3 -I -B "$CURRENT/dev_supervisor.py" menu --get) \
    || fail "cannot read the current Telegram menu button; nothing changed in Telegram — re-run --apply or --rollback"
  python3 -I - "$STATE/menu.json" "$previous" <<'PY'
import json, os, sys
path = sys.argv[1]
tmp = path + ".new"
with open(tmp, "w") as handle:
    json.dump({"previous": json.loads(sys.argv[2])}, handle)
    handle.flush()
    os.fsync(handle.fileno())
os.replace(tmp, path)
PY
fi
asdev python3 -I -B "$CURRENT/dev_supervisor.py" menu \
  || fail "Telegram menu button not set; units and Serve are installed — re-run --apply (idempotent) or --rollback"

step "verification"
printf '  %-40s %s\n' "loopback /api/status" "$(curl -s -m 3 -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/api/status)"
printf '  %-40s %s\n' "$DCC_URL (this node's identity)" "$(curl -s -m 8 -o /dev/null -w '%{http_code}' "$DCC_URL")"
production
echo
echo "OWNER_PACKAGE_DONE (log $LOG)"
echo "On the iPhone with Tailscale on: open $DCC_URL in Safari, and the «DCC» menu button in the bot chat."
