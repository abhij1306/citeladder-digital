#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: sudo deploy/uninstall.sh [--purge] [--non-interactive] [--dir <path>]

Stops and removes every CiteLadder Digital container and its systemd timers. Data is kept
unless --purge is given: --purge also deletes all volumes (every database), the CiteLadder
images and the install directory with its .env. Interactive runs ask for confirmation.
USAGE
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=deploy/lib/common.sh
source "$root/deploy/lib/common.sh"

interactive=true
purge=false
dir="$(install_dir)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --) shift ;;
    --purge) purge=true; shift ;;
    --non-interactive) interactive=false; shift ;;
    --dir) [[ $# -ge 2 ]] || { usage >&2; exit 2; }; dir="$2"; shift 2 ;;
    -h | --help) usage; exit 0 ;;
    *) printf 'unknown argument: %s\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ ! -t 0 ]]; then interactive=false; fi

dir="$(realpath -m "$dir")"
case "$dir" in
  / | /opt | /usr | /usr/* | /etc | /etc/* | /var | /home | /root | /tmp | /bin | /sbin | /lib* | /boot | /srv | /mnt | "$HOME")
    die "refusing to use $dir as the install directory"
    ;;
  *) ;;
esac
env_file="$dir/.env"
if [[ "$interactive" == true ]]; then
  if [[ "$purge" == true ]]; then
    read -r -p "Delete ALL CiteLadder data in $dir and its Docker volumes? Type 'delete' to confirm: " answer
    [[ "$answer" == delete ]] || die "cancelled"
  else
    read -r -p "Stop and remove CiteLadder Digital (data is kept)? [y/N] " answer
    [[ "$answer" =~ ^[Yy]$ ]] || die "cancelled"
  fi
fi

if command -v systemctl >/dev/null && [[ -d /etc/systemd/system ]]; then
  shopt -s nullglob
  units=(/etc/systemd/system/citeladder-*.timer /etc/systemd/system/citeladder-*.service)
  shopt -u nullglob
  for unit in "${units[@]}"; do
    systemctl disable --now "$(basename "$unit")" >/dev/null 2>&1 || true
    rm -f "$unit"
  done
  if [[ ${#units[@]} -gt 0 ]]; then systemctl daemon-reload || true; fi
fi

if [[ ! -f "$env_file" || ! -f "$dir/$CITELADDER_MARKER" ]]; then
  log "nothing installed in $dir (no $CITELADDER_MARKER from deploy/install.sh)"
  exit 0
fi

log "stopping CiteLadder Digital"
if [[ "$purge" == true ]]; then
  CITELADDER_DIR="$dir" bash "$root/deploy/apps.sh" down --volumes
  mapfile -t images < <(docker image ls --filter 'reference=citeladder/*' --format '{{.Repository}}:{{.Tag}}')
  if [[ ${#images[@]} -gt 0 ]]; then docker image rm "${images[@]}" >/dev/null || warn "some CiteLadder images are still in use"; fi
  rm -rf "$dir"
  log "removed $dir, the CiteLadder images and all CiteLadder volumes"
else
  CITELADDER_DIR="$dir" bash "$root/deploy/apps.sh" down
  log "containers removed; data volumes and $env_file are kept (use --purge to delete them)"
fi
