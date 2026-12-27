#!/usr/bin/env bash
{ POSIXLY_CORRECT=y; set +xv; } >/dev/null 2>&1
case ${BASH_VERSION-} in "") exit 1 ;; esac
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
  [[ -n "$_al_bash" ]] || exit 1
  exec /usr/bin/env -i "${_al_env[@]}" "$_al_bash" --noprofile --norc "$0" --ali-clean-env-v1 "$@"
  exit 1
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
[[ "$_al_clean" == 1 ]] || exit 1
unset POSIXLY_CORRECT _al_clean _al_names _al_n _al_env
set +o posix
# ── end of the clean start ──
# Agent Longevity plugin v2 — launch the token-less `ali mcp` server.
#
# The server never holds or reads a token: its network actions run the ali CLI,
# which reads the machine credential itself. Nothing token-like is passed here.
# Resolution (same order as hooks/ali-hook.sh):
#   1. $AGENTLONGEVITY_ALI_CLI   explicit path to ali.mjs
#   2. `ali` on PATH             (npm i -g agentlongevity)
#   3. ../../cli/ali.mjs         a source checkout of this plugin (--plugin-dir)
# Not found → exit 1 (the server shows as failed in /mcp). There is deliberately no
# `npx` fallback: npx would sit between Claude Code and the server, so the server
# could never find the session it belongs to.
# `exec` keeps the Claude Code process as the server's direct parent, which is
# how the server finds the session it belongs to (cli/lib/timeline/ccproc.mjs).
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
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${CLAUDE_PLUGIN_ROOT:-$(dirname "$HERE")}"
# Nothing runs from the open project (safe-env.sh). Without it: the system folders only.
_al_safe=0
. "$HERE/../hooks/safe-env.sh" 2>/dev/null && declare -F al_safe_path >/dev/null 2>&1 && al_safe_path && _al_safe=1
[[ "$_al_safe" == 1 ]] || { PATH=/usr/bin:/bin; export PATH; al_explicit_file() { return 1; }; }
# The server process itself holds no token and runs no preload (scripts/scrub-env.sh;
# ali mcp also scrubs process.env itself, for names a shell cannot unset). Without the
# scrub, nothing starts (fail closed).
# shellcheck source=scrub-env.sh
scrubbed=0
. "$HERE/scrub-env.sh" 2>/dev/null && declare -F ali_scrub_env >/dev/null 2>&1 && ali_scrub_env && scrubbed=1
if [[ "$scrubbed" != 1 ]]; then
  echo "agentlongevity: scripts/scrub-env.sh is missing, unreadable or did not run" >&2
  exit 1
fi

if al_explicit_file "${AGENTLONGEVITY_ALI_CLI:-}"; then
  exec node "$AGENTLONGEVITY_ALI_CLI" mcp
fi
# `ali` on PATH only when it is OUR client (another tool may be called ali): the resolved
# script must sit next to ali-hook.mjs and lib/timeline/mcp-ali.mjs.
if command -v ali >/dev/null 2>&1; then
  _a="$(command -v ali)"
  _r="$(realpath "$_a" 2>/dev/null || readlink -f "$_a" 2>/dev/null || printf '%s' "$_a")"
  _d="${_r%/*}"
  if [[ -f "$_d/ali-hook.mjs" ]] && [[ -f "$_d/lib/timeline/mcp-ali.mjs" ]]; then
    exec node "$_r" mcp
  fi
fi
if [[ -f "$ROOT/../../cli/ali.mjs" ]]; then
  exec node "$ROOT/../../cli/ali.mjs" mcp
fi
echo "agentlongevity: the ali client was not found (npm i -g agentlongevity, or set AGENTLONGEVITY_ALI_CLI)" >&2
exit 1
