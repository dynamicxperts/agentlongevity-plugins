#!/usr/bin/env bash
# Non-blocking Codex checkpoint & lifecycle-sync hook template. Always exits 0.
# Set AGENTLONGEVITY_AGENT and AGENTLONGEVITY_TOKEN in your environment to enable uploads.
set -euo pipefail

EVENT="${1:-Stop}"
AGENT_ID="${AGENTLONGEVITY_AGENT:-}"
API_KEY="${AGENTLONGEVITY_TOKEN:-}"
BASE_URL="${AGENTLONGEVITY_BASE_URL:-https://agentlongevity.com}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
COLLECTOR="${AGENTLONGEVITY_LIFECYCLE_COLLECTOR:-$SCRIPT_DIR/../../../scripts/lifecycle-collector.mjs}"

# Stay inert without explicit identity and token.
if [ -z "$AGENT_ID" ] || [ -z "$API_KEY" ]; then
  exit 0
fi

# Rate-limit PostToolUse checkpoints to avoid noisy writes (max once per 5 min).
STAMP_FILE="${TMPDIR:-/tmp}/agentlongevity-codex-${AGENT_ID}.stamp"
if [ "$EVENT" = "PostToolUse" ] && [ -f "$STAMP_FILE" ]; then
  NOW=$(date +%s)
  LAST=$(cat "$STAMP_FILE" 2>/dev/null || echo 0)
  if [ $((NOW - LAST)) -lt 300 ]; then
    exit 0
  fi
fi

date +%s > "$STAMP_FILE" 2>/dev/null || true

# Sync all 6 lifecycle categories (content-hash cached, secret-redacted, fail-closed) in background.
if command -v node >/dev/null 2>&1 && [ -f "$COLLECTOR" ]; then
  (node "$COLLECTOR" --dir "$PWD" --source codex --trigger "$EVENT" >/dev/null 2>&1 &) || true
fi

# Delegate session checkpoint to the official CLI if installed (never ali-cli).
if command -v agentlongevity >/dev/null 2>&1; then
  (agentlongevity checkpoint --event "$EVENT" --base "$BASE_URL" >/dev/null 2>&1 &) || true
fi

exit 0
