#!/usr/bin/env bash
# Nothing runs from the open project. Sourced by every plugin script before it looks a command up.
# Builtins only (the hooks' hot path), and safe under /bin/bash 3.2.
#   al_safe_path            PATH keeps only absolute folders outside the open project
#   al_in_project <path>    0 when the path is, or lies under, the open project
#   al_explicit_file <path> 0 for an absolute path to a file outside the open project
#   al_upload_off           0 when nothing may leave this computer from here: AGENTLONGEVITY_LOCAL_ONLY
#                           is set, or a .ali-private file lies in the open project or above it
# "The open project" is CLAUDE_PROJECT_DIR and the repository (or folder) the hook runs in —
# never "/", nor a folder that holds the home folder (there everything would be "the project").

_al_contains_home() {
  local a="${HOME:-}"
  while [[ -n "$a" ]]; do
    [[ "$a" -ef "$1" ]] && return 0
    [[ "$a" == / ]] && return 1
    case "$a" in (*/*) a="${a%/*}" ;; (*) return 1 ;; esac
    [[ -n "$a" ]] || a=/
  done
  return 1
}

_al_project_roots() {
  _al_roots=()
  local d="${PWD:-}" top=""
  while [[ -n "$d" ]] && [[ "$d" != / ]]; do
    if [[ -e "$d/.git" ]]; then top="$d"; break; fi
    d="${d%/*}"
  done
  [[ -n "$top" ]] || top="${PWD:-}"
  for d in "${CLAUDE_PROJECT_DIR:-}" "$top"; do
    [[ -n "$d" ]] && [[ -d "$d" ]] && ! [[ "$d" -ef / ]] && ! _al_contains_home "$d" && _al_roots+=("$d")
  done
  return 0
}

# 0 when the path is, or lies under, one of _al_roots (already worked out)
_al_under_roots() {
  local a="$1" r
  while [[ -n "$a" ]]; do
    for r in "${_al_roots[@]}"; do
      [[ "$a" -ef "$r" ]] && return 0
    done
    [[ "$a" == / ]] && return 1
    case "$a" in (*/*) a="${a%/*}" ;; (*) return 1 ;; esac
    [[ -n "$a" ]] || a=/
  done
  return 1
}

al_in_project() {
  _al_project_roots
  [[ "${#_al_roots[@]}" -gt 0 ]] && _al_under_roots "$1"
}

al_safe_path() {
  local e out="" rest="${PATH:-}:"
  _al_project_roots # once: this runs in every hook
  while [[ -n "$rest" ]]; do
    e="${rest%%:*}"
    rest="${rest#*:}"
    [[ "$e" == /* ]] || continue # empty and relative entries resolve against the project
    [[ "${#_al_roots[@]}" -gt 0 ]] && _al_under_roots "$e" && continue
    out="${out:+$out:}$e"
  done
  PATH="${out:-/usr/bin:/bin}"
  export PATH
  return 0
}

al_upload_off() {
  case "${AGENTLONGEVITY_LOCAL_ONLY:-0}" in (0 | false | no | off) ;; (*) return 0 ;; esac
  local d
  for d in "${CLAUDE_PROJECT_DIR:-}" "${PWD:-}" "$(pwd -P)"; do
    while [[ -n "$d" ]]; do
      [[ -e "$d/.ali-private" || -L "$d/.ali-private" ]] && return 0
      case "$d" in (/) d="" ;; (/*/*) d="${d%/*}" ;; (/*) d=/ ;; (*) d="" ;; esac
    done
  done
  return 1
}

al_explicit_file() {
  [[ "${1:-}" == /* ]] && [[ -f "$1" ]] && ! al_in_project "$1"
}
