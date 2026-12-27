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
  # Round 16 (M2): before anything is dropped, the NAMES (never the values) of launch-environment
  # variables that could change how a shell starts, how a command or library is found, or how
  # Claude Code runs hooks or loads plugins and settings — plus any CLAUDE* name Claude Code does
  # not set itself — go to the ali hook as ALI_LAUNCH_ENV=v1:<names> (wake.mjs LAUNCH_CLAUDE_NAMES
  # holds the same CLAUDE* list; a test keeps the two equal). Any name there keeps path 2 off.
  # PATH and LD_LIBRARY_PATH are not flagged: an ordinary launch has them, the interpreter of the
  # Stop hook and the waiter is /bin/bash by absolute path, and @NO_BIN_BASH says when it is not.
  _al_risk=""
  [[ -f /bin/bash && -x /bin/bash ]] || _al_risk="@NO_BIN_BASH,"
  for _al_n in $(compgen -e); do
    case "$_al_n" in
      BASH_ENV | ENV | SHELLOPTS | BASHOPTS | PS4 | GLOBIGNORE | FUNCNEST | LD_PRELOAD | LD_AUDIT | DYLD_INSERT_LIBRARIES) _al_risk+="$_al_n," ;;
      CLAUDECODE | CLAUDE_CODE_ENTRYPOINT | CLAUDE_CODE_SESSION_ID | CLAUDE_PID | CLAUDE_PROJECT_DIR | CLAUDE_PLUGIN_ROOT | CLAUDE_PLUGIN_DATA | CLAUDE_ENV_FILE | CLAUDE_PLUGIN_OPTION_*) ;;
      CLAUDE_CODE_EXECPATH | CLAUDE_CODE_CHILD_SESSION | CLAUDE_CODE_CHILD_NOTES_DIR | CLAUDE_CODE_MESSAGING_SOCKET | CLAUDE_CODE_MESSAGING_TOKEN) ;;
      CLAUDE_CODE_SESSION_ATTENDED | CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS | CLAUDE_EFFORT | CLAUDE_CODE_SSE_PORT | CLAUDE_AGENT_SDK_VERSION) ;;
      CLAUDE_CONFIG_DIR | CLAUDE_CODE_MANAGED_SETTINGS_PATH) ;;
      CLAUDE_CODE_SUBAGENT_MODEL | CLAUDE_CODE_USE_BEDROCK | CLAUDE_CODE_USE_VERTEX | CLAUDE_CODE_SKIP_BEDROCK_AUTH | CLAUDE_CODE_SKIP_VERTEX_AUTH | CLAUDE_CODE_API_KEY_HELPER_TTL_MS) ;;
      CLAUDE_CODE_MAX_OUTPUT_TOKENS | CLAUDE_CODE_EFFORT_LEVEL | CLAUDE_CODE_MAX_RETRIES | CLAUDE_CODE_AUTO_COMPACT_WINDOW | CLAUDE_AUTOCOMPACT_PCT_OVERRIDE) ;;
      CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING | CLAUDE_CODE_DISABLE_1M_CONTEXT | CLAUDE_CODE_DISABLE_FAST_MODE | CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS) ;;
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC | CLAUDE_CODE_ENABLE_TELEMETRY | CLAUDE_CODE_DISABLE_TERMINAL_TITLE | CLAUDE_CODE_DISABLE_AUTO_MEMORY) ;;
      CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY | CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL) ;;
      [Cc][Ll][Aa][Uu][Dd][Ee]*) _al_risk+="$_al_n," ;;
    esac
  done
  [[ -z "$(compgen -A function)" ]] || _al_risk+="@BASH_FUNC,"
  # Round 17 (L-a): a launch-environment name that tells this script which ali client code to run.
  # Flagged unless it names this plugin's own source checkout (../../cli/ali.mjs, same file).
  if [[ -n "${AGENTLONGEVITY_ALI_CLI+x}" ]] && ! [[ -n "${CLAUDE_PLUGIN_ROOT-}" && "$AGENTLONGEVITY_ALI_CLI" -ef "${CLAUDE_PLUGIN_ROOT}/../../cli/ali.mjs" ]]; then
    _al_risk+="AGENTLONGEVITY_ALI_CLI,"
  fi
  _al_env+=("ALI_LAUNCH_ENV=v1:${_al_risk%,}")
  for _al_n in $(compgen -e); do
    case "$_al_n" in
      ALI_LAUNCH_ENV) ;;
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
# Agent Longevity plugin v2 — the one hook entry for every event (hooks.json).
#
#   bash ali-hook.sh <SessionStart|PreCompact|Stop|SessionEnd>   (hook JSON on stdin)
#
# ALWAYS exits 0 and prints nothing but what the hook itself printed (valid hook
# JSON or nothing). When the ali service is set up, the ali client's hook
# (cli/ali-hook.mjs) does the Session Timeline work: local only, no network, no
# token, well inside 150 ms. When ali is NOT set up it answers exit 3 and the
# legacy v1 script runs instead (crystal save before compaction, restore on
# start/resume/compact). When ali is set up the legacy upload never runs.
#
# Finding the ali client (first hit wins):
#   1. $AGENTLONGEVITY_ALI_CLI   explicit path to ali.mjs
#   2. `ali` on PATH             (npm i -g agentlongevity), symlinks resolved
#   3. ../../cli/ali-hook.mjs    a source checkout of this plugin (--plugin-dir)
# Not found → a conservative check (ali-signs.sh): any sign of ali → do nothing;
# otherwise the legacy script.
EVENT="${1:-}"
# (no external commands on the hot path: every fork costs milliseconds on a loaded machine)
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
HERE="${BASH_SOURCE[0]%/*}"
[[ "$HERE" = "${BASH_SOURCE[0]}" ]] && HERE=.
ROOT="${CLAUDE_PLUGIN_ROOT:-$HERE/..}"
# Nothing runs from the open project (safe-env.sh). Without it: the system folders only.
_al_safe=0
. "$HERE/safe-env.sh" 2>/dev/null && declare -F al_safe_path >/dev/null 2>&1 && al_safe_path && _al_safe=1
[[ "$_al_safe" == 1 ]] || { PATH=/usr/bin:/bin; export PATH; al_explicit_file() { return 1; }; }

# stdin is NOT read here when the ali client is found: node reads it under its own deadline
# (and hands the payload back on stdout only when it answers "legacy", exit 3).
PAYLOAD=''

legacy() {
  case "$EVENT" in
    (SessionStart)
      case "$PAYLOAD" in (*'"source":"clear"'* | *'"source": "clear"'*) return 0 ;; esac
      printf '%s' "$PAYLOAD" | bash "$ROOT/hooks/restore-context.sh" 2>/dev/null || true ;;
    (PreCompact)
      printf '%s' "$PAYLOAD" | bash "$ROOT/hooks/save-context.sh" >/dev/null 2>&1 || true ;;
  esac
  return 0
}

# Drop every credential-named variable (plugin options carry the legacy api_key) in the
# CURRENT shell: called only inside the subshell that then execs node, so the legacy script
# still gets them. Names match case-insensitively, like the node scrub. A function (not inline
# in $( )) and "(pattern)" case arms: macOS /bin/bash 3.2 cannot parse a bare "pattern)" arm
# inside a command substitution. Variable names come from builtin expansion: no fork.
scrub_credentials() {
  shopt -s nocasematch
  local _v
  for _v in ${!A@} ${!B@} ${!C@} ${!D@} ${!E@} ${!F@} ${!G@} ${!H@} ${!I@} ${!J@} ${!K@} ${!L@} ${!M@} \
    ${!N@} ${!O@} ${!P@} ${!Q@} ${!R@} ${!S@} ${!T@} ${!U@} ${!V@} ${!W@} ${!X@} ${!Y@} ${!Z@} ${!_@} \
    ${!a@} ${!b@} ${!c@} ${!d@} ${!e@} ${!f@} ${!g@} ${!h@} ${!i@} ${!j@} ${!k@} ${!l@} ${!m@} \
    ${!n@} ${!o@} ${!p@} ${!q@} ${!r@} ${!s@} ${!t@} ${!u@} ${!v@} ${!w@} ${!x@} ${!y@} ${!z@}; do
    case "$_v" in
      (CLAUDE_PLUGIN_OPTION_* | AGENTLONGEVITY_TOKEN | ALI_OWNER_TOKEN | ALI_MACHINE_TOKEN | *TOKEN* | *SECRET* | *PASSWORD* | *API_KEY*) unset "$_v" 2>/dev/null ;;
    esac
  done
  shopt -u nocasematch
  unset NODE_OPTIONS NODE_PATH # no preload may print into the hook's stdout
}

resolve_link() {
  local p="$1" r=""
  r="$(realpath "$p" 2>/dev/null || readlink -f "$p" 2>/dev/null || true)"
  [[ -n "$r" ]] && printf '%s\n' "$r" || printf '%s\n' "$p"
}

HOOK=""
if al_explicit_file "${AGENTLONGEVITY_ALI_CLI:-}"; then
  _r="$(resolve_link "$AGENTLONGEVITY_ALI_CLI")"
  HOOK="${_r%/*}/ali-hook.mjs"
elif command -v ali >/dev/null 2>&1 && ALI_BIN="$(command -v ali 2>/dev/null)" && [[ -n "$ALI_BIN" ]]; then
  _r="$(resolve_link "$ALI_BIN")"
  HOOK="${_r%/*}/ali-hook.mjs"
fi
if { [[ -z "$HOOK" ]] || [[ ! -f "$HOOK" ]]; } && [[ -f "$ROOT/../../cli/ali-hook.mjs" ]]; then
  HOOK="$ROOT/../../cli/ali-hook.mjs"
fi

# Phase 4a, the capability fence: PreToolUse must never fail OPEN for a fenced session. When the
# ali client cannot decide (not found, node missing, crashed, killed), a deny is printed whenever a
# fence may exist on this machine (the registry dir has an entry, or cannot be read).
FENCE_DENY='{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Blocked by the ali capability fence: the ali client could not check this tool call. If this session holds mail from a contact, privileged tools stay blocked until ali works again."}}'
fence_may_exist() {
  local d="${ALI_STATE_DIR:-${HOME:-/nonexistent}/.config/ali}/fence/fids"
  [[ -e "$d" ]] || return 1
  [[ -d "$d" && -r "$d" && -x "$d" ]] || return 0
  local f
  for f in "$d"/*; do
    [[ -e "$f" ]] && return 0
  done
  return 1
}

# Phase 4b, the asyncRewake waiter: it waits for mail and exits 2 with the wake text, which
# Claude Code gives the model from stderr. Only exit 2 with text is passed on; anything else is 0.
if [[ "$EVENT" == WakeWait ]]; then
  if [[ -n "$HOOK" ]] && [[ -f "$HOOK" ]] && command -v node >/dev/null 2>&1; then
    rc=0
    OUT="$(scrub_credentials; exec node "$HOOK" WakeWait --wrapper 2>/dev/null)" || rc=$?
    if [[ "$rc" -eq 2 ]] && [[ -n "$OUT" ]]; then
      printf '%s\n' "$OUT" >&2
      exit 2
    fi
  fi
  exit 0
fi

if [[ -n "$HOOK" ]] && [[ -f "$HOOK" ]] && command -v node >/dev/null 2>&1; then
  # the ali hook never needs a token: run it without plugin options or credential variables
  # (the legacy script below still gets them)
  rc=0
  OUT="$(scrub_credentials; exec node "$HOOK" "$EVENT" --wrapper 2>/dev/null)" || rc=$?
  if [[ "$EVENT" == PreToolUse ]] && [[ "$rc" -ne 0 ]]; then
    fence_may_exist && printf '%s' "$FENCE_DENY"
    exit 0
  fi
  if [[ "$rc" -eq 3 ]]; then PAYLOAD="$OUT"; legacy; fi
  # pass on only one single-line JSON object (what ali-hook.mjs prints); anything else is dropped
  if [[ "$rc" -eq 0 ]] && [[ -n "$OUT" ]]; then
    case "$OUT" in
      (*$'\n'*) : ;;
      ('{'*'}') printf '%s' "$OUT" ;;
    esac
  fi
  exit 0
fi

if [[ "$EVENT" == PreToolUse ]]; then
  fence_may_exist && printf '%s' "$FENCE_DENY"
  exit 0
fi

# No ali client: read the payload here, bounded in time (2 s; the hook payload is small).
if [[ -t 0 ]]; then PAYLOAD='{}'; else IFS= read -r -d '' -t 2 PAYLOAD || true; fi

# shellcheck source=ali-signs.sh
# exactly "not ali" or nothing (a missing function, any other status, or an aborted command
# leaves legacy_ok at 0: no legacy)
legacy_ok=0
. "$HERE/ali-signs.sh" 2>/dev/null && declare -F ali_not_set_up >/dev/null 2>&1 && ali_not_set_up && legacy_ok=1
[[ "$legacy_ok" == 1 ]] || exit 0
legacy
exit 0
