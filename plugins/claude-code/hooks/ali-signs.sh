#!/usr/bin/env bash
# Agent Longevity plugin v2 — "is there ANY sign the ali service is set up here?"
#
# Sourced by the legacy (v1) scripts and by ali-hook.sh when the ali client cannot be
# found. Deliberately CONSERVATIVE: the legacy transcript upload (which would bypass
# ali's privacy settings: exclude globs, .ali-private) must never run where ali may be
# backing sessions up.
#
# ali_signs — a POSITIVE ALLOW-LIST for "not ali". It answers "not ali" (1) only when ALL
# of these hold; anything else is "ali" (0):
#   - ALI_STATE_DIR and ALI_TRANSCRIPTS_DIR are unset or empty;
#   - HOME is made only of the ASCII characters  A-Z a-z 0-9 . _ / + @ -  (so bytes =
#     characters = UTF-16 units in every locale and shell), starts with "/", has no "."
#     or ".." component and is at most 512 bytes;
#   - HOME resolves (builtins only: cd -P / pwd -P, in a subshell) to a physical path that
#     meets the same character set and the same 512-byte bound;
#   - ~/.config/ali, ~/Library/LaunchAgents/com.agentlongevity.ali.plist and
#     ~/.config/systemd/user/ali.service are each PROVEN absent (see _ali_there), by BOTH the
#     walk on HOME's own path — every directory on the way resolves cleanly (no EACCES, ELOOP
#     or ENAMETOOLONG, symlinks included) and every name that is not visible reads exactly
#     ENOENT ("No such file or directory") — AND a lookup of the full path itself that misses
#     with exactly ENOENT or ENOTDIR; a VISIBLE plain file on the way is ENOTDIR for node too
#     (the errno text is read, under LC_ALL=C; a test builtin saying false is never enough:
#     a sandbox can deny the metadata of a name that exists). A path there in any form, a
#     dangling symlink included, or any other error, is "ali".
# This is a superset of node's rule (aliSetup().setUp in cli/lib/timeline/setup.mjs):
# whenever node says "ali", this says "ali" — tests assert it on a table and on randomized
# trees (raw non-UTF-8 bytes, multibyte names, long symlink targets, both locales). The
# reverse cost is accepted: an unusual HOME (non-ASCII, very long) turns the legacy upload
# off.
#
# CALLERS: "not ali" is EXACTLY exit 1 from ali_signs (and from ali_node_signs). Any other
# status — 0, 127 because this file could not be read or a function is missing, a signal — is
# ali. Use ali_not_set_up, which does that and checks the functions exist (fail closed).
#
# ali_node_signs <plugin root> — where node and the ali client can be reached, also ask
# node (aliSetup().setUp): 0 = node says ali (or answered nothing usable), 1 = node says not
# ali, or there is no client / node to ask. The non-hook v1 entry points use the UNION:
# ali when ali_signs OR ali_node_signs says so.

_ALI_CHARS='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._/+@-'

# 0 when $1 is an allowed absolute path: ASCII allow-list, no "." / ".." component, ≤ 512 bytes
_ali_plain_path() {
  case "$1" in
    (/*) : ;;
    (*) return 1 ;;
  esac
  case "$1" in
    (*[!"$_ALI_CHARS"]*) return 1 ;;
  esac
  case "$1/" in
    (*/./* | */../*) return 1 ;;
  esac
  [[ "${#1}" -le 512 ]]
}

# usage: _ali_there <allowed HOME> <relative path (fixed ASCII names)> — 1 only when the
# path is PLAINLY absent, proven with the kernel's own lookups on the same path node uses:
# every directory on the way is probed as "<dir>/./././…" (padded at least as long as the
# rest of the path), so a probe that resolves proves node's lstat gets there without
# EACCES / ELOOP / ENAMETOOLONG, whatever symlinks are on the way; then a name that is not
# there at all in a probed directory is ENOENT, and a plain non-directory is ENOTDIR.
# Anything that does not resolve cleanly is "cannot tell" → ali.
# _ali_lookup_error <path>: the errno text of a lookup of <path> (a chdir, in a subshell, with
# the caller's LC_ALL=C), on stdout; returns 0 when the lookup RESOLVED (no error at all).
# `command cd -P` so a function named cd cannot answer, and so bash's POSIX mode (/bin/sh)
# does not retry a failed logical cd and report a different errno. A test may replace this function to
# inject errno texts. The texts are strerror's under LC_ALL=C, the same on macOS and glibc:
#   "No such file or directory" (ENOENT) — the only text that proves a name absent.
_ali_lookup_error() {
  local o
  o="$( (command cd -P -- "$1") 2>&1)" && [[ -z "$o" ]] && return 0
  printf '%s' "${o##*: }"
  return 1
}

# _ali_proven_absent <path>: 0 ONLY on proven absence — exactly ENOENT. Never because a test
# builtin said false: a MAC sandbox can deny the metadata of a name that exists (EPERM), and
# a lookup through a hidden non-directory reports ENOTDIR while node's lstat sees EPERM.
# Anything else (a resolved lookup, ENOTDIR, EPERM, EACCES, EIO, an empty or unknown text) → 1.
_ali_proven_absent() {
  local e
  e="$(_ali_lookup_error "$1")" && return 1
  [[ "$e" = "No such file or directory" ]]
}

# _ali_there <allowed HOME> <relative path>: 1 (absent) only when BOTH say so — the walk below
# (every directory on the way probed, each miss a READ ENOENT) AND a lookup of the FULL path
# itself, which must miss with exactly ENOENT or ENOTDIR. A sandbox rule on the target alone
# (e.g. deny file-test-existence on ~/.config/systemd/user/ali.service while an ancestor is
# missing or a plain file) makes node's lstat EPERM; the full-path lookup sees it too.
# The walk still decides a hidden non-directory on the way (its ENOTDIR is "ali" there), so the
# AND never accepts what round 12 closed.
_ali_there() {
  # exactly 1 is "the walk says absent"; anything else (0, or 127 from a missing helper) is ali
  _ali_walk_there "$1" "$2"
  [[ "$?" -eq 1 ]] || return 0
  local e
  e="$(_ali_lookup_error "$1/$2")" && return 0
  case "$e" in
    ("No such file or directory" | "Not a directory") return 1 ;;
  esac
  return 0
}

_ali_walk_there() {
  local h="$1" rel="$2" pad="" n p r
  { [[ -e "$h/$rel" ]] || [[ -L "$h/$rel" ]]; } && return 0
  n=$((${#rel} / 2 + 2))
  while [[ "$n" -gt 0 ]]; do
    pad="$pad/."
    n=$((n - 1))
  done
  p="$h" r="$rel"
  while :; do
    [[ -d "$p$pad" ]] || return 0 # the way here does not resolve cleanly: cannot tell
    case "$r" in
      (*/*) : ;;
      (*)
        # the parent resolves; the name is absent only on a proven ENOENT (a non-directory
        # there means it exists: ali)
        _ali_proven_absent "$p/$r" && return 1
        return 0
        ;;
    esac
    p="$p/${r%%/*}" r="${r#*/}"
    if ! { [[ -e "$p" ]] || [[ -L "$p" ]]; }; then
      # not seen, in a directory that resolves: absent only on a proven ENOENT
      _ali_proven_absent "$p" && return 1
      return 0
    fi
    [[ -L "$p" ]] && continue # a symlink: the next probe resolves it (or says cannot tell)
    [[ -d "$p" ]] || return 1 # a plain file / FIFO on the way: ENOTDIR
  done
}

ali_signs() {
  case "${BASH_VERSION:-}" in ("") return 0 ;; esac # not bash: cannot check, so ali
  local LC_ALL=C # byte semantics for every test below (restored when the function returns)
  [[ -n "${ALI_STATE_DIR:-}" ]] && return 0
  [[ -n "${ALI_TRANSCRIPTS_DIR:-}" ]] && return 0
  local h="${HOME:-}" r
  _ali_plain_path "$h" || return 0 # not on the allow-list: cannot tell, so assume ali
  r="$(command cd -P -- "$h" 2>/dev/null && command pwd -P)" || return 0
  _ali_plain_path "$r" || return 0
  # exactly 1 is "absent"; anything else — 0, or 127 from a helper that is missing — is ali
  _ali_there "$h" .config/ali
  [[ "$?" -eq 1 ]] || return 0
  _ali_there "$h" Library/LaunchAgents/com.agentlongevity.ali.plist
  [[ "$?" -eq 1 ]] || return 0
  _ali_there "$h" .config/systemd/user/ali.service
  [[ "$?" -eq 1 ]] || return 0
  return 1
}

ali_node_signs() {
  local root="${1:-.}" cli="" r
  command -v node >/dev/null 2>&1 || return 1
  # every entry script declares al_explicit_file (safe-env.sh): a client inside the open project is not run
  if [[ -f "${AGENTLONGEVITY_ALI_CLI:-}" ]] && { ! declare -F al_explicit_file >/dev/null 2>&1 || al_explicit_file "$AGENTLONGEVITY_ALI_CLI"; }; then
    cli="$AGENTLONGEVITY_ALI_CLI"
  elif command -v ali >/dev/null 2>&1; then
    cli="$(command -v ali)"
  fi
  if [[ -n "$cli" ]]; then
    r="$(realpath "$cli" 2>/dev/null || readlink -f "$cli" 2>/dev/null || printf '%s' "$cli")"
    cli="${r%/*}/lib/timeline/setup.mjs"
  fi
  [[ -n "$cli" ]] && [[ -f "$cli" ]] || cli="$root/../../cli/lib/timeline/setup.mjs"
  [[ -f "$cli" ]] || return 1
  # bounded: node gets ~3 s (60 × 50 ms); a hang is killed and counts as ali (no orphan)
  local pid i=0 rc
  env -u NODE_OPTIONS -u NODE_PATH node --input-type=module -e \
    'const { pathToFileURL } = await import("node:url"); const m = await import(pathToFileURL(process.argv[1]).href); process.exit(m.aliSetup(process.env).setUp ? 0 : 3);' \
    "$cli" </dev/null >/dev/null 2>&1 &
  pid=$!
  while kill -0 "$pid" 2>/dev/null; do
    if [[ "$i" -ge 60 ]]; then
      kill -9 "$pid" 2>/dev/null
      wait "$pid" 2>/dev/null
      return 0
    fi
    sleep 0.05
    i=$((i + 1))
  done
  wait "$pid"
  rc=$?
  # 3 = node answered "not set up"; anything else (0, a crash, a signal) counts as ali
  [[ "$rc" -eq 3 ]] && return 1
  return 0
}

# ali_not_set_up [<plugin root>] — 0 ONLY when the shell rule says exactly "not ali" (1) and,
# when a plugin root is given, node (where it can be asked) says exactly "not ali" too. Every
# other outcome — a missing function, any other status — is 1 (ali). The one entry point the
# plugin's scripts use, after sourcing this file with `|| <fail closed>`.
ali_not_set_up() {
  declare -F ali_signs >/dev/null 2>&1 || return 1
  ali_signs
  [[ "$?" -eq 1 ]] || return 1
  [[ "$#" -eq 0 ]] && return 0
  declare -F ali_node_signs >/dev/null 2>&1 || return 1
  ali_node_signs "$1"
  [[ "$?" -eq 1 ]] || return 1
  return 0
}
