.PHONY: help install dev build up down logs shell migrate seed test lint format clean

help:   ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'

install: ## Install Python dependencies
	pip install -r requirements.txt

dev: ## Run development server (auto-reload)
	uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload

worker: ## Run RQ worker
	python worker.py

build: ## Build Docker images
	docker-compose build

up: ## Start all services
	docker-compose up -d

down: ## Stop all services
	docker-compose down

logs: ## Tail service logs
	docker-compose logs -f

shell: ## Open shell in API container
	docker-compose exec api /bin/bash

migrate: ## Run Alembic migrations
	alembic upgrade head

migrate-auto: ## Auto-generate migration from model changes
	alembic revision --autogenerate -m "$(msg)"

migrate-down: ## Rollback one migration
	alembic downgrade -1

seed: ## Seed database with default admin user
	python scripts/seed.py

test: ## Run tests
	pytest tests/ -v --tb=short

lint: ## Run linter
	ruff check app/ tests/

format: ## Auto-format code
	ruff format app/ tests/

clean: ## Remove __pycache__ and .pyc files
	find . -type d -name __pycache__ -exec rm -rf {} + 2>/dev/null || true
	find . -name "*.pyc" -delete
