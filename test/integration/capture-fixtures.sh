#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${SCRIPT_DIR}"

export KEA_USER="${KEA_USER:-kea}"
export KEA_PASSWORD="${KEA_PASSWORD:-kea-integration-pass}"
export KEA3_API_PORT="${KEA3_API_PORT:-8004}"
export KEA2_API_PORT="${KEA2_API_PORT:-8000}"
KEA3_URL="http://127.0.0.1:${KEA3_API_PORT}/"
KEA2_URL="http://127.0.0.1:${KEA2_API_PORT}/"
FIXTURES_ROOT="${SCRIPT_DIR}/../fixtures/kea"

MODE="capture"
if [ "${1:-}" = "--verify" ]; then
  MODE="verify"
elif [ -n "${1:-}" ]; then
  echo "usage: capture-fixtures.sh [--verify]" >&2
  exit 2
fi

if [ "${MODE}" = "verify" ]; then
  echo "verifying live Kea APIs and fixture files (no files are changed)"
  python3 kea_api.py verify kea3 3.0 "${KEA3_URL}" "${KEA_USER}" \
    "${KEA_PASSWORD}" "${FIXTURES_ROOT}"
  python3 kea_api.py verify kea2 2.6 "${KEA2_URL}" "${KEA_USER}" \
    "${KEA_PASSWORD}" "${FIXTURES_ROOT}"
  echo "fixture verification complete."
else
  echo "capturing raw Kea API responses into test/fixtures/kea/"
  python3 kea_api.py capture kea3 3.0 "${KEA3_URL}" "${KEA_USER}" \
    "${KEA_PASSWORD}" "${FIXTURES_ROOT}/3.0"
  python3 kea_api.py capture kea2 2.6 "${KEA2_URL}" "${KEA_USER}" \
    "${KEA_PASSWORD}" "${FIXTURES_ROOT}/2.6"
  echo "fixture capture complete."
fi
