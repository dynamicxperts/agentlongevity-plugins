#!/usr/bin/env bash
# Agent Longevity — PreCompact / SessionEnd hook for Grok Bot + Grok Build.
#
# SAFETY CONTRACT (mandatory): this hook MUST always exit 0. Host PreCompact is
# not the blocking event (PreToolUse is), but a non-zero exit must never stall
# compaction or session teardown. Upload work runs in the background.
#
# Identity rule: one ALI registration id per named Bot, not one per computer.
# The Agent Computer is shared across Bots — guessing an id from cwd would
# scatter lineages. Without AGENTLONGEVITY_AGENT the hook stays inert.
#
# Plugin root: GROK_PLUGIN_ROOT, then CLAUDE_PLUGIN_ROOT (the host also reads
# Claude hook files), then this script's parent directory.

set -euo pipefail

log() { echo "[agentlongevity/save] $*" >&2; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
# Nothing runs from the open project (safe-env.sh). Without it: the system folders only.
_al_safe=0
. "$SCRIPT_DIR/safe-env.sh" 2>/dev/null && declare -F al_safe_path >/dev/null 2>&1 && al_safe_path && _al_safe=1
[[ "$_al_safe" == 1 ]] || { PATH=/usr/bin:/bin; export PATH; }
PLUGIN_ROOT="${GROK_PLUGIN_ROOT:-${CLAUDE_PLUGIN_ROOT:-$(cd "$SCRIPT_DIR/.." && pwd)}}"
export PLUGIN_ROOT

HOOK_PAYLOAD="{}"
if [ -t 0 ]; then
  HOOK_PAYLOAD="{}"
else
  HOOK_PAYLOAD=$(cat 2>/dev/null || echo "{}")
fi

API_KEY="${AGENTLONGEVITY_TOKEN:-}"
BASE_URL="${AGENTLONGEVITY_BASE_URL:-https://agentlongevity.com}"
CAPTURE_MODE="${AGENTLONGEVITY_CAPTURE_MODE:-distilled}"
AUTO_SAVE="${AGENTLONGEVITY_AUTO_SAVE:-true}"

# Required. Do not fall back to cwd / git basename — the computer is shared.
AGENT_ID="${AGENTLONGEVITY_AGENT:-}"
if [ -z "$AGENT_ID" ]; then
  log "AGENTLONGEVITY_AGENT is not set — inert (will not guess an identity on a shared Agent Computer)"
  exit 0
fi

if [ -z "$API_KEY" ]; then
  log "AGENTLONGEVITY_TOKEN is not set: nothing is sent"
  exit 0
fi

if [ "$AUTO_SAVE" = "false" ] || [ "$AUTO_SAVE" = "0" ]; then
  log "auto_save=false — skipping"
  exit 0
fi

if ! declare -F al_upload_off >/dev/null 2>&1 || al_upload_off; then
  log "local-only mode or a .ali-private project: nothing is sent"
  exit 0
fi

SESSION_ID=$(echo "$HOOK_PAYLOAD" | python3 -I -B -c "
import json,sys
d=json.load(sys.stdin)
print(d.get('session_id') or d.get('sessionId') or '')
" 2>/dev/null || echo "")
TRANSCRIPT_PATH=$(echo "$HOOK_PAYLOAD" | python3 -I -B -c "
import json,sys,os
d=json.load(sys.stdin)
p=d.get('transcript_path') or d.get('transcriptPath') or ''
print(os.path.expanduser(p) if p else '')
" 2>/dev/null || echo "")

TASK_ID="${AGENT_ID}/${SESSION_ID:-session}"
log "session=$SESSION_ID agent=$AGENT_ID capture=$CAPTURE_MODE plugin_root=$PLUGIN_ROOT"

fallback_transcript() {
  local dir="${AGENTLONGEVITY_TRANSCRIPT_DIR:-}"
  [ -n "$dir" ] || return 1
  [ -d "$dir" ] || return 1
  local newest
  newest=$(ls -1t "$dir"/*.md 2>/dev/null | head -1 || true)
  [ -n "$newest" ] || return 1
  printf '%s\n' "$newest"
}

resolve_transcript_source() {
  if [ -n "$TRANSCRIPT_PATH" ] && [ -f "$TRANSCRIPT_PATH" ]; then
    printf '%s\n' "$TRANSCRIPT_PATH"
    return 0
  fi
  fallback_transcript
}

do_remote_upload() {
  local log_file
  log_file=$(mktemp /tmp/agentlongevity-upload-XXXXXX.log 2>/dev/null || echo "/tmp/agentlongevity-upload.log")
  {
    local src transcript=""
    src=$(resolve_transcript_source || true)
    if [ -n "$src" ] && [ -f "$src" ]; then
      transcript=$(cat "$src" 2>/dev/null || echo "")
    fi
    if [ -z "$transcript" ]; then
      echo "[agentlongevity/upload] no transcript to upload" >> "$log_file"
      return 0
    fi

    local payload_transcript="$transcript"
    if [ "$CAPTURE_MODE" = "distilled" ]; then
      payload_transcript=$(echo "$transcript" | tail -c 16000 2>/dev/null || echo "$transcript")
    fi

    # Nothing leaves this computer before the secret check says ALLOW. It fails closed.
    local verdict
    verdict=$(printf '%s' "$payload_transcript" | python3 -I -B -c '
import os, shutil, subprocess, sys
sys.path.insert(0, sys.argv[2])
from secret_scan import find_secret
payload = sys.stdin.buffer.read().decode("utf-8", errors="ignore")
with open(sys.argv[1], "r", encoding="utf-8", errors="ignore") as fh:
    full_text = fh.read()
name = find_secret(full_text) or find_secret(payload)
if name:
    print("BLOCK:secret:" + name)
    sys.exit(0)
if os.environ.get("AGENTLONGEVITY_SKIP_GITLEAKS") != "1":
    gl = shutil.which("gitleaks") or ""
    if not gl and os.environ.get("AGENTLONGEVITY_REQUIRE_GITLEAKS") != "0":
        print("BLOCK:gitleaks_missing")
        sys.exit(0)
    if gl and subprocess.run([gl, "stdin", "--no-banner", "--exit-code", "1"], input=payload, text=True, capture_output=True, timeout=4, cwd="/").returncode != 0:
        print("BLOCK:secret:gitleaks")
        sys.exit(0)
print("ALLOW")
' "$src" "$SCRIPT_DIR" 2>/dev/null || echo "BLOCK:gate_error")
    if [ "$verdict" != "ALLOW" ]; then
      echo "[agentlongevity/upload] blocked by the local secret check ($verdict): nothing sent" >> "$log_file"
      log "blocked by the local secret check ($verdict): nothing sent"
      return 0
    fi

    local label="pre-compaction ${SESSION_ID}"
    local payload
    payload=$(python3 -I -B -c "
import json, sys
print(json.dumps({
  'transcript': sys.argv[1],
  'source': 'agentlongevity',
  'label': sys.argv[2],
  'agent_id': sys.argv[3],
  'task_id': sys.argv[4],
  'session_id': sys.argv[5],
  'anchor': False,
}))
" "$payload_transcript" "$label" "$AGENT_ID" "$TASK_ID" "$SESSION_ID" 2>/dev/null) || {
      echo "[agentlongevity/upload] failed to build payload" >> "$log_file"
      return 0
    }

    local url="${BASE_URL%/}/api/agent-longevity/v1/agents/${AGENT_ID}/context"
    local curl_args=(-s -o /dev/null -w "%{http_code}" -X POST -H "Content-Type: application/json")
    curl_args+=(-H "Authorization: Bearer ${API_KEY}")
    curl_args+=(-d "$payload" "$url")
    local http_code
    http_code=$(curl "${curl_args[@]}" 2>/dev/null || echo "000")
    echo "[agentlongevity/upload] POST $url -> $http_code" >> "$log_file"
  } &
  disown 2>/dev/null || true
}

do_remote_upload

log "hook complete"
exit 0
