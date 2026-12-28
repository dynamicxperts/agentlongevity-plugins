#!/usr/bin/env bash
{ POSIXLY_CORRECT=y; set +xv; } >/dev/null 2>&1
case ${BASH_VERSION-} in "") exit 0 ;; esac
{ set +k +e +u +a +o pipefail +o noclobber; IFS=$' \t\n'; unset -f unset compgen shopt; shopt -s execfail; shopt -u nocasematch; } >/dev/null 2>&1
# ── Clean start (plugin v2, round 17). Nothing above or here may depend on the environment
# that started this shell. The three lines above contain no assignment word after a command
# name (so an imported `keyword` option cannot turn one into an environment assignment), and
# run with their output — and any xtrace output, wherever BASH_XTRACEFD points — thrown away:
# POSIX mode makes the special builtins (set, unset, exec, exit, export) win over any exported
# function of the same name; then xtrace, verbose, keyword, errexit, nounset, allexport,
# pipefail, noclobber and nocasematch are off (a failed exec returns instead of exiting). Then the script re-runs itself ONCE, from a clean slate:
#   /usr/bin/env -i <allow-listed NAME=value…> <bash> --noprofile --norc <this script>
# where <bash> is /bin/bash when it is an executable file; else $BASH, but only when it is an
# absolute path to an executable file whose name starts with "bash" ($BASH is not necessarily the
# binary running now: bash derives it from argv[0], a PATH search or the passwd login shell);
# else the script refuses here, before any exec (a failed exec inside env would exit 126/127).
# so no SHELLOPTS / BASHOPTS, exported function (BASH_FUNC_*), BASH_ENV / ENV, FUNCNEST, IFS,
# CDPATH or pre-seeded script variable reaches the code below. The marker argument only skips
# a SECOND re-exec; it never skips the check, which proves the clean state from the state
# itself (exported names all allow-listed, no exported function, shell flags at their
# defaults) and refuses if anything is unexpected or the check does not complete.
# Known gaps (cannot be closed from inside the script): code that runs before its first line
# (BASH_ENV / ENV in this shell, a PS4 with a command substitution under an imported xtrace),
# and noexec / onecmd (nothing runs; the exit status is then 0, not this script's refusal).
if [[ "${1-}" != --ali-clean-env-v1 ]]; then
  _al_env=()
  for _al_n in $(compgen -e); do
    case "$_al_n" in
      HOME | PATH | TMPDIR | USER | LOGNAME | LANG | LC_ALL | LC_CTYPE | TZ | XDG_CONFIG_HOME | XDG_STATE_HOME | XDG_DATA_HOME | XDG_CACHE_HOME | XDG_RUNTIME_DIR | DBUS_SESSION_BUS_ADDRESS | HTTP_PROXY | HTTPS_PROXY | NO_PROXY | ALL_PROXY | http_proxy | https_proxy | no_proxy | all_proxy | SSL_CERT_FILE | SSL_CERT_DIR | NODE_EXTRA_CA_CERTS | CLAUDE_PLUGIN_ROOT | CLAUDE_PLUGIN_DATA | CLAUDE_PROJECT_DIR | CLAUDE_CODE_SESSION_ID | CLAUDE_PID | CLAUDE_CONFIG_DIR | CLAUDE_CODE_MANAGED_SETTINGS_PATH | SVC_LOG | CLAUDE_PLUGIN_OPTION_* | AGENTLONGEVITY_* | ALI_*)
        _al_env+=("$_al_n=${!_al_n}") ;;
    esac
  done
  _al_bash=""
  [[ -f /bin/bash && -x /bin/bash ]] && _al_bash=/bin/bash
  if [[ -z "$_al_bash" ]]; then
    case "${BASH-}" in /*) case "${BASH##*/}" in bash*) [[ -f "$BASH" && -x "$BASH" ]] && _al_bash=$BASH ;; esac ;; esac
  fi
  [[ -n "$_al_bash" ]] || exit 0
  exec /usr/bin/env -i "${_al_env[@]}" "$_al_bash" --noprofile --norc "$0" --ali-clean-env-v1 "$@"
  exit 0
fi
shift
_al_clean=0
_al_names="$(compgen -e)" && [[ "$-" == hB ]] && [[ "$SHELLOPTS" == braceexpand:hashall:interactive-comments:posix ]] && [[ -z "$(export -pf)" ]] && [[ $'\n'"$_al_names"$'\n' == *$'\nSHLVL\n'* ]] && _al_clean=1
if [[ "$_al_clean" == 1 ]]; then
  for _al_n in $_al_names; do
    case "$_al_n" in
      PWD | OLDPWD | SHLVL | HOME | PATH | TMPDIR | USER | LOGNAME | LANG | LC_ALL | LC_CTYPE | TZ | XDG_CONFIG_HOME | XDG_STATE_HOME | XDG_DATA_HOME | XDG_CACHE_HOME | XDG_RUNTIME_DIR | DBUS_SESSION_BUS_ADDRESS | HTTP_PROXY | HTTPS_PROXY | NO_PROXY | ALL_PROXY | http_proxy | https_proxy | no_proxy | all_proxy | SSL_CERT_FILE | SSL_CERT_DIR | NODE_EXTRA_CA_CERTS | CLAUDE_PLUGIN_ROOT | CLAUDE_PLUGIN_DATA | CLAUDE_PROJECT_DIR | CLAUDE_CODE_SESSION_ID | CLAUDE_PID | CLAUDE_CONFIG_DIR | CLAUDE_CODE_MANAGED_SETTINGS_PATH | SVC_LOG | CLAUDE_PLUGIN_OPTION_* | AGENTLONGEVITY_* | ALI_*) ;;
      *) _al_clean=0 ;;
    esac
  done
fi
[[ "$_al_clean" == 1 ]] || exit 0
unset POSIXLY_CORRECT _al_clean _al_names _al_n _al_env
set +o posix
# ── end of the clean start ──
# Agent Longevity — PreCompact hook: save a session crystal before compaction.
#
# SAFETY CONTRACT (mandatory):
#   This hook MUST always exit 0. PreCompact is a BLOCKABLE event — a non-zero
#   exit code prevents compaction and can permanently stall the session. All
#   upload work runs in the background; errors are logged but never propagated.
#
# Hook payload (JSON on stdin):
#   { "session_id": "...", "transcript_path": "~/.claude/projects/HASH/UUID.jsonl" }
#
# userConfig resolution (in order):
#   1. Environment variables: AGENTLONGEVITY_TOKEN, AGENTLONGEVITY_AGENT_ID,
#      AGENTLONGEVITY_BASE_URL, AGENTLONGEVITY_CAPTURE_MODE, AGENTLONGEVITY_AUTO_SAVE,
#      AGENTLONGEVITY_TRANSCRIPT_DIR (optional fallback transcript directory)
#   2. Plugin userConfig values, which Claude Code exports to hooks as
#      CLAUDE_PLUGIN_OPTION_<KEY> (API_KEY, AGENT_ID, AUTO_SAVE, CAPTURE_MODE, BASE_URL)
#   3. Defaults: base_url=https://agentlongevity.com, capture_mode=distilled, auto_save=true
#
# No agent id set: nothing happens. No API key: nothing is sent (a local copy is still made).
# distilled = the last 16,000 characters of the raw transcript; full = all of it. Either can
# hold code, file contents and personal data.
#
# SIGN-BEFORE-UPLOAD (WS2, best-effort): when a local leaf-signing key exists
# for the agent (created by `agentlongevity init --signing-key`; located via
# AGENTLONGEVITY_KEY_FILE, or ${AGENTLONGEVITY_KEY_DIR:-~/.agentlongevity/keys}/
# <agent>.key.json), the background upload asks the CLI to sign the uploaded
# transcript's sha256 (`agentlongevity sign-attestation`) and attaches
# `signature: {seq, ts, signer, sig}` to the payload. ANY signing failure —
# no key, seq endpoint unreachable, CLI missing — logs and uploads UNSIGNED;
# it can never violate this hook's exit-0 safety contract below.

# Before anything else: no inherited shell state may abort or answer a guard — FUNCNEST
# (bash ≥ 4.2 aborts the whole command at that nesting depth, and the script would go on at
# the next line), BASH_ENV / ENV (for the shells this one starts). The guards below also never
# depend on a command completing: the safe state is the default, flipped only by a check that
# ran to the end.
unset FUNCNEST BASH_ENV ENV 2>/dev/null
# …and no imported shell options (SHELLOPTS / BASHOPTS): errexit, nounset, pipefail, failglob,
# nullglob, extdebug, inherit_errexit would change what a failing command does. This script then
# sets exactly the options it wants.
set +e +u +o pipefail 2>/dev/null
for _al_o in failglob nullglob extdebug inherit_errexit; do shopt -u "$_al_o" 2>/dev/null; done
unset _al_o
set -euo pipefail

# ── v2: never upload a transcript when the ali service may be set up ─────────
# ali backs sessions up under the user's privacy settings (exclude globs,
# .ali-private); this legacy upload would bypass them. hooks/ali-hook.sh only
# calls this script when ali is not set up; this guard also covers a direct call.
_al_here="$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)"
# Nothing runs from the open project (safe-env.sh). Without it: the system folders only.
_al_safe=0
. "$_al_here/safe-env.sh" 2>/dev/null && declare -F al_safe_path >/dev/null 2>&1 && al_safe_path && _al_safe=1
[[ "$_al_safe" == 1 ]] || { PATH=/usr/bin:/bin; export PATH; al_explicit_file() { return 1; }; }
# fail closed: the check file must be READ, and the union must say exactly "not ali". Read
# with cat + eval, not `.`: under `set -e`, bash 3.2 exits the script on a failed `.` (exit 1,
# breaking this hook's exit-0 contract) even inside `if`.
_al_src="$(command cat -- "$_al_here/ali-signs.sh" 2>/dev/null)" || _al_src=""
_al_not_ali=0
[[ -n "$_al_src" ]] && eval "$_al_src" && declare -F ali_not_set_up >/dev/null 2>&1 && ali_not_set_up "$_al_here/.." && _al_not_ali=1
if [[ "$_al_not_ali" != 1 ]]; then
  echo "[agentlongevity/save] the ali service is set up here: legacy transcript upload skipped (ali keeps the Session Timeline)" >&2
  exit 0
fi

# ── Helpers ──────────────────────────────────────────────────────────────────

log() { echo "[agentlongevity/save] $*" >&2; }

# Read stdin (hook payload). Non-blocking: if stdin is empty or not JSON, we
# still proceed with defaults (so manual invocation also works).
HOOK_PAYLOAD=""
if [ -t 0 ]; then
  HOOK_PAYLOAD="{}"
else
  HOOK_PAYLOAD=$(cat 2>/dev/null || echo "{}")
fi

# ── Config resolution ─────────────────────────────────────────────────────────

API_KEY="${AGENTLONGEVITY_TOKEN:-${CLAUDE_PLUGIN_OPTION_API_KEY:-}}"
BASE_URL="${AGENTLONGEVITY_BASE_URL:-${CLAUDE_PLUGIN_OPTION_BASE_URL:-https://agentlongevity.com}}"
CAPTURE_MODE="${AGENTLONGEVITY_CAPTURE_MODE:-${CLAUDE_PLUGIN_OPTION_CAPTURE_MODE:-distilled}}"
AUTO_SAVE="${AGENTLONGEVITY_AUTO_SAVE:-${CLAUDE_PLUGIN_OPTION_AUTO_SAVE:-true}}"

# The agent id is only ever one that was set on purpose: a folder name can be guessed, and
# would file this session under somebody else's id.
AGENT_ID="${AGENTLONGEVITY_AGENT_ID:-${CLAUDE_PLUGIN_OPTION_AGENT_ID:-}}"
if [ -z "$AGENT_ID" ]; then
  log "no agent id is set (AGENTLONGEVITY_AGENT_ID or the plugin's agent_id): nothing saved, nothing sent"
  exit 0
fi

# Task id: agent id + current git branch (stable across compactions).
BRANCH=$(git -c core.fsmonitor=false rev-parse --abbrev-ref HEAD 2>/dev/null || echo "main")
TASK_ID="${AGENT_ID}/${BRANCH}"

# ── Auto-save guard ───────────────────────────────────────────────────────────

if [ "$AUTO_SAVE" = "false" ] || [ "$AUTO_SAVE" = "0" ]; then
  log "auto_save=false — skipping (run /agentlongevity save-context to save manually)"
  exit 0
fi

# ── Extract hook payload fields ───────────────────────────────────────────────

SESSION_ID=$(echo "$HOOK_PAYLOAD" | python3 -I -B -c "import json,sys; d=json.load(sys.stdin); print(d.get('session_id',''))" 2>/dev/null || echo "")
TRANSCRIPT_PATH=$(echo "$HOOK_PAYLOAD" | python3 -I -B -c "import json,sys; d=json.load(sys.stdin); print(d.get('transcript_path',''))" 2>/dev/null || echo "")

# Expand tilde in transcript_path (Python path is absolute but may have ~).
if [ -n "$TRANSCRIPT_PATH" ]; then
  TRANSCRIPT_PATH=$(python3 -I -B -c "import os,sys; print(os.path.expanduser(sys.argv[1]))" "$TRANSCRIPT_PATH" 2>/dev/null || echo "$TRANSCRIPT_PATH")
fi

log "session=$SESSION_ID agent=$AGENT_ID task=$TASK_ID capture=$CAPTURE_MODE"

# ── Local durable save via CLI ────────────────────────────────────────────────
# Always save locally first — this works offline and never depends on the backend.
#
# The installed CLI, or one named on purpose with a full path outside the open project.
# Never a file of the project, never a download: without one there is no local copy.
CLI_CMD=()
if al_explicit_file "${AGENTLONGEVITY_CLI:-}"; then
  CLI_CMD=(node "$AGENTLONGEVITY_CLI")
elif command -v agentlongevity >/dev/null 2>&1; then
  CLI_CMD=(agentlongevity)
fi

# ── Fallback transcript resolution ────────────────────────────────────────────
# The host harness supplies `transcript_path` in the PreCompact payload, so this
# is only a fallback (manual invocation, or a payload without that field).
#
# Deliberately OPT-IN and recorder-neutral: point AGENTLONGEVITY_TRANSCRIPT_DIR
# at any directory holding session-history markdown files and the newest one is
# used. This plugin is a public artifact, so it must not hardcode any particular
# third-party session-recorder's directory layout as a default.
#
# Prints the resolved path on stdout, or returns non-zero if none. ALWAYS call
# as `$(fallback_transcript || true)` — `set -e` is active.
fallback_transcript() {
  local dir="${AGENTLONGEVITY_TRANSCRIPT_DIR:-}"
  [ -n "$dir" ] || return 1
  [ -d "$dir" ] || return 1
  local newest
  newest=$(ls -1t "$dir"/*.md 2>/dev/null | head -1 || true)
  [ -n "$newest" ] || return 1
  printf '%s\n' "$newest"
}

# Resolve the transcript once: hook payload first, configured fallback second.
resolve_transcript_source() {
  if [ -n "$TRANSCRIPT_PATH" ] && [ -f "$TRANSCRIPT_PATH" ]; then
    printf '%s\n' "$TRANSCRIPT_PATH"
    return 0
  fi
  fallback_transcript
}

do_local_save() {
  local src
  src=$(resolve_transcript_source || true)
  if [ -z "$src" ]; then
    log "no transcript source found — skipping local save"
    return 0
  fi

  if [ "${#CLI_CMD[@]}" -eq 0 ]; then
    log "no local copy: the agentlongevity command is not installed (npm i -g agentlongevity)"
    return 0
  fi

  local save_args=(--agent "$AGENT_ID" --label "pre-compaction session_id=$SESSION_ID" --source "claude-code" --file "$src")
  log "local save from transcript: $src"
  "${CLI_CMD[@]}" save-context "${save_args[@]}" >/dev/null 2>&1 || true
  log "local save complete"
}

# Run local save synchronously (it's fast — no network).
do_local_save || true

# ── Remote upload (background) ────────────────────────────────────────────────
# Runs in the background so it never delays compaction. Exit 0 immediately after
# forking. All network errors are logged to a temp file but never block anything.

do_remote_upload() {
  if [ -z "$API_KEY" ]; then
    log "no API key (AGENTLONGEVITY_TOKEN or the plugin's api_key): nothing is sent"
    return 0
  fi
  local log_file
  log_file=$(mktemp /tmp/agentlongevity-upload-XXXXXX.log 2>/dev/null || echo "/tmp/agentlongevity-upload.log")
  {
    local transcript=""
    local src
    src=$(resolve_transcript_source || true)
    if [ -n "$src" ] && [ -f "$src" ]; then
      transcript=$(cat "$src" 2>/dev/null || echo "")
    fi

    if [ -z "$transcript" ]; then
      echo "[agentlongevity/upload] no transcript to upload" >> "$log_file"
      return 0
    fi

    # In distilled mode, trim the transcript to the last ~4000 chars (a session summary).
    local payload_transcript="$transcript"
    if [ "$CAPTURE_MODE" = "distilled" ]; then
      payload_transcript=$(echo "$transcript" | tail -c 16000 2>/dev/null || echo "$transcript")
    fi

    # ── Local fail-closed privacy & secret gate (plugin v2.1) ───────────────
    # Refuse remote upload (keeping the local copy only) when AGENTLONGEVITY_LOCAL_ONLY=1 or
    # the project is private (.ali-private, safe-env.sh), when sensitive/privileged ontology markers appear ANYWHERE in the full transcript
    # (before distillation truncation!), or when secret patterns / pinned gitleaks detect
    # credentials. Reads the transcript directly from disk (no ARG_MAX limit) and fails
    # CLOSED if python3 is unavailable or errors. Never breaks exit 0.
    if ! declare -F al_upload_off >/dev/null 2>&1 || al_upload_off; then
      echo "[agentlongevity/upload] local-only mode or a .ali-private project — remote upload skipped (0 bytes sent)" >> "$log_file"
      return 0
    fi
    local gate_verdict="BLOCK:gate_error"
    gate_verdict=$(printf '%s' "$payload_transcript" | python3 -I -B -c '
import os, re, shutil, subprocess, sys

src_path = sys.argv[1]
sys.path.insert(0, sys.argv[2])
from secret_scan import find_secret

payload = sys.stdin.buffer.read().decode("utf-8", errors="ignore")
try:
    with open(src_path, "r", encoding="utf-8", errors="ignore") as fh:
        full_text = fh.read()
except Exception:
    print("BLOCK:unreadable_transcript")
    sys.exit(0)

# Stage 1: Sticky privilege markers scanned across the ENTIRE transcript (no 16KB bypass!)
priv_pats = (
    r"\blegal[-_]matter\b", r"\battorney[-_]privileged\b", r"\bfamily[-_]office\b",
    r"\bfo[-_]document\b", r"\bfo[-_]ledger\b", r"\bclient[-_]confidential\b",
)
for p in priv_pats:
    if re.search(p, full_text, re.I) or re.search(p, src_path, re.I):
        print("BLOCK:privileged_local_only")
        sys.exit(0)

# Stage 2: known secret shapes anywhere in the transcript (a token cut in half by the trim is
# still found) and in the exact payload.
name = find_secret(full_text) or find_secret(payload)
if name:
    print("BLOCK:secret:" + name)
    sys.exit(0)

# Stage 3: gitleaks. A missing scanner stops the upload unless that was turned off on purpose.
if os.environ.get("AGENTLONGEVITY_SKIP_GITLEAKS") != "1":
    gl = os.path.expanduser("~/.local/gitleaks-pinned/gitleaks")
    if not (os.path.isfile(gl) and os.access(gl, os.X_OK)):
        gl = shutil.which("gitleaks") or ""
    if not gl and os.environ.get("AGENTLONGEVITY_REQUIRE_GITLEAKS") != "0":
        print("BLOCK:gitleaks_missing")
        sys.exit(0)
    if gl:
        try:
            # cwd "/": a .gitleaks.toml or .gitleaksignore of the open project must not apply
            r = subprocess.run([gl, "stdin", "--no-banner", "--exit-code", "1"], input=payload, text=True, capture_output=True, timeout=4, cwd="/")
            if r.returncode != 0:
                print("BLOCK:secret:gitleaks")
                sys.exit(0)
        except Exception:
            print("BLOCK:secret:gitleaks_error")
            sys.exit(0)

print("ALLOW")
' "${src:-}" "$_al_here" 2>/dev/null || echo "BLOCK:gate_error")
    if [ "$gate_verdict" != "ALLOW" ]; then
      echo "[agentlongevity/upload] BLOCKED by local privacy/secret gate ($gate_verdict) — 0 bytes sent remotely" >> "$log_file"
      return 0
    fi

    # ── WS2 sign-before-upload (best-effort, never blocks) ──────────────────
    # Sign the sha256 of the transcript AS UPLOADED (post-distillation — the
    # server hashes what it receives). Every step is `|| true`-guarded: a
    # missing key file simply skips; a signing failure logs and continues
    # unsigned. `signature_json` stays empty unless the CLI printed valid JSON.
    local signature_json=""
    local key_file="${AGENTLONGEVITY_KEY_FILE:-}"
    if [ -z "$key_file" ]; then
      local agent_slug
      agent_slug=$(printf '%s' "$AGENT_ID" | sed 's/[^a-zA-Z0-9._-]/_/g' 2>/dev/null || printf '%s' "$AGENT_ID")
      key_file="${AGENTLONGEVITY_KEY_DIR:-$HOME/.agentlongevity/keys}/${agent_slug}.key.json"
    fi
    if [ -f "$key_file" ] && [ "${#CLI_CMD[@]}" -gt 0 ]; then
      local content_digest
      content_digest=$(printf '%s' "$payload_transcript" | python3 -I -B -c "import hashlib,sys; print('0x'+hashlib.sha256(sys.stdin.buffer.read()).hexdigest())" 2>/dev/null || true)
      if [ -n "$content_digest" ]; then
        signature_json=$("${CLI_CMD[@]}" sign-attestation --agent "$AGENT_ID" --digest "$content_digest" --base "$BASE_URL" 2>>"$log_file" || true)
        if [ -n "$signature_json" ]; then
          echo "[agentlongevity/upload] signed attestation for $AGENT_ID" >> "$log_file"
        else
          echo "[agentlongevity/upload] signing failed — uploading unsigned (see errors above)" >> "$log_file"
        fi
      else
        echo "[agentlongevity/upload] could not hash transcript — uploading unsigned" >> "$log_file"
      fi
    fi

    # Build JSON payload (signature merged only when it parses as JSON — a
    # malformed CLI output degrades to the unsigned legacy payload).
    local label="pre-compaction ${SESSION_ID}"
    local payload
    payload=$(python3 -I -B -c "
import json, sys
t = sys.argv[1]
sid = sys.argv[2]
agent = sys.argv[3]
task = sys.argv[4]
label = sys.argv[5]
body = {
  'transcript': t,
  'source': 'claude-code',
  'label': label,
  'agent_id': agent,
  'task_id': task,
  'session_id': sid,
  'anchor': False,
}
if len(sys.argv) > 6 and sys.argv[6].strip():
    try:
        sig = json.loads(sys.argv[6])
        if isinstance(sig, dict) and {'seq', 'ts', 'signer', 'sig'} <= set(sig):
            body['signature'] = sig
    except Exception:
        pass
print(json.dumps(body))
" "$payload_transcript" "$SESSION_ID" "$AGENT_ID" "$TASK_ID" "$label" "$signature_json" 2>/dev/null) || {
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

# ── Always exit 0 (MANDATORY — never block compaction) ────────────────────────
log "hook complete — compaction will proceed"
exit 0
