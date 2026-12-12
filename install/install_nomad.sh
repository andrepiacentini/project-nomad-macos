#!/bin/bash

# Project N.O.M.A.D. Installation Script

###################################################################################################################################################################################################

# Script                | Project N.O.M.A.D. Installation Script
# Version               | 1.1.0
# Author                | Crosstalk Solutions, LLC
# Website               | https://crosstalksolutions.com

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Color Codes                                                                                           #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

RESET='\033[0m'
YELLOW='\033[1;33m'
WHITE_R='\033[39m' # Same as GRAY_R for terminals with white background.
GRAY_R='\033[39m'
RED='\033[1;31m' # Light Red.
GREEN='\033[1;32m' # Light Green.

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                  Platform Detection                                                                                             #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "${SCRIPT_DIR}/platform.sh"

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                  Constants & Variables                                                                                          #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

WHIPTAIL_TITLE="Project N.O.M.A.D Installation"
NOMAD_DIR="$INSTALL_DIR"
MANAGEMENT_COMPOSE_FILE_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/management_compose.yaml"
ENTRYPOINT_SCRIPT_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/entrypoint.sh"
SIDECAR_UPDATER_DOCKERFILE_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/sidecar-updater/Dockerfile"
SIDECAR_UPDATER_SCRIPT_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/sidecar-updater/update-watcher.sh"
START_SCRIPT_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/start_nomad.sh"
STOP_SCRIPT_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/stop_nomad.sh"
UPDATE_SCRIPT_URL="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install/update_nomad.sh"
WAIT_FOR_IT_SCRIPT_URL="https://raw.githubusercontent.com/vishnubob/wait-for-it/master/wait-for-it.sh"

# Install a file into NOMAD_DIR. Prefers the copy shipped alongside this script (so a local checkout or fork
# installs its own versions), and only falls back to downloading from upstream when the local copy is missing.
# Usage: fetch_install_file <path relative to SCRIPT_DIR> <fallback URL> <destination>
fetch_install_file() {
  local local_rel="$1"
  local url="$2"
  local dest="$3"
  local local_path="${SCRIPT_DIR}/${local_rel}"

  if [[ -f "$local_path" ]]; then
    cp "$local_path" "$dest"
  else
    curl -fsSL "$url" -o "$dest"
  fi
}

script_option_debug='true'
accepted_terms='false'
local_ip_address=''

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Functions                                                                                             #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

header() {
  if [[ "${script_option_debug}" != 'true' ]]; then clear; clear; fi
  echo -e "${GREEN}#########################################################################${RESET}\\n"
}

header_red() {
  if [[ "${script_option_debug}" != 'true' ]]; then clear; clear; fi
  echo -e "${RED}#########################################################################${RESET}\\n"
}

check_has_sudo() {
  if sudo -n true 2>/dev/null; then
    echo -e "${GREEN}#${RESET} User has sudo permissions.\\n"
  else
    echo "User does not have sudo permissions"
    header_red
    echo -e "${RED}#${RESET} This script requires sudo permissions to run. Please run the script with sudo.\\n"
    echo -e "${RED}#${RESET} For example: sudo bash $(basename "$0")"
    exit 1
  fi
}

check_is_bash() {
  if [[ -z "$BASH_VERSION" ]]; then
    header_red
    echo -e "${RED}#${RESET} This script requires bash to run. Please run the script using bash.\\n"
    echo -e "${RED}#${RESET} For example: bash $(basename "$0")"
    exit 1
  fi
    echo -e "${GREEN}#${RESET} This script is running in bash.\\n"
}

check_platform() {
  echo -e "${GREEN}#${RESET} Detected platform: ${PLATFORM} (${ARCH})\\n"
  echo -e "${GREEN}#${RESET} Install directory: ${NOMAD_DIR}\\n"

  if [[ "$PLATFORM" == "darwin" ]]; then
    if [[ "$EUID" -eq 0 ]]; then
      header_red
      echo -e "${RED}#${RESET} On macOS this script must NOT be run with sudo.\\n"
      echo -e "${RED}#${RESET} Running as root leaves ${NOMAD_DIR} owned by root and installs the launchd job for the wrong user."
      echo -e "${RED}#${RESET} Run it as your normal user instead: bash $(basename "$0")"
      exit 1
    fi
    echo -e "${GREEN}#${RESET} macOS detected. Ollama will run natively (not in Docker).\\n"
    if [[ "$GPU_TYPE" == "apple_metal" ]]; then
      echo -e "${GREEN}#${RESET} Apple Silicon detected. Ollama will use Metal/MPS acceleration.\\n"
    fi
  elif [[ "$PLATFORM" == "linux" ]]; then
    if [[ ! -f /etc/debian_version ]]; then
      header_red
      echo -e "${RED}#${RESET} This script is designed to run on Debian-based Linux systems only.\\n"
      echo -e "${RED}#${RESET} Please run this script on a Debian-based system and try again."
      exit 1
    fi
    echo -e "${GREEN}#${RESET} This script is running on a Debian-based system.\\n"
  fi
}

ensure_dependencies_installed() {
  if [[ "$PLATFORM" == "darwin" ]]; then
    ensure_dependencies_installed_macos
  else
    ensure_dependencies_installed_linux
  fi
}

ensure_dependencies_installed_linux() {
  local missing_deps=()

  if ! command -v curl &> /dev/null; then
    missing_deps+=("curl")
  fi

  if [[ ${#missing_deps[@]} -gt 0 ]]; then
    echo -e "${YELLOW}#${RESET} Installing required dependencies: ${missing_deps[*]}...\\n"
    sudo apt-get update
    sudo apt-get install -y "${missing_deps[@]}"

    for dep in "${missing_deps[@]}"; do
      if ! command -v "$dep" &> /dev/null; then
        echo -e "${RED}#${RESET} Failed to install $dep. Please install it manually and try again."
        exit 1
      fi
    done
    echo -e "${GREEN}#${RESET} Dependencies installed successfully.\\n"
  else
    echo -e "${GREEN}#${RESET} All required dependencies are already installed.\\n"
  fi
}

ensure_dependencies_installed_macos() {
  # Check for Homebrew
  if ! command -v brew &> /dev/null; then
    header_red
    echo -e "${RED}#${RESET} Homebrew is required but not installed.\\n"
    echo -e "${RED}#${RESET} Install it from https://brew.sh and try again."
    exit 1
  fi
  echo -e "${GREEN}#${RESET} Homebrew is installed.\\n"

  local missing_deps=()

  for dep in git curl jq; do
    if ! command -v "$dep" &> /dev/null; then
      missing_deps+=("$dep")
    fi
  done

  if [[ ${#missing_deps[@]} -gt 0 ]]; then
    echo -e "${YELLOW}#${RESET} Installing required dependencies via Homebrew: ${missing_deps[*]}...\\n"
    brew install "${missing_deps[@]}"

    for dep in "${missing_deps[@]}"; do
      if ! command -v "$dep" &> /dev/null; then
        echo -e "${RED}#${RESET} Failed to install $dep. Please install it manually and try again."
        exit 1
      fi
    done
    echo -e "${GREEN}#${RESET} Dependencies installed successfully.\\n"
  else
    echo -e "${GREEN}#${RESET} All required dependencies are already installed.\\n"
  fi
}

check_is_debug_mode(){
  if [[ "${script_option_debug}" == 'true' ]]; then
    echo -e "${YELLOW}#${RESET} Debug mode is enabled, the script will not clear the screen...\\n"
  else
    clear; clear
  fi
}

generateRandomPass() {
  local length="${1:-32}"
  local password
  # LC_ALL=C: on macOS, tr under a UTF-8 locale aborts on random bytes ("Illegal byte sequence") and returns an empty string
  password=$(LC_ALL=C tr -dc 'A-Za-z0-9' < /dev/urandom | head -c "$length")
  if [[ ${#password} -ne $length ]]; then
    echo -e "${RED}#${RESET} Failed to generate a random password (got ${#password} of ${length} characters)." >&2
    exit 1
  fi
  echo "$password"
}

ensure_docker_installed() {
  if [[ "$PLATFORM" == "darwin" ]]; then
    ensure_docker_installed_macos
  else
    ensure_docker_installed_linux
  fi
}

ensure_docker_installed_linux() {
  if ! command -v docker &> /dev/null; then
    echo -e "${YELLOW}#${RESET} Docker not found. Installing Docker...\\n"

    sudo apt-get update
    sudo apt-get install -y ca-certificates curl

    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh

    if ! command -v docker &> /dev/null; then
      echo -e "${RED}#${RESET} Docker installation failed. Please check the logs and try again."
      exit 1
    fi

    echo -e "${GREEN}#${RESET} Docker installation completed.\\n"
  else
    echo -e "${GREEN}#${RESET} Docker is already installed.\\n"

    if ! systemctl is-active --quiet docker; then
      echo -e "${YELLOW}#${RESET} Docker is installed but not running. Attempting to start Docker...\\n"
      sudo systemctl start docker
      if ! systemctl is-active --quiet docker; then
        echo -e "${RED}#${RESET} Failed to start Docker. Please check the Docker service status and try again."
        exit 1
      else
        echo -e "${GREEN}#${RESET} Docker service started successfully.\\n"
      fi
    else
      echo -e "${GREEN}#${RESET} Docker service is already running.\\n"
    fi
  fi
}

ensure_docker_installed_macos() {
  if ! command -v docker &> /dev/null; then
    header_red
    echo -e "${RED}#${RESET} Docker Desktop is required but not installed.\\n"
    echo -e "${RED}#${RESET} Please install Docker Desktop from https://www.docker.com/products/docker-desktop/ and try again.\\n"
    echo -e "${RED}#${RESET} Note: Docker Desktop requires a paid license for large organizations (>250 employees or >\$10M annual revenue).\\n"
    exit 1
  fi

  echo -e "${GREEN}#${RESET} Docker is installed.\\n"

  # Check if Docker daemon is running
  if ! docker info &> /dev/null; then
    echo -e "${YELLOW}#${RESET} Docker Desktop is not running. Please start Docker Desktop and try again.\\n"
    exit 1
  fi

  echo -e "${GREEN}#${RESET} Docker Desktop is running.\\n"
}

ensure_ollama_installed_macos() {
  if [[ "$PLATFORM" != "darwin" ]]; then
    return 0
  fi

  if ! command -v ollama &> /dev/null; then
    echo -e "${YELLOW}#${RESET} Installing Ollama via Homebrew...\\n"
    brew install --cask ollama

    if ! command -v ollama &> /dev/null; then
      echo -e "${RED}#${RESET} Ollama installation failed. Please install it manually from https://ollama.com and try again."
      exit 1
    fi
    echo -e "${GREEN}#${RESET} Ollama installed successfully.\\n"
  else
    echo -e "${GREEN}#${RESET} Ollama is already installed.\\n"
  fi
}

setup_nvidia_container_toolkit() {
  # Only run on Linux — macOS uses native Ollama with Metal/MPS
  if [[ "$PLATFORM" == "darwin" ]]; then
    echo -e "${GREEN}#${RESET} macOS detected. Skipping NVIDIA container toolkit (Ollama runs natively with Metal/MPS).\\n"
    return 0
  fi

  echo -e "${YELLOW}#${RESET} Checking for NVIDIA GPU...\\n"

  local has_nvidia_gpu=false
  if command -v lspci &> /dev/null; then
    if lspci 2>/dev/null | grep -i nvidia &> /dev/null; then
      has_nvidia_gpu=true
      echo -e "${GREEN}#${RESET} NVIDIA GPU detected.\\n"
    fi
  fi

  if ! $has_nvidia_gpu && command -v nvidia-smi &> /dev/null; then
    if nvidia-smi &> /dev/null; then
      has_nvidia_gpu=true
      echo -e "${GREEN}#${RESET} NVIDIA GPU detected via nvidia-smi.\\n"
    fi
  fi

  if ! $has_nvidia_gpu; then
    echo -e "${YELLOW}#${RESET} No NVIDIA GPU detected. Skipping NVIDIA container toolkit installation.\\n"
    return 0
  fi

  if command -v nvidia-ctk &> /dev/null; then
    echo -e "${GREEN}#${RESET} NVIDIA container toolkit is already installed.\\n"
    return 0
  fi

  echo -e "${YELLOW}#${RESET} Installing NVIDIA container toolkit...\\n"

  if ! curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey 2>/dev/null | sudo gpg --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg 2>/dev/null; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to add NVIDIA container toolkit GPG key. Continuing anyway...\\n"
    return 0
  fi

  if ! curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list 2>/dev/null \
      | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' \
      | sudo tee /etc/apt/sources.list.d/nvidia-container-toolkit.list > /dev/null 2>&1; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to add NVIDIA container toolkit repository. Continuing anyway...\\n"
    return 0
  fi

  if ! sudo apt-get update 2>/dev/null; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to update package list. Continuing anyway...\\n"
    return 0
  fi

  if ! sudo apt-get install -y nvidia-container-toolkit 2>/dev/null; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to install NVIDIA container toolkit. Continuing anyway...\\n"
    return 0
  fi

  echo -e "${GREEN}#${RESET} NVIDIA container toolkit installed successfully.\\n"

  echo -e "${YELLOW}#${RESET} Configuring Docker to use NVIDIA runtime...\\n"

  if ! sudo nvidia-ctk runtime configure --runtime=docker 2>/dev/null; then
    echo -e "${YELLOW}#${RESET} nvidia-ctk configure failed, attempting manual configuration...\\n"

    local daemon_json="/etc/docker/daemon.json"
    local config_success=false

    if [[ -f "$daemon_json" ]]; then
      sudo cp "$daemon_json" "${daemon_json}.backup" 2>/dev/null || true

      if ! grep -q '"nvidia"' "$daemon_json" 2>/dev/null; then
        if command -v jq &> /dev/null; then
          if sudo jq '. + {"runtimes": {"nvidia": {"path": "nvidia-container-runtime", "runtimeArgs": []}}}' "$daemon_json" > /tmp/daemon.json.tmp 2>/dev/null; then
            if sudo mv /tmp/daemon.json.tmp "$daemon_json" 2>/dev/null; then
              config_success=true
            fi
          fi
          sudo rm -f /tmp/daemon.json.tmp 2>/dev/null || true
        else
          echo -e "${YELLOW}#${RESET} jq not available, skipping manual daemon.json configuration...\\n"
        fi
      else
        config_success=true
      fi
    else
      if echo '{"runtimes":{"nvidia":{"path":"nvidia-container-runtime","runtimeArgs":[]}}}' | sudo tee "$daemon_json" > /dev/null 2>&1; then
        config_success=true
      fi
    fi

    if ! $config_success; then
      echo -e "${YELLOW}#${RESET} Manual daemon.json configuration unsuccessful. GPU support may require manual setup.\\n"
    fi
  fi

  echo -e "${YELLOW}#${RESET} Restarting Docker service...\\n"
  if ! sudo systemctl restart docker 2>/dev/null; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to restart Docker service. You may need to restart it manually.\\n"
    return 0
  fi

  echo -e "${YELLOW}#${RESET} Verifying NVIDIA runtime configuration...\\n"
  sleep 2

  if docker info 2>/dev/null | grep -q "nvidia"; then
    echo -e "${GREEN}#${RESET} NVIDIA runtime successfully configured and verified.\\n"
  else
    echo -e "${YELLOW}#${RESET} Warning: NVIDIA runtime not detected in Docker info. GPU acceleration may not work.\\n"
    echo -e "${YELLOW}#${RESET} You may need to manually configure /etc/docker/daemon.json and restart Docker.\\n"
  fi

  echo -e "${GREEN}#${RESET} NVIDIA container toolkit configuration completed.\\n"
}

get_install_confirmation(){
  read -p "This script will install/update Project N.O.M.A.D. and its dependencies on your machine. Are you sure you want to continue? (y/N): " choice
  case "$choice" in
    y|Y )
      echo -e "${GREEN}#${RESET} User chose to continue with the installation."
      ;;
    * )
      echo "User chose not to continue with the installation."
      exit 0
      ;;
  esac
}

accept_terms() {
  printf "\n\n"
  echo "License Agreement & Terms of Use"
  echo "__________________________"
  printf "\n\n"
  echo "Project N.O.M.A.D. is licensed under the Apache License 2.0. The full license can be found at https://www.apache.org/licenses/LICENSE-2.0 or in the LICENSE file of this repository."
  printf "\n"
  echo "By accepting this agreement, you acknowledge that you have read and understood the terms and conditions of the Apache License 2.0 and agree to be bound by them while using Project N.O.M.A.D."
  echo -e "\n\n"
  read -p "I have read and accept License Agreement & Terms of Use (y/N)? " choice
  case "$choice" in
    y|Y )
      accepted_terms='true'
      ;;
    * )
      echo "License Agreement & Terms of Use not accepted. Installation cannot continue."
      exit 1
      ;;
  esac
}

create_nomad_directory(){
  if [[ ! -d "$NOMAD_DIR" ]]; then
    echo -e "${YELLOW}#${RESET} Creating directory for Project N.O.M.A.D at $NOMAD_DIR...\\n"
    if [[ "$PLATFORM" == "darwin" ]]; then
      mkdir -p "$NOMAD_DIR"
    else
      sudo mkdir -p "$NOMAD_DIR"
      sudo chown "$(whoami):$(whoami)" "$NOMAD_DIR"
    fi
    echo -e "${GREEN}#${RESET} Directory created successfully.\\n"
  else
    echo -e "${GREEN}#${RESET} Directory $NOMAD_DIR already exists.\\n"
  fi

  if [[ "$PLATFORM" == "darwin" ]]; then
    mkdir -p "${NOMAD_DIR}/storage/logs"
    touch "${NOMAD_DIR}/storage/logs/admin.log"
  else
    sudo mkdir -p "${NOMAD_DIR}/storage/logs"
    sudo touch "${NOMAD_DIR}/storage/logs/admin.log"
  fi
}

download_management_compose_file() {
  local compose_file_path="${NOMAD_DIR}/compose.yml"

  echo -e "${YELLOW}#${RESET} Downloading docker-compose file for management...\\n"
  if ! fetch_install_file "management_compose.yaml" "$MANAGEMENT_COMPOSE_FILE_URL" "$compose_file_path"; then
    echo -e "${RED}#${RESET} Failed to download the docker compose file. Please check the URL and try again."
    exit 1
  fi
  echo -e "${GREEN}#${RESET} Docker compose file downloaded successfully to $compose_file_path.\\n"

  local app_key db_root_password db_user_password
  app_key=$(generateRandomPass) || exit 1
  db_root_password=$(generateRandomPass) || exit 1
  db_user_password=$(generateRandomPass) || exit 1

  echo -e "${YELLOW}#${RESET} Configuring docker-compose file env variables...\\n"

  # Use sed compatible with both macOS and Linux
  if [[ "$PLATFORM" == "darwin" ]]; then
    sed -i '' "s|URL=replaceme|URL=http://${local_ip_address}:8080|g" "$compose_file_path"
    sed -i '' "s|APP_KEY=replaceme|APP_KEY=${app_key}|g" "$compose_file_path"
    sed -i '' "s|DB_PASSWORD=replaceme|DB_PASSWORD=${db_user_password}|g" "$compose_file_path"
    sed -i '' "s|MYSQL_ROOT_PASSWORD=replaceme|MYSQL_ROOT_PASSWORD=${db_root_password}|g" "$compose_file_path"
    sed -i '' "s|MYSQL_PASSWORD=replaceme|MYSQL_PASSWORD=${db_user_password}|g" "$compose_file_path"
  else
    sed -i "s|URL=replaceme|URL=http://${local_ip_address}:8080|g" "$compose_file_path"
    sed -i "s|APP_KEY=replaceme|APP_KEY=${app_key}|g" "$compose_file_path"
    sed -i "s|DB_PASSWORD=replaceme|DB_PASSWORD=${db_user_password}|g" "$compose_file_path"
    sed -i "s|MYSQL_ROOT_PASSWORD=replaceme|MYSQL_ROOT_PASSWORD=${db_root_password}|g" "$compose_file_path"
    sed -i "s|MYSQL_PASSWORD=replaceme|MYSQL_PASSWORD=${db_user_password}|g" "$compose_file_path"
  fi

  # Write .env file with platform-specific values
  cat > "${NOMAD_DIR}/.env" <<ENVEOF
NOMAD_PLATFORM=${PLATFORM}
NOMAD_HOME=${NOMAD_DIR}
OLLAMA_URL=${OLLAMA_URL}
GPU_TYPE=${GPU_TYPE}
ENVEOF

  # macOS: build the admin image from this checkout (the published image is amd64-only and lacks the macOS
  # changes), and mount the host disk info written by the launchd collector (see setup_macos_disk_collector)
  if [[ "$PLATFORM" == "darwin" ]]; then
    mkdir -p "${NOMAD_DISK_INFO_DIR}"
    cat >> "${NOMAD_DIR}/.env" <<ENVEOF
NOMAD_SOURCE_DIR=${NOMAD_SOURCE_DIR}
ADMIN_IMAGE=project-nomad-admin:local
ADMIN_PULL_POLICY=build
NOMAD_DISK_INFO_DIR=${NOMAD_DISK_INFO_DIR}
NOMAD_DISK_INFO_FILE=/app/host-disk-info/nomad-disk-info.json
ENVEOF
  fi

  echo -e "${GREEN}#${RESET} Docker compose file configured successfully.\\n"
}

download_wait_for_it_script() {
  local wait_for_it_script_path="${NOMAD_DIR}/wait-for-it.sh"

  echo -e "${YELLOW}#${RESET} Downloading wait-for-it script...\\n"
  if ! curl -fsSL "$WAIT_FOR_IT_SCRIPT_URL" -o "$wait_for_it_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the wait-for-it script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$wait_for_it_script_path"
  echo -e "${GREEN}#${RESET} wait-for-it script downloaded successfully to $wait_for_it_script_path.\\n"
}

download_entrypoint_script() {
  local entrypoint_script_path="${NOMAD_DIR}/entrypoint.sh"

  echo -e "${YELLOW}#${RESET} Downloading entrypoint script...\\n"
  if ! fetch_install_file "entrypoint.sh" "$ENTRYPOINT_SCRIPT_URL" "$entrypoint_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the entrypoint script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$entrypoint_script_path"
  echo -e "${GREEN}#${RESET} entrypoint script downloaded successfully to $entrypoint_script_path.\\n"
}

download_sidecar_files() {
  if [[ ! -d "${NOMAD_DIR}/sidecar-updater" ]]; then
    if [[ "$PLATFORM" == "darwin" ]]; then
      mkdir -p "${NOMAD_DIR}/sidecar-updater"
    else
      sudo mkdir -p "${NOMAD_DIR}/sidecar-updater"
      sudo chown "$(whoami):$(whoami)" "${NOMAD_DIR}/sidecar-updater"
    fi
  fi

  local sidecar_dockerfile_path="${NOMAD_DIR}/sidecar-updater/Dockerfile"
  local sidecar_script_path="${NOMAD_DIR}/sidecar-updater/update-watcher.sh"

  echo -e "${YELLOW}#${RESET} Downloading sidecar updater Dockerfile...\\n"
  if ! fetch_install_file "sidecar-updater/Dockerfile" "$SIDECAR_UPDATER_DOCKERFILE_URL" "$sidecar_dockerfile_path"; then
    echo -e "${RED}#${RESET} Failed to download the sidecar updater Dockerfile. Please check the URL and try again."
    exit 1
  fi
  echo -e "${GREEN}#${RESET} Sidecar updater Dockerfile downloaded successfully to $sidecar_dockerfile_path.\\n"

  echo -e "${YELLOW}#${RESET} Downloading sidecar updater script...\\n"
  if ! fetch_install_file "sidecar-updater/update-watcher.sh" "$SIDECAR_UPDATER_SCRIPT_URL" "$sidecar_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the sidecar updater script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$sidecar_script_path"
  echo -e "${GREEN}#${RESET} Sidecar updater script downloaded successfully to $sidecar_script_path.\\n"
}

download_helper_scripts() {
  local start_script_path="${NOMAD_DIR}/start_nomad.sh"
  local stop_script_path="${NOMAD_DIR}/stop_nomad.sh"
  local update_script_path="${NOMAD_DIR}/update_nomad.sh"

  echo -e "${YELLOW}#${RESET} Downloading helper scripts...\\n"
  if ! fetch_install_file "start_nomad.sh" "$START_SCRIPT_URL" "$start_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the start script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$start_script_path"

  if ! fetch_install_file "stop_nomad.sh" "$STOP_SCRIPT_URL" "$stop_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the stop script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$stop_script_path"

  if ! fetch_install_file "update_nomad.sh" "$UPDATE_SCRIPT_URL" "$update_script_path"; then
    echo -e "${RED}#${RESET} Failed to download the update script. Please check the URL and try again."
    exit 1
  fi
  chmod +x "$update_script_path"

  echo -e "${GREEN}#${RESET} Helper scripts downloaded successfully to $start_script_path, $stop_script_path, and $update_script_path.\\n"
}

start_management_containers() {
  echo -e "${YELLOW}#${RESET} Starting management containers using docker compose...\\n"

  local compose_cmd="docker compose -p project-nomad -f ${NOMAD_DIR}/compose.yml"

  if [[ "$PLATFORM" == "darwin" ]]; then
    compose_cmd="$compose_cmd --profile darwin"
    echo -e "${YELLOW}#${RESET} The admin image is built from ${NOMAD_SOURCE_DIR}. The first build takes several minutes.\\n"
  else
    compose_cmd="$compose_cmd --profile linux"
    compose_cmd="sudo $compose_cmd"
  fi

  if ! $compose_cmd up -d; then
    echo -e "${RED}#${RESET} Failed to start management containers. Please check the logs and try again."
    exit 1
  fi
  echo -e "${GREEN}#${RESET} Management containers started successfully.\\n"
}

get_local_ip() {
  if [[ "$PLATFORM" == "darwin" ]]; then
    local_ip_address=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || echo "")
  else
    local_ip_address=$(hostname -I | awk '{print $1}')
  fi

  if [[ -z "$local_ip_address" ]]; then
    echo -e "${RED}#${RESET} Unable to determine local IP address. Please check your network configuration."
    exit 1
  fi
}

verify_gpu_setup() {
  echo -e "\\n${YELLOW}#${RESET} GPU Setup Verification\\n"
  echo -e "${YELLOW}===========================================${RESET}\\n"

  if [[ "$PLATFORM" == "darwin" ]]; then
    if [[ "$GPU_TYPE" == "apple_metal" ]]; then
      echo -e "${GREEN}✓${RESET} Apple Silicon detected (${ARCH})"
      echo -e "${GREEN}✓${RESET} Ollama will use Metal/MPS acceleration natively\\n"
      echo -e "${GREEN}#${RESET} GPU acceleration is properly configured! The AI Assistant will use your Apple Silicon GPU.\\n"
    else
      echo -e "${YELLOW}○${RESET} Intel Mac detected. Ollama will run in CPU-only mode.\\n"
    fi
    echo -e "${YELLOW}===========================================${RESET}\\n"
    return
  fi

  # Linux GPU verification
  if command -v nvidia-smi &> /dev/null; then
    echo -e "${GREEN}✓${RESET} NVIDIA GPU detected:"
    nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null | while read -r line; do
      echo -e "  ${WHITE_R}$line${RESET}"
    done
    echo ""
  else
    echo -e "${YELLOW}○${RESET} No NVIDIA GPU detected (nvidia-smi not available)\\n"
  fi

  if command -v nvidia-ctk &> /dev/null; then
    echo -e "${GREEN}✓${RESET} NVIDIA Container Toolkit installed: $(nvidia-ctk --version 2>/dev/null | head -n1)\\n"
  else
    echo -e "${YELLOW}○${RESET} NVIDIA Container Toolkit not installed\\n"
  fi

  if docker info 2>/dev/null | grep -q \"nvidia\"; then
    echo -e "${GREEN}✓${RESET} Docker NVIDIA runtime configured\\n"
  else
    echo -e "${YELLOW}○${RESET} Docker NVIDIA runtime not detected\\n"
  fi

  if command -v lspci &> /dev/null; then
    if lspci 2>/dev/null | grep -iE "amd|radeon" &> /dev/null; then
      echo -e "${YELLOW}○${RESET} AMD GPU detected (ROCm support not currently available)\\n"
    fi
  fi

  echo -e "${YELLOW}===========================================${RESET}\\n"

  if command -v nvidia-smi &> /dev/null && docker info 2>/dev/null | grep -q \"nvidia\"; then
    echo -e "${GREEN}#${RESET} GPU acceleration is properly configured! The AI Assistant will use your GPU.\\n"
  else
    echo -e "${YELLOW}#${RESET} GPU acceleration not detected. The AI Assistant will run in CPU-only mode.\\n"
    if command -v nvidia-smi &> /dev/null && ! docker info 2>/dev/null | grep -q \"nvidia\"; then
      echo -e "${YELLOW}#${RESET} Tip: Your GPU is detected but Docker runtime is not configured.\\n"
      echo -e "${YELLOW}#${RESET} Try restarting Docker: ${WHITE_R}sudo systemctl restart docker${RESET}\\n"
    fi
  fi
}

setup_macos_disk_collector() {
  if [[ "$PLATFORM" != "darwin" ]]; then
    return 0
  fi

  echo -e "${YELLOW}#${RESET} Setting up disk info collector for macOS...\\n"

  # The launchd job lives in ~/Library/Application Support, not in NOMAD_DIR: macOS blocks background
  # jobs from external drives (the job fails to spawn with EX_CONFIG), and NOMAD_DIR is often on one.
  # The admin container reads the JSON it writes through a read-only mount (see NOMAD_DISK_INFO_DIR).
  mkdir -p "${NOMAD_DISK_INFO_DIR}/logs"
  local collector_script="${NOMAD_DISK_INFO_DIR}/collect_disk_info.sh"
  local collector_js="${NOMAD_DISK_INFO_DIR}/collect_disk_info_macos.js"
  local base_url="https://raw.githubusercontent.com/Crosstalk-Solutions/project-nomad/refs/heads/main/install"

  if ! fetch_install_file "collect_disk_info.sh" "${base_url}/collect_disk_info.sh" "$collector_script" \
    || ! fetch_install_file "collect_disk_info_macos.js" "${base_url}/collect_disk_info_macos.js" "$collector_js"; then
    echo -e "${YELLOW}#${RESET} Warning: Failed to install the disk collector. Disk info may not be available.\\n"
    return 0
  fi
  chmod +x "$collector_script"

  # Create a launchd plist that runs the collector every 5 minutes and whenever a drive is mounted
  local plist_path="${HOME}/Library/LaunchAgents/com.projectnomad.disk-collector.plist"
  mkdir -p "${HOME}/Library/LaunchAgents"

  cat > "$plist_path" <<PLISTEOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.projectnomad.disk-collector</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>${collector_script}</string>
    </array>
    <key>StartInterval</key>
    <integer>300</integer>
    <key>StartOnMount</key>
    <true/>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${NOMAD_DISK_INFO_DIR}/logs/disk-collector.log</string>
    <key>StandardErrorPath</key>
    <string>${NOMAD_DISK_INFO_DIR}/logs/disk-collector-error.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>NOMAD_DISK_INFO_DIR</key>
        <string>${NOMAD_DISK_INFO_DIR}</string>
    </dict>
</dict>
</plist>
PLISTEOF

  # (Re)load the launchd job
  launchctl unload "$plist_path" 2>/dev/null || true
  launchctl load "$plist_path"

  echo -e "${GREEN}#${RESET} Disk info collector configured via launchd (data in ${NOMAD_DISK_INFO_DIR}).\\n"
}

success_message() {
  echo -e "${GREEN}#${RESET} Project N.O.M.A.D installation completed successfully!\\n"
  echo -e "${GREEN}#${RESET} Installation files are located at ${NOMAD_DIR}\\n\\n"
  echo -e "${GREEN}#${RESET} Project N.O.M.A.D's Command Center should automatically start whenever your device reboots. However, if you need to start it manually, you can always do so by running: ${WHITE_R}${NOMAD_DIR}/start_nomad.sh${RESET}\\n"
  echo -e "${GREEN}#${RESET} You can now access the management interface at http://localhost:8080 or http://${local_ip_address}:8080\\n"
  echo -e "${GREEN}#${RESET} Thank you for supporting Project N.O.M.A.D!\\n"
}

###################################################################################################################################################################################################
#                                                                                                                                                                                                 #
#                                                                                           Main Script                                                                                           #
#                                                                                                                                                                                                 #
###################################################################################################################################################################################################

# Pre-flight checks
check_platform
check_is_bash
if [[ "$PLATFORM" == "linux" ]]; then
  check_has_sudo
fi
ensure_dependencies_installed
check_is_debug_mode

# Main install
get_install_confirmation
accept_terms
ensure_docker_installed
if [[ "$PLATFORM" == "darwin" ]]; then
  ensure_ollama_installed_macos
fi
setup_nvidia_container_toolkit
get_local_ip
create_nomad_directory
download_wait_for_it_script
download_entrypoint_script
download_sidecar_files
download_helper_scripts
download_management_compose_file
start_management_containers
if [[ "$PLATFORM" == "darwin" ]]; then
  setup_macos_disk_collector
fi
verify_gpu_setup
success_message
