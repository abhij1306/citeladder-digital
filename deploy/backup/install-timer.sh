#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: sudo deploy/backup/install-timer.sh [--non-interactive] [--dir <path>] [--unit-dir <path>]

Installs two systemd timers for this checkout and install directory:
  citeladder-backup.timer        nightly 21:00 UTC (02:30 Asia/Kolkata): deploy/backup/backup.sh
  citeladder-restore-test.timer  Sundays 23:00 UTC: deploy/backup/restore-test.sh
Both catch up after downtime (Persistent=true). Safe to re-run. Without a running systemd
(containers) the units are written but not enabled. deploy/uninstall.sh removes them.

  --unit-dir <path>  Where to write the units (default /etc/systemd/system).
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

dir="$(install_dir)"
unit_dir=/etc/systemd/system
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --non-interactive) shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    --unit-dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; unit_dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
[[ "$dir" != *[[:space:]]* && "$root" != *[[:space:]]* ]] || die "paths with spaces are not supported in systemd units"

write_unit() {
  local name="$1" content="$2"
  local path="$unit_dir/$name"
  if [[ -f "$path" && "$(cat "$path")" == "$content" ]]; then return 0; fi
  printf '%s\n' "$content" >"$path.tmp"
  chmod 644 "$path.tmp"
  mv "$path.tmp" "$path"
  log "wrote $path"
}

service() {
  local description="$1" script="$2"
  cat <<UNIT
[Unit]
Description=$description
Wants=network-online.target docker.service
After=network-online.target docker.service

[Service]
Type=oneshot
Environment=CITELADDER_DIR=$dir
ExecStart=/usr/bin/env bash $root/deploy/backup/$script --non-interactive --dir $dir
UNIT
}

timer() {
  local description="$1" calendar="$2"
  cat <<UNIT
[Unit]
Description=$description

[Timer]
OnCalendar=$calendar
Persistent=true
RandomizedDelaySec=10min

[Install]
WantedBy=timers.target
UNIT
}

mkdir -p "$unit_dir"
write_unit citeladder-backup.service "$(service "CiteLadder Digital nightly backup" backup.sh)"
write_unit citeladder-backup.timer "$(timer "CiteLadder Digital nightly backup" "*-*-* 21:00:00 UTC")"
write_unit citeladder-restore-test.service "$(service "CiteLadder Digital weekly restore test" restore-test.sh)"
write_unit citeladder-restore-test.timer "$(timer "CiteLadder Digital weekly restore test" "Sun *-*-* 23:00:00 UTC")"

if [[ "$unit_dir" == /etc/systemd/system && -d /run/systemd/system ]] && command -v systemctl >/dev/null; then
  systemctl daemon-reload
  systemctl enable --now citeladder-backup.timer citeladder-restore-test.timer >/dev/null
  log "backup timers enabled: $(systemctl list-timers 'citeladder-*' --no-legend | wc -l) active"
else
  warn "systemd is not running here: units written to $unit_dir but not enabled"
fi
