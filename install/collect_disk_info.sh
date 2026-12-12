#!/bin/bash

# Project N.O.M.A.D. — Disk Info Collector
# Collects disk layout and filesystem usage, outputting a consistent JSON schema
# on both Linux and macOS.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Source platform detection if available (won't exist inside the sidecar container)
if [[ -f "${SCRIPT_DIR}/platform.sh" ]]; then
  source "${SCRIPT_DIR}/platform.sh"
else
  PLATFORM="$(uname -s)"
  case "$PLATFORM" in
    Linux)  PLATFORM="linux" ;;
    Darwin) PLATFORM="darwin" ;;
  esac
fi

# Determine output path. On macOS the launchd job writes outside NOMAD_HOME (see NOMAD_DISK_INFO_DIR in
# install_nomad.sh): background jobs may not write to external drives, where NOMAD_HOME often lives.
OUTPUT_DIR="${NOMAD_DISK_INFO_DIR:-${NOMAD_HOME:-/opt/project-nomad}/storage}"
OUTPUT_FILE="${OUTPUT_DIR}/nomad-disk-info.json"

collect_linux() {
  DISK_LAYOUT=$(lsblk --json -o NAME,SIZE,TYPE,MODEL,SERIAL,VENDOR,ROTA,TRAN)

  FS_SIZE=$(df -B1 -x tmpfs -x devtmpfs -x squashfs | tail -n +2 | \
  awk 'BEGIN {print "["}
      {
          if (NR > 1) printf ","
          gsub(/%/, "", $5)
          printf "{\"fs\":\"%s\",\"size\":%s,\"used\":%s,\"available\":%s,\"use\":%s,\"mount\":\"%s\"}",
                  $1, $2, $3, $4, $5, $6
      }
      END {print "]"}')

  cat > "$OUTPUT_FILE" << EOF
{
"diskLayout": $DISK_LAYOUT,
"fsSize": $FS_SIZE
}
EOF
}

collect_darwin() {
  # Parsing diskutil's plists is done in JavaScript for Automation (ships with macOS): it handles APFS
  # containers, external SSDs and USB sticks, and leaves disk images out. See collect_disk_info_macos.js.
  local json tmp
  if ! json=$(/usr/bin/osascript -l JavaScript "${SCRIPT_DIR}/collect_disk_info_macos.js" 2>&1); then
    echo "$(date '+%Y-%m-%d %H:%M:%S') disk info collection failed: ${json}" >&2
    return 1
  fi

  # Write atomically so the admin never reads a half-written file
  tmp="${OUTPUT_FILE}.tmp"
  printf '%s\n' "$json" > "$tmp" && mv -f "$tmp" "$OUTPUT_FILE"
}

# Main loop — runs once if OUTPUT_FILE dir doesn't exist yet (host-side cron/launchd mode)
# or loops every 300s (container mode)
run_collection() {
  if [[ "$PLATFORM" == "darwin" ]]; then
    collect_darwin
  else
    collect_linux
  fi
}

# If run directly (not sourced), execute collection
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  # Ensure output directory exists
  mkdir -p "$(dirname "$OUTPUT_FILE")"

  # Check if we're running in a loop (container mode) or one-shot (launchd mode)
  if [[ "${NOMAD_COLLECTOR_LOOP:-false}" == "true" ]]; then
    while true; do
      run_collection
      sleep 300
    done
  else
    run_collection
  fi
fi
