## Predixion - one-command operations for the post-quantum microservice stack.

COMPOSE       := docker compose
DEV_OVERRIDE  := -f docker-compose.yml -f docker-compose.dev.yml
K8S_DIR       := deploy/k8s

.PHONY: help
help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

## ---- Local environment ----
.PHONY: env
env: ## Create .env from the template if missing
	@test -f .env || (cp .env.example .env && echo "Created .env from .env.example")

## ---- Tests ----
.PHONY: test
test: ## Run every test suite (web, Rust mint, Python oracle)
	npm run verify
	cd backend/rust && cargo test
	cd backend/python && python -m unittest discover -s tests

## ---- Docker Compose (production-style) ----
.PHONY: up
up: env ## Build + start the full stack (web + mint + oracle)
	$(COMPOSE) up --build -d

.PHONY: down
down: ## Stop and remove containers + network
	$(COMPOSE) down

.PHONY: nuke
nuke: ## Stop everything AND delete the mint ledger/key volume (destructive)
	$(COMPOSE) down -v

.PHONY: logs
logs: ## Tail logs from all services
	$(COMPOSE) logs -f

.PHONY: ps
ps: ## Show service status
	$(COMPOSE) ps

.PHONY: health
health: ## Curl every service health endpoint
	@echo "web:";    curl -fsS localhost:$${WEB_PORT:-3000}/api/health  || true; echo
	@echo "mint:";   curl -fsS localhost:$${MINT_PORT:-8080}/health     || true; echo
	@echo "oracle:"; curl -fsS localhost:$${ORACLE_PORT:-8000}/health   || true; echo

.PHONY: verify-chain
verify-chain: ## Verify the post-quantum ledger integrity
	@curl -fsS localhost:$${MINT_PORT:-8080}/verify; echo

## ---- Docker Compose (development with hot reload) ----
.PHONY: dev
dev: env ## Start stack with hot-reloading web (source bind-mounted)
	$(COMPOSE) $(DEV_OVERRIDE) up --build

## ---- Kubernetes ----
.PHONY: k8s-images
k8s-images: ## Build the three images locally (tagged for k8s)
	docker build -t predixion/web:latest .
	docker build -t predixion/mint:latest ./backend/rust
	docker build -t predixion/oracle:latest ./backend/python

.PHONY: k8s-deploy
k8s-deploy: ## Apply all manifests to the current kube context
	kubectl apply -k $(K8S_DIR)

.PHONY: k8s-delete
k8s-delete: ## Remove the predixion namespace and all resources
	kubectl delete -k $(K8S_DIR)

.PHONY: k8s-status
k8s-status: ## Show pods/services in the predixion namespace
	kubectl -n predixion get pods,svc,ingress
