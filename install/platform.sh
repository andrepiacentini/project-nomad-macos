#!/bin/bash

# Project N.O.M.A.D. — Shared Platform Detection Library
# Source this file from other scripts: SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" && source "${SCRIPT_DIR}/platform.sh"

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                    Platform Detection                                                                                           #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

detect_platform() {
  PLATFORM="$(uname -s)"
  ARCH="$(uname -m)"

  case "$PLATFORM" in
    Linux)
      PLATFORM="linux"
      INSTALL_DIR="/opt/project-nomad"
      COMPOSE_PROFILES="linux"
      ;;
    Darwin)
      PLATFORM="darwin"
      # Default: a "project-nomad" folder next to this git checkout, so a clone on an external drive
      # keeps all data on that drive (e.g. /Volumes/SSD/nomad/<clone> -> /Volumes/SSD/nomad/project-nomad).
      INSTALL_DIR="$(cd "${_PLATFORM_SH_DIR}/../.." && pwd)/project-nomad"
      COMPOSE_PROFILES="darwin"
      # Host disk info collector (launchd). Kept off NOMAD_HOME on purpose: macOS blocks background jobs
      # from external drives, where NOMAD_HOME often lives.
      NOMAD_DISK_INFO_DIR="${HOME}/Library/Application Support/project-nomad"
      ;;
    *)
      echo "Unsupported platform: $PLATFORM"
      exit 1
      ;;
  esac

  # Determine GPU type
  GPU_TYPE="none"
  if [[ "$PLATFORM" == "darwin" && "$ARCH" == "arm64" ]]; then
    GPU_TYPE="apple_metal"
  elif [[ "$PLATFORM" == "linux" ]]; then
    if command -v lspci &> /dev/null && lspci 2>/dev/null | grep -i nvidia &> /dev/null; then
      GPU_TYPE="nvidia"
    elif command -v nvidia-smi &> /dev/null && nvidia-smi &> /dev/null; then
      GPU_TYPE="nvidia"
    elif command -v lspci &> /dev/null && lspci 2>/dev/null | grep -iE "amd|radeon" &> /dev/null; then
      GPU_TYPE="amd"
    fi
  fi

  # Set Ollama URL based on platform
  if [[ "$PLATFORM" == "darwin" ]]; then
    OLLAMA_URL="http://host.docker.internal:11434"
  else
    OLLAMA_URL="http://ollama:11434"
  fi

  # NOMAD_INSTALL_DIR always wins over the platform default
  if [[ -n "${NOMAD_INSTALL_DIR:-}" ]]; then
    INSTALL_DIR="${NOMAD_INSTALL_DIR%/}"
  fi

  # Root of the git checkout (used on macOS to build the admin image from source)
  NOMAD_SOURCE_DIR="$(cd "${_PLATFORM_SH_DIR}/.." && pwd)"

  export PLATFORM ARCH INSTALL_DIR COMPOSE_PROFILES GPU_TYPE OLLAMA_URL NOMAD_SOURCE_DIR NOMAD_DISK_INFO_DIR
}

_PLATFORM_SH_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Auto-detect on source
detect_platform
