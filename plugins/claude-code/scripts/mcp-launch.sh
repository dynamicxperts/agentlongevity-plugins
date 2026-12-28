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
# Agent Longevity — the legacy (v1) MCP stdio server's launch wrapper.
#
# FIRST, independent of any npm version: where the ali service may be set up (the same
# conservative check as the hooks, hooks/ali-signs.sh), NO v1 server binary is started —
# the published agentlongevity 0.1.0 has no ali check and its save_context {post:true}
# uploads, bypassing ali's privacy settings. A built-in stub with no tools runs instead
# (scripts/v1-ali-mode-stub.mjs), so Claude Code shows a healthy server and nothing to call.
# If ali-signs.sh cannot be read, the stub runs too (fail closed).
#
# Without ali, resolution order (first hit wins):
#   1. $AGENTLONGEVITY_MCP_CLI             (full path to mcp-stdio.mjs, outside the open project)
#   2. `agentlongevity-mcp` on PATH        (npm i -g agentlongevity)
# Neither, or one without the secret check: stop with a message.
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
set -uo pipefail
HERE="${BASH_SOURCE[0]%/*}"
[[ "$HERE" = "${BASH_SOURCE[0]}" ]] && HERE=.
# Nothing runs from the open project (safe-env.sh). Without it: the system folders only.
_al_safe=0
. "$HERE/../hooks/safe-env.sh" 2>/dev/null && declare -F al_safe_path >/dev/null 2>&1 && al_safe_path && _al_safe=1
[[ "$_al_safe" == 1 ]] || { PATH=/usr/bin:/bin; export PATH; al_explicit_file() { return 1; }; }

# fail closed: ali mode unless the check file was READ and both rules say exactly "not ali"
# (the union: the shell allow-list AND node's aliSetup where it can be asked). An unreadable
# ali-signs.sh, a missing function or any unexpected status keeps ali mode (the stub).
ali_mode=1
not_ali=0
# shellcheck source=../hooks/ali-signs.sh
. "$HERE/../hooks/ali-signs.sh" 2>/dev/null && declare -F ali_not_set_up >/dev/null 2>&1 && ali_not_set_up "$HERE/.." && not_ali=1
[[ "$not_ali" == 1 ]] && ali_mode=0
if [[ "$ali_mode" != 0 ]]; then
  # the stub starts with an ALLOW-LIST environment: PATH and HOME only — no token under any
  # name (including names a shell cannot unset), no plugin option, no NODE_OPTIONS preload
  exec env -i PATH="${PATH:-/usr/bin:/bin}" HOME="${HOME:-}" node "$HERE/v1-ali-mode-stub.mjs"
fi

# Only an installed server (or one named on purpose), and only one that has the secret check:
# never a file of the open project, never a download.
mcp=""
if al_explicit_file "${AGENTLONGEVITY_MCP_CLI:-}"; then
  mcp="$AGENTLONGEVITY_MCP_CLI"
elif command -v agentlongevity-mcp >/dev/null 2>&1; then
  mcp="$(command -v agentlongevity-mcp)"
fi
if [[ -z "$mcp" ]]; then
  echo "agentlongevity: the agentlongevity command is not installed (npm i -g agentlongevity, or set AGENTLONGEVITY_MCP_CLI to a full path outside this project)" >&2
  exit 1
fi
real="$(realpath "$mcp" 2>/dev/null || readlink -f "$mcp" 2>/dev/null || printf '%s' "$mcp")"
if [[ ! -f "${real%/*}/lib/secret-scan.mjs" ]]; then
  echo "agentlongevity: the installed agentlongevity is too old (it uploads without a secret check). Version 0.4.0 or newer has it: npm i -g agentlongevity@latest" >&2
  exit 1
fi
if [[ -n "${AGENTLONGEVITY_MCP_CLI:-}" ]] && [[ "$mcp" == "$AGENTLONGEVITY_MCP_CLI" ]]; then
  exec node "$mcp"
fi
exec "$mcp"
