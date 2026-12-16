#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

PROJECT="${COMPOSE_PROJECT_NAME:-kea-mcp-integration}"
export KEA3_API_PORT="${KEA3_API_PORT:-8004}"
export KEA2_API_PORT="${KEA2_API_PORT:-8000}"

docker compose -p "${PROJECT}" -f docker-compose.yml down -v --remove-orphans
rm -rf runtime
echo "Kea integration environment stopped."
