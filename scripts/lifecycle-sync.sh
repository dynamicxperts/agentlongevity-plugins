#!/usr/bin/env bash
# Fast, non-blocking lifecycle-sync wrapper for agent hooks.
# Always exits 0. Stays inert without AGENTLONGEVITY_AGENT and AGENTLONGEVITY_TOKEN.
# Usage: bash scripts/lifecycle-sync.sh [--source NAME] [--trigger EVENT] [--dir DIR] [--background]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
COLLECTOR="${AGENTLONGEVITY_LIFECYCLE_COLLECTOR:-$SCRIPT_DIR/lifecycle-collector.mjs}"
SOURCE="hook"
TRIGGER="manual"
TARGET_DIR="${PWD}"
BACKGROUND="0"

while [ $# -gt 0 ]; do
  case "$1" in
    --source) SOURCE="${2:-hook}"; shift 2 ;;
    --trigger) TRIGGER="${2:-manual}"; shift 2 ;;
    --dir) TARGET_DIR="${2:-$PWD}"; shift 2 ;;
    --background) BACKGROUND="1"; shift ;;
    *) shift ;;
  esac
done

# Inert without explicit identity and token (never guess an agent id).
if [ -z "${AGENTLONGEVITY_AGENT:-}" ] || [ -z "${AGENTLONGEVITY_TOKEN:-}" ]; then
  exit 0
fi

if ! command -v node >/dev/null 2>&1 || [ ! -f "$COLLECTOR" ]; then
  exit 0
fi

if [ "$BACKGROUND" = "1" ]; then
  (node "$COLLECTOR" --dir "$TARGET_DIR" --source "$SOURCE" --trigger "$TRIGGER" >/dev/null 2>&1 &) || true
  exit 0
fi

node "$COLLECTOR" --dir "$TARGET_DIR" --source "$SOURCE" --trigger "$TRIGGER" >/dev/null 2>&1 || true
exit 0
