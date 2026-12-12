#!/bin/bash

# Project N.O.M.A.D. — Start Script

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/platform.sh" 2>/dev/null || {
  # Fallback if platform.sh isn't alongside this script (e.g., script was copied to NOMAD_DIR)
  PLATFORM="$(uname -s)"
  case "$PLATFORM" in
    Linux)  PLATFORM="linux"; INSTALL_DIR="/opt/project-nomad" ;;
    Darwin) PLATFORM="darwin"; INSTALL_DIR="${HOME}/project-nomad" ;;
  esac
}

# A copy installed into NOMAD_DIR sits next to compose.yml: that folder is the install dir.
# NOMAD_INSTALL_DIR, when set, overrides both.
if [[ -n "${NOMAD_INSTALL_DIR:-}" ]]; then
  INSTALL_DIR="${NOMAD_INSTALL_DIR%/}"
elif [[ -f "${SCRIPT_DIR}/compose.yml" ]]; then
  INSTALL_DIR="${SCRIPT_DIR}"
fi

NOMAD_DIR="${INSTALL_DIR}"

# On macOS, Ollama runs natively and is managed by the user (Ollama.app or `ollama serve`).
# N.O.M.A.D. does not start it: only check that it answers and warn if it does not.
if [[ "$PLATFORM" == "darwin" ]]; then
  if curl -fsS --max-time 2 http://localhost:11434/api/version > /dev/null 2>&1; then
    echo "✓ Ollama is reachable on localhost:11434"
  else
    echo "Warning: Ollama is not answering on localhost:11434. Start it yourself (Ollama.app or 'ollama serve') to use the AI Assistant."
  fi
  echo ""
fi

echo "Finding Project N.O.M.A.D containers..."

# -a to include all containers (running and stopped)
containers=$(docker ps -a --filter "name=^nomad_" --format "{{.Names}}")

if [ -z "$containers" ]; then
    echo "No containers found for Project N.O.M.A.D. Is it installed?"
    exit 0
fi

echo "Found the following containers:"
echo "$containers"
echo ""

for container in $containers; do
    echo "Starting container: $container"
    if docker start "$container"; then
        echo "✓ Successfully started $container"
    else
        echo "✗ Failed to start $container"
    fi
    echo ""
done

echo "Finished initiating start of all Project N.O.M.A.D containers."
