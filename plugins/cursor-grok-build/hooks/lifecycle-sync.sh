#!/usr/bin/env bash
# Grok Build / Cursor lifecycle-sync hook wrapper (non-blocking, always exits 0).
set -euo pipefail

EVENT="${1:-manual}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
COLLECTOR="${AGENTLONGEVITY_LIFECYCLE_COLLECTOR:-$SCRIPT_DIR/../../../scripts/lifecycle-collector.mjs}"
TARGET_DIR="${PWD}"

if [ -z "${AGENTLONGEVITY_AGENT:-}" ] || [ -z "${AGENTLONGEVITY_TOKEN:-}" ]; then
  exit 0
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$COLLECTOR" ]; then
  exit 0
fi

(node "$COLLECTOR" --dir "$TARGET_DIR" --source cursor-grok-build --trigger "$EVENT" >/dev/null 2>&1 &) || true
exit 0
