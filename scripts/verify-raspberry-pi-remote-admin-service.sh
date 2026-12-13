#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
SERVICE_NAME="nexolab-remote-desktop-commander.service"
GUARD_TIMER_NAME="nexolab-remote-desktop-conflict-guard.timer"
SOURCE_CONFIG="${ROOT_DIR}/infrastructure/remote-admin/desktop-commander-source.env"
HOME_DIR="${NEXOLAB_REMOTE_ADMIN_HOME:-${HOME}}"
SYSTEMD_USER_DIR="${NEXOLAB_SYSTEMD_USER_DIR:-${HOME_DIR}/.config/systemd/user}"
PACKAGE_BASE="${NEXOLAB_REMOTE_ADMIN_PACKAGE_ROOT:-${HOME_DIR}/.local/share/nexolab-remote-admin}"
NODE_VERSION="$(tr -d '[:space:]' <"${ROOT_DIR}/.nvmrc")"
NODE="${NEXOLAB_NODE_BIN_DIR:-${HOME_DIR}/.nvm/versions/node/v${NODE_VERSION}/bin}/node"
UNIT_TARGET="${SYSTEMD_USER_DIR}/${SERVICE_NAME}"
RESTART=0
POLICY_ONLY=0
STATE_FILE=""
CHECK_RELEASE=""

usage() {
  cat <<'USAGE'
Usage: verify-raspberry-pi-remote-admin-service.sh [--policy-only] [--restart] [--state-file PATH]
       verify-raspberry-pi-remote-admin-service.sh --check-release RELEASE_DIR

Verifies pinned package provenance plus the effective NEXOLAB Remote Desktop Commander
user-service policy. --restart is allowed only outside the managed service cgroup.
--check-release verifies an inactive tree without contacting systemd or loading package code.
USAGE
}

if [[ "${1:-}" == "--check-release" ]]; then
  [[ $# -eq 2 && -n "$2" ]] || { usage >&2; exit 2; }
  CHECK_RELEASE="$2"
  shift 2
fi
while (($# > 0)); do
  case "$1" in
    --policy-only) POLICY_ONLY=1 ;;
    --restart) RESTART=1 ;;
    --state-file) shift; [[ $# -gt 0 ]] || { echo 'Missing --state-file value.' >&2; exit 2; }; STATE_FILE="$1" ;;
    -h|--help) usage; exit 0 ;;
    *) printf 'Unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done
[[ "${RESTART}" == "1" && "${POLICY_ONLY}" == "1" ]] && { echo 'Choose either --policy-only or --restart, not both.' >&2; exit 2; }
[[ "${EUID}" -ne 0 ]] || { echo 'Run as the ordinary NEXOLAB user, not root.' >&2; exit 1; }
[[ -f "${SOURCE_CONFIG}" ]] || { printf 'Missing source pin: %s\n' "${SOURCE_CONFIG}" >&2; exit 1; }
# shellcheck disable=SC1090
source "${SOURCE_CONFIG}"

EXPECTED_RELEASE="${PACKAGE_BASE}/releases/${DESKTOP_COMMANDER_SOURCE_SHA}"
CURRENT_ROOT="${PACKAGE_BASE}/current"
ENTRYPOINT="${CURRENT_ROOT}/node_modules/@wonderwhy-er/desktop-commander/dist/index.js"

export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
export DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=${XDG_RUNTIME_DIR}/bus}"

property() { systemctl --user show "${SERVICE_NAME}" -p "$1" --value; }

write_state() {
  local rc=$?
  trap - EXIT
  if [[ -n "${STATE_FILE}" ]]; then
    umask 077
    mkdir -p "$(dirname -- "${STATE_FILE}")"
    {
      printf 'timestamp=%s\nservice=%s\nsource_sha=%s\n' "$(date -Is)" "${SERVICE_NAME}" "${DESKTOP_COMMANDER_SOURCE_SHA}"
      if ((rc == 0)); then printf 'status=success\n'; else printf 'status=failure\n'; fi
      printf 'exit_code=%s\n' "${rc}"
      printf 'main_pid=%s\n' "$(property MainPID 2>/dev/null || printf 'unknown')"
    } >"${STATE_FILE}"
  fi
  exit "${rc}"
}
trap write_state EXIT

verify_release() {
  local root="$1" manifest="$1/NEXOLAB_SOURCE.env"
  local package="$1/node_modules/@wonderwhy-er/desktop-commander"
  local device="${package}/dist/remote-device/device.js" channel="${package}/dist/remote-device/remote-channel.js"
  local digest version item
  for item in "${root}" "${root}/node_modules" "${root}/node_modules/@wonderwhy-er" "${package}" "${package}/dist"; do
    [[ -d "${item}" && ! -L "${item}" ]] || { echo 'Invalid release directory.' >&2; return 1; }
  done
  [[ -f "${manifest}" && ! -L "${manifest}" ]] || { echo 'Missing release provenance.' >&2; return 1; }
  grep -Fxq "version=${DESKTOP_COMMANDER_VERSION}" "${manifest}" || { echo 'Version provenance mismatch.' >&2; return 1; }
  grep -Fxq "source_repo=${DESKTOP_COMMANDER_SOURCE_REPO}" "${manifest}" || { echo 'Source repository provenance mismatch.' >&2; return 1; }
  grep -Fxq "source_sha=${DESKTOP_COMMANDER_SOURCE_SHA}" "${manifest}" || { echo 'Source SHA provenance mismatch.' >&2; return 1; }
  grep -Fxq "dist_integrity=${DESKTOP_COMMANDER_DIST_INTEGRITY}" "${manifest}" || { echo 'npm integrity provenance mismatch.' >&2; return 1; }
  # A copied provenance file alone must never validate a pre-staged release.
  digest="$(
    cd -- "${package}" || exit 1
    [[ -f package.json && ! -L package.json && -z "$(find dist ! -type d ! -type f -print -quit)" ]] || exit 1
    find dist package.json -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum
  )" || { echo 'Cannot digest release files.' >&2; return 1; }
  [[ "${digest%% *}" == "${DESKTOP_COMMANDER_RUNTIME_SHA256}" ]] || { echo 'Runtime digest mismatch.' >&2; return 1; }
  version="$("${NODE}" -e 'const p=JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
    if (p.name !== "@wonderwhy-er/desktop-commander" || p.bin?.["desktop-commander"] !== "dist/index.js") process.exit(1);
    console.log(p.version)' "${package}/package.json")" || return 1
  [[ "${version}" == "${DESKTOP_COMMANDER_VERSION}" ]] || { echo 'Unexpected package version.' >&2; return 1; }
  grep -Fq 'await runRemote();' "${package}/dist/index.js" || { echo 'Remote entrypoint missing.' >&2; return 1; }
  grep -Fq 'new MCPDevice({ persistSession })' "${package}/dist/npm-scripts/remote.js" || { echo 'Remote device startup missing.' >&2; return 1; }
  grep -Fq 'review_once_v1: true' "${channel}" || { echo 'Review-once capability missing.' >&2; return 1; }
  grep -Fq 'this.sessionRefreshedHandler?.(' "${channel}" &&
    grep -Fq 'onSessionRefreshed((session) => void this.savePersistedConfig(session))' "${device}" &&
    grep -Fq 'await writeFileAtomic(this.configPath, text, { mode: 0o600 })' "${device}" &&
    grep -Fq 'await this.configWriteChain;' "${device}" ||
    { echo 'Rotated-session persistence or shutdown drain missing.' >&2; return 1; }
}

if [[ -n "${CHECK_RELEASE}" ]]; then
  verify_release "${CHECK_RELEASE}"
  printf 'release_verified=%s\n' "${DESKTOP_COMMANDER_SOURCE_SHA}"
  exit 0
fi

verify_source() {
  local resolved
  resolved="$(readlink -f "${CURRENT_ROOT}" 2>/dev/null || true)"
  [[ "${resolved}" == "${EXPECTED_RELEASE}" ]] || { printf 'Unexpected current release: %s\n' "${resolved:-missing}" >&2; return 1; }
  verify_release "${EXPECTED_RELEASE}"
}

verify_policy() {
  local fragment dropins restart_policy stdout_policy stderr_policy kill_mode cpu_weight io_weight exec_start
  fragment="$(property FragmentPath)"
  dropins="$(property DropInPaths)"
  restart_policy="$(property Restart)"
  stdout_policy="$(property StandardOutput)"
  stderr_policy="$(property StandardError)"
  kill_mode="$(property KillMode)"
  cpu_weight="$(property CPUWeight)"
  io_weight="$(property IOWeight)"
  exec_start="$(property ExecStart)"
  [[ "${fragment}" == "${UNIT_TARGET}" ]] || { printf 'Unexpected FragmentPath: %s\n' "${fragment}" >&2; return 1; }
  [[ -z "${dropins}" ]] || { printf 'Refusing effective service drop-ins: %s\n' "${dropins}" >&2; return 1; }
  [[ "${restart_policy}" == "always" ]] || { printf 'Unexpected Restart policy: %s\n' "${restart_policy}" >&2; return 1; }
  [[ "${stdout_policy}" == "null" ]] || { printf 'Unexpected StandardOutput policy: %s\n' "${stdout_policy}" >&2; return 1; }
  [[ "${stderr_policy}" == "journal" ]] || { printf 'Unexpected StandardError policy: %s\n' "${stderr_policy}" >&2; return 1; }
  [[ "${kill_mode}" == "mixed" ]] || { printf 'Unexpected KillMode: %s\n' "${kill_mode}" >&2; return 1; }
  [[ "${cpu_weight}" == "200" ]] || { printf 'Unexpected CPUWeight: %s\n' "${cpu_weight}" >&2; return 1; }
  [[ "${io_weight}" == "200" ]] || { printf 'Unexpected IOWeight: %s\n' "${io_weight}" >&2; return 1; }
  [[ "${exec_start}" == *"path=${NODE}"* ]] || { printf 'Unexpected ExecStart node path: %s\n' "${exec_start}" >&2; return 1; }
  [[ "${exec_start}" == *"${ENTRYPOINT} remote"* ]] || { printf 'Unexpected ExecStart entrypoint: %s\n' "${exec_start}" >&2; return 1; }
  [[ "${exec_start}" != *"npx"* && "${exec_start}" != *"@latest"* ]] || { printf 'Unpinned ExecStart rejected: %s\n' "${exec_start}" >&2; return 1; }
}

verify_source
verify_policy
ENABLED="$(systemctl --user is-enabled "${SERVICE_NAME}")"
[[ "${ENABLED}" == "enabled" ]] || { printf 'Service is not enabled: %s\n' "${ENABLED}" >&2; exit 1; }
GUARD_ENABLED="$(systemctl --user is-enabled "${GUARD_TIMER_NAME}" 2>/dev/null || true)"
[[ "${GUARD_ENABLED}" == "enabled" ]] || { printf 'Conflict guard timer is not enabled: %s\n' "${GUARD_ENABLED:-missing}" >&2; exit 1; }

if [[ "${RESTART}" == "1" ]]; then
  grep -Fq "/${SERVICE_NAME}" "/proc/$$/cgroup" 2>/dev/null && { echo 'Refusing to restart the managed service from inside its own cgroup.' >&2; exit 1; }
  BEFORE_RESTARTS="$(property NRestarts)"
  systemctl --user restart "${SERVICE_NAME}"
  sleep 5
  ACTIVE_A="$(systemctl --user is-active "${SERVICE_NAME}" || true)"
  PID_A="$(property MainPID)"
  RESTARTS_A="$(property NRestarts)"
  sleep 12
  ACTIVE_B="$(systemctl --user is-active "${SERVICE_NAME}" || true)"
  PID_B="$(property MainPID)"
  RESTARTS_B="$(property NRestarts)"
  [[ "${ACTIVE_A}" == "active" && "${ACTIVE_B}" == "active" && "${PID_A}" != "0" && "${PID_A}" == "${PID_B}" ]] || {
    printf 'Service did not remain stable after restart: active=%s/%s pid=%s/%s\n' "${ACTIVE_A}" "${ACTIVE_B}" "${PID_A}" "${PID_B}" >&2; exit 1;
  }
  [[ "${RESTARTS_A}" == "${RESTARTS_B}" ]] || {
    printf 'Service restarted unexpectedly after controlled restart: before=%s stable_window=%s/%s\n' "${BEFORE_RESTARTS}" "${RESTARTS_A}" "${RESTARTS_B}" >&2; exit 1;
  }
  printf 'service_restart_counter_before=%s\nservice_restart_counter_after=%s\n' "${BEFORE_RESTARTS}" "${RESTARTS_B}"
  verify_source
  verify_policy
fi

if [[ "${POLICY_ONLY}" != "1" ]]; then
  ACTIVE="$(systemctl --user is-active "${SERVICE_NAME}" || true)"
  MAIN_PID="$(property MainPID)"
  [[ "${ACTIVE}" == "active" && "${MAIN_PID}" != "0" ]] || { printf 'Service runtime verification failed: active=%s pid=%s\n' "${ACTIVE}" "${MAIN_PID}" >&2; exit 1; }
  GUARD_ACTIVE="$(systemctl --user is-active "${GUARD_TIMER_NAME}" 2>/dev/null || true)"
  [[ "${GUARD_ACTIVE}" == "active" ]] || { printf 'Conflict guard timer is not active: %s\n' "${GUARD_ACTIVE:-missing}" >&2; exit 1; }
  printf 'service_active=%s\nservice_main_pid=%s\nguard_timer_active=%s\n' "${ACTIVE}" "${MAIN_PID}" "${GUARD_ACTIVE}"
fi

printf 'service_enabled=%s\nguard_timer_enabled=%s\nsource_sha=%s\neffective_release=%s\n' "${ENABLED}" "${GUARD_ENABLED}" "${DESKTOP_COMMANDER_SOURCE_SHA}" "$(readlink -f "${CURRENT_ROOT}")"
printf 'effective_fragment=%s\neffective_restart=%s\neffective_standard_output=%s\neffective_standard_error=%s\neffective_dropins=none\n' \
  "$(property FragmentPath)" "$(property Restart)" "$(property StandardOutput)" "$(property StandardError)"
printf 'effective_cpu_weight=%s\neffective_io_weight=%s\n' "$(property CPUWeight)" "$(property IOWeight)"
