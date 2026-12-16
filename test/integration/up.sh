#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

export KEA_USER="${KEA_USER:-kea}"
export KEA_PASSWORD="${KEA_PASSWORD:-kea-integration-pass}"
export KEA3_API_PORT="${KEA3_API_PORT:-8004}"
export KEA2_API_PORT="${KEA2_API_PORT:-8000}"
PROJECT="${COMPOSE_PROJECT_NAME:-kea-mcp-integration}"
KEA3_URL="http://127.0.0.1:${KEA3_API_PORT}/"
KEA2_URL="http://127.0.0.1:${KEA2_API_PORT}/"

COMPOSE=(docker compose -p "${PROJECT}" -f docker-compose.yml)

if ! command -v docker >/dev/null 2>&1; then
  echo "error: docker is required" >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "error: docker compose v2 is required" >&2
  exit 1
fi

rm -rf runtime
mkdir -p runtime/config

python3 - <<'PY'
import os

password = os.environ["KEA_PASSWORD"]
pairs = [
    ("config/kea3-dhcp4.conf", "runtime/config/kea3-dhcp4.conf"),
    ("config/kea2-dhcp4.conf", "runtime/config/kea2-dhcp4.conf"),
    ("config/kea2-ctrl-agent.conf", "runtime/config/kea2-ctrl-agent.conf"),
]
for src, dst in pairs:
    with open(src, encoding="utf-8") as handle:
        text = handle.read()
    with open(dst, "w", encoding="utf-8") as handle:
        handle.write(text.replace("__KEA_PASSWORD__", password))
PY

show_logs() {
  echo "--- compose logs ---" >&2
  "${COMPOSE[@]}" logs --no-color >&2 || true
}

cleanup_on_failure() {
  echo "error: integration environment failed to become ready" >&2
  show_logs
  exit 1
}

echo "starting Kea containers and 5 DHCP clients"
"${COMPOSE[@]}" up -d --remove-orphans --scale client=5

echo "waiting for Kea 3 direct HTTP API on ${KEA3_URL}"
python3 kea_api.py wait kea3 "${KEA3_URL}" "${KEA_USER}" "${KEA_PASSWORD}" \
  || cleanup_on_failure

echo "waiting for Kea 2 Control Agent on ${KEA2_URL}"
python3 kea_api.py wait kea2 "${KEA2_URL}" "${KEA_USER}" "${KEA_PASSWORD}" \
  || cleanup_on_failure

echo "waiting for at least 5 leases on each server"
python3 kea_api.py wait-leases kea3 "${KEA3_URL}" "${KEA_USER}" \
  "${KEA_PASSWORD}" 5 || cleanup_on_failure
python3 kea_api.py wait-leases kea2 "${KEA2_URL}" "${KEA_USER}" \
  "${KEA_PASSWORD}" 5 || cleanup_on_failure

echo "--- integration summary ---"
python3 kea_api.py summary kea3 "${KEA3_URL}" "${KEA_USER}" "${KEA_PASSWORD}"
python3 kea_api.py summary kea2 "${KEA2_URL}" "${KEA_USER}" "${KEA_PASSWORD}"

if [ -f "${SCRIPT_DIR}/../../dist/index.js" ] && [ "${KEA_E2E_SKIP:-0}" != "1" ]; then
  echo
  echo "running MCP end-to-end test against the containers"
  KEA3_URL="${KEA3_URL}" KEA2_URL="${KEA2_URL}" KEA_USER="${KEA_USER}" \
    KEA_PASSWORD="${KEA_PASSWORD}" \
    node "${SCRIPT_DIR}/mcp-e2e.mjs" || cleanup_on_failure
else
  echo "skipping MCP end-to-end test (set KEA_E2E_SKIP=0 and run npm run build to enable it)"
fi

echo "Kea integration environment is ready."
