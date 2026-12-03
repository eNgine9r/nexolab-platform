#!/usr/bin/env bash
# Deploy a version-pinned Control Center release for the development identity (#2071 DCC-05).
# No root: builds ~/.local/lib/nexolab-dev-dcc/releases/<sha> from a merged commit, runs the
# self-tests there, switches the `current` link atomically and restarts only the running
# nexolab-dev-dcc.service process (systemd's Restart=always starts the new release).
# Usage: deploy-dcc-release.sh <40-hex commit> [--no-restart]
set -Eeuo pipefail
umask 077
SHA=${1:-}
RESTART=yes
[ "${2:-}" = "--no-restart" ] && RESTART=no
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || { echo "usage: $0 <40-hex commit> [--no-restart]" >&2; exit 64; }
[ "$(id -un)" = nexolab-dev ] || { echo "DCC_DEPLOY_BLOCKED: run as nexolab-dev" >&2; exit 1; }
REPO=${NEXOLAB_DEV_REPO:-$HOME/nexolab-platform}
BASE=$HOME/.local/lib/nexolab-dev-dcc
REL=$BASE/releases/$SHA
SRC=docs/operations/dev-session/control-center
export PYTHONDONTWRITEBYTECODE=1

git -C "$REPO" cat-file -e "$SHA^{commit}" || { echo "DCC_DEPLOY_BLOCKED: unknown commit" >&2; exit 1; }
git -C "$REPO" merge-base --is-ancestor "$SHA" origin/main || { echo "DCC_DEPLOY_BLOCKED: commit is not on origin/main" >&2; exit 1; }
free_kib=$(df -k --output=avail / | tail -1 | tr -dc 0-9)
[ "$free_kib" -ge $((20 * 1024 * 1024 + 65536)) ] || { echo "DCC_DEPLOY_BLOCKED: 20 GiB reserve" >&2; exit 1; }

mkdir -p -m 0700 "$BASE/releases"
if [ ! -d "$REL" ]; then
  stage=$(mktemp -d "$BASE/releases/.stage-XXXXXX")
  git -C "$REPO" archive --format=tar "$SHA" "$SRC" | tar -x -C "$stage" --strip-components=4 --no-same-owner
  chmod -R go-rwx "$stage"
  mv -T "$stage" "$REL"
fi
for file in control_center.py github_panel.py github_status.py dev_supervisor.py event_outbox.py; do
  [ -f "$REL/$file" ] || { echo "DCC_DEPLOY_BLOCKED: $file missing in the release" >&2; exit 1; }
done
( cd "$REL" && python3 -I -B control_center.py --self-test >/dev/null 2>&1 && python3 -I -B dev_supervisor.py self-test >/dev/null 2>&1 \
    && python3 -I -B event_outbox.py >/dev/null 2>&1 ) || { echo "DCC_DEPLOY_BLOCKED: self-tests failed in the release" >&2; exit 1; }

previous=$(readlink "$BASE/current" 2>/dev/null || true)
ln -sfn "releases/$SHA" "$BASE/.current-new"
mv -T "$BASE/.current-new" "$BASE/current"
echo "current: ${previous:-none} -> releases/$SHA"

if [ "$RESTART" = yes ]; then
  pid=$(systemctl show -p MainPID --value nexolab-dev-dcc.service 2>/dev/null || echo 0)
  if [ "${pid:-0}" -gt 1 ] && [ "$(stat -c %U "/proc/$pid" 2>/dev/null)" = nexolab-dev ]; then
    kill -TERM "$pid"
    for _ in $(seq 1 60); do
      new=$(systemctl show -p MainPID --value nexolab-dev-dcc.service 2>/dev/null || echo 0)
      [ "${new:-0}" -gt 1 ] && [ "$new" != "$pid" ] && break
      sleep 0.5
    done
    echo "restarted: pid $pid -> ${new:-0}"
  else
    echo "service not running; nothing restarted"
  fi
fi
for _ in $(seq 1 40); do
  code=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8765/api/status || true)
  [ "$code" = 200 ] && break
  sleep 0.5
done
echo "api/status: ${code:-none}"
[ "$RESTART" = no ] || [ "$code" = 200 ] || { echo "DCC_DEPLOY_CHECK_FAILED: roll back with $0 ${previous#releases/}" >&2; exit 1; }
echo DCC_DEPLOY_DONE
