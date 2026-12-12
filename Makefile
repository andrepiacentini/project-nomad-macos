# Project N.O.M.A.D. — day-to-day shortcuts. Run `make` (or `make help`) to list the targets.
#
# The install dir and platform come from install/platform.sh, the same source the installer uses.
# Override the install dir with: make <target> NOMAD_DIR=/path/to/install

ROOT      := $(patsubst %/,%,$(dir $(abspath $(lastword $(MAKEFILE_LIST)))))
PLATFORM  := $(shell bash -c 'source "$(ROOT)/install/platform.sh" >/dev/null 2>&1; echo $$PLATFORM')
NOMAD_DIR ?= $(shell bash -c 'source "$(ROOT)/install/platform.sh" >/dev/null 2>&1; echo $$INSTALL_DIR')

# On Linux the Docker socket usually needs root
SUDO      := $(if $(filter linux,$(PLATFORM)),sudo,)
DOCKER    := $(SUDO) docker
COMPOSE   := $(DOCKER) compose -p project-nomad -f $(NOMAD_DIR)/compose.yml --profile $(PLATFORM)
OPEN      := $(if $(filter darwin,$(PLATFORM)),open,xdg-open)

# Container to act on, without the "nomad_" prefix: admin, mysql, redis, dozzle, updater, or an app (e.g. kiwix_serve)
S         ?= admin
# Host port used by db-forward / redis-forward
PORT      ?=

.DEFAULT_GOAL := help
.PHONY: help install uninstall start stop restart status ps logs shell mysql mysql-user redis \
        db-backup db-forward redis-forward update rebuild-admin open logs-ui info check-installed

help: ## List the available targets
	@echo "Project N.O.M.A.D. ($(PLATFORM)) — install dir: $(NOMAD_DIR)"
	@echo
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  \033[36m%-15s\033[0m %s\n", $$1, $$2}'
	@echo
	@echo "Variables: S=<container> (default: admin)  PORT=<host port>  NOMAD_DIR=<install dir>"
	@echo "Examples:  make logs S=mysql   make shell S=redis   make db-forward PORT=3310"

check-installed:
	@test -f "$(NOMAD_DIR)/compose.yml" || { echo "N.O.M.A.D. is not installed in $(NOMAD_DIR). Run: make install"; exit 1; }

info: ## Show platform, paths and URLs
	@echo "Platform:     $(PLATFORM)"
	@echo "Source:       $(ROOT)"
	@echo "Install dir:  $(NOMAD_DIR)"
	@echo "Command Center: http://localhost:8080"
	@echo "Logs (Dozzle):  http://localhost:9999"

## ---- Lifecycle ----

install: ## Run the installer (no sudo on macOS)
	bash "$(ROOT)/install/install_nomad.sh"

uninstall: ## Run the uninstaller (asks before deleting anything)
	bash "$(ROOT)/install/uninstall_nomad.sh"

start: check-installed ## Start every N.O.M.A.D. container (Ollama on macOS is left to you)
	$(SUDO) bash "$(NOMAD_DIR)/start_nomad.sh"

stop: check-installed ## Stop every N.O.M.A.D. container (Ollama on macOS keeps running)
	$(SUDO) bash "$(NOMAD_DIR)/stop_nomad.sh"

restart: stop start ## Stop, then start everything

update: check-installed ## Pull new images and recreate the containers (on macOS run `git pull` first: admin is rebuilt from source)
	$(SUDO) bash "$(NOMAD_DIR)/update_nomad.sh"

rebuild-admin: check-installed ## Rebuild and recreate only the admin container from this checkout
	$(COMPOSE) up -d --build admin

## ---- Inspecting ----

status: ## List N.O.M.A.D. containers with state and ports
	@$(DOCKER) ps -a --filter "name=^nomad_" --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}"

ps: status

logs: ## Follow a container's logs (S=admin)
	$(DOCKER) logs -f --tail 200 nomad_$(S)

shell: ## Open a shell inside a container (S=admin)
	$(DOCKER) exec -it nomad_$(S) sh -c 'command -v bash >/dev/null 2>&1 && exec bash || exec sh'

open: ## Open the Command Center in the browser
	$(OPEN) http://localhost:8080

logs-ui: ## Open Dozzle (log viewer) in the browser
	$(OPEN) http://localhost:9999

## ---- Databases ----

mysql: ## MySQL shell as root on the nomad database
	$(DOCKER) exec -it nomad_mysql sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" exec mysql -u root nomad'

mysql-user: ## MySQL shell as nomad_user (the account the admin uses)
	$(DOCKER) exec -it nomad_mysql sh -c 'MYSQL_PWD="$$MYSQL_PASSWORD" exec mysql -u "$$MYSQL_USER" nomad'

redis: ## redis-cli inside the Redis container
	$(DOCKER) exec -it nomad_redis redis-cli

db-backup: check-installed ## Dump the nomad database to backups/ in the install dir
	@mkdir -p "$(NOMAD_DIR)/backups"
	@f="$(NOMAD_DIR)/backups/nomad-$$(date +%Y%m%d-%H%M%S).sql"; \
	$(DOCKER) exec nomad_mysql sh -c 'MYSQL_PWD="$$MYSQL_ROOT_PASSWORD" exec mysqldump -u root --single-transaction nomad' > "$$f" \
	  && echo "Backup written to $$f" || { rm -f "$$f"; echo "Backup failed"; exit 1; }

db-forward: ## Expose MySQL on 127.0.0.1:PORT (default 3307) for a GUI client; Ctrl+C to stop
	@echo "MySQL on 127.0.0.1:$(or $(PORT),3307) — credentials: grep MYSQL_ $(NOMAD_DIR)/compose.yml"
	$(DOCKER) run --rm -p 127.0.0.1:$(or $(PORT),3307):3306 --network project-nomad_default \
	  alpine/socat tcp-listen:3306,fork,reuseaddr tcp-connect:mysql:3306

redis-forward: ## Expose Redis on 127.0.0.1:PORT (default 6380); Ctrl+C to stop
	@echo "Redis on 127.0.0.1:$(or $(PORT),6380)"
	$(DOCKER) run --rm -p 127.0.0.1:$(or $(PORT),6380):6379 --network project-nomad_default \
	  alpine/socat tcp-listen:6379,fork,reuseaddr tcp-connect:redis:6379
