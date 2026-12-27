#!/usr/bin/env bash
# Agent Longevity plugin v2 — the ali server launcher's environment scrub, sourced by
# scripts/ali-mcp-launch.sh, so the ali server process holds no token (the v1 launcher's
# ali-mode stub gets an allow-list env instead: env -i PATH HOME): every plugin option (the legacy api_key) and
# every exported variable whose name carries a credential is unset — names matched
# case-insensitively, like the node scrub (/TOKEN|SECRET|PASSWORD|API_KEY/i) — and
# NODE_OPTIONS / NODE_PATH, so no preload runs in the server. Names a shell cannot
# unset (not valid identifiers) are scrubbed by node itself (`ali mcp`).
# Works under macOS's /bin/bash 3.2: `(pattern)` case arms, no inline case in $( ).
ali_scrub_env() {
  local _v
  shopt -s nocasematch
  for _v in $(compgen -e); do
    case "$_v" in
      (CLAUDE_PLUGIN_OPTION_* | AGENTLONGEVITY_TOKEN | ALI_OWNER_TOKEN | ALI_MACHINE_TOKEN | *TOKEN* | *SECRET* | *PASSWORD* | *API_KEY*) unset "$_v" 2>/dev/null ;;
    esac
  done
  shopt -u nocasematch
  unset NODE_OPTIONS NODE_PATH
}
