#!/usr/bin/env bash
# Claude Code lifecycle-sync hook wrapper (non-blocking, always exits 0).
# Delegates to shared zero-dep lifecycle-collector.mjs when available.
set -euo pipefail

EVENT="${1:-manual}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
COLLECTOR="${AGENTLONGEVITY_LIFECYCLE_COLLECTOR:-$SCRIPT_DIR/../../../scripts/lifecycle-collector.mjs}"
TARGET_DIR="${CLAUDE_PROJECT_DIR:-$PWD}"

if [ -z "${AGENTLONGEVITY_AGENT:-}" ] || [ -z "${AGENTLONGEVITY_TOKEN:-}" ]; then
  exit 0
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$COLLECTOR" ]; then
  exit 0
fi

# Always run detached so SessionStart / PreCompact / SessionEnd stay well inside hook budgets.
(node "$COLLECTOR" --dir "$TARGET_DIR" --source claude-code --trigger "$EVENT" >/dev/null 2>&1 &) || true
exit 0
