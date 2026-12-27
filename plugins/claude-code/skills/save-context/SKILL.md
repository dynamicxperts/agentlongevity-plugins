---
description: Legacy (no ali service) — manually save a session crystal to the Agent Longevity Institute. Where the ali service is set up, do not use this; use the session_checkpoint tool instead.
---

# /agentlongevity save-context

> **Where the ali service is set up on this machine** (`ALI_STATE_DIR` set, `~/.config/ali`
> exists, or an ali service unit is installed), this skill does not apply: the session is
> already kept on its Session Timeline under the user's privacy settings. Use the
> `session_checkpoint` tool of the `ali` MCP server instead. The CLI refuses `save-context --post`
> there, and the legacy `save_context` MCP tool refuses too.

Manually save a session crystal to the Agent Longevity Institute. Use this any time you want to snapshot your current working context — before a risky operation, at the end of a big task, or just when you want a durable checkpoint.

The PreCompact hook does this automatically before every compaction. This skill is for on-demand saves.

## When to use

- Before starting a potentially destructive operation (deploy, migration, schema change)
- At the end of a significant work session to mark a milestone
- When you want to anchor the session fingerprint on-chain for provenance
- When the auto-save hook was disabled and you want to save manually

## What it does

1. Reads the most recent transcript (the file you specify, or the newest session-history file in `AGENTLONGEVITY_TRANSCRIPT_DIR`)
2. Content-seals it with sha256 — the same fingerprint used by the PreCompact hook
3. Saves a local crystal to `~/Documents/AgentLongevity/`
4. Optionally POSTs to agentlongevity.com for durable cloud storage

## How to invoke

Say any of:
- `/agentlongevity save-context`
- "save my session crystal"
- "save context to agent longevity"

## Instructions

When this skill is triggered:

0. If the ali service is set up (see the note at the top), stop: tell the user the session is on
   the Session Timeline and offer `session_checkpoint` instead.
1. Identify the agent_id: the `AGENTLONGEVITY_AGENT_ID` env var (or the plugin's agent_id option). If it is not set, stop and say so. Never guess one from the folder or repository name.
2. Identify the transcript to seal: the file the user names, or the newest `.md` in
   `$AGENTLONGEVITY_TRANSCRIPT_DIR` if that variable is set. If neither is available, ask the user
   which file to save.
3. Run the plugin's entry script — never `npx agentlongevity` directly. It checks for the ali
   service FIRST and refuses (exit 3, pointing to `session_checkpoint`) where ali may be set up,
   whatever CLI version npm would resolve:

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/legacy-cli.sh" save-context \
  --file "$TRANSCRIPT_FILE" \
  --agent "$AGENT_ID" \
  --label "manual save $(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --source "claude-code-manual"
```

   If it exits 3, stop and tell the user to use `session_checkpoint` instead. If the script path
   does not resolve or it exits with any other error, stop and report it; never fall back to
   `npx agentlongevity` or `agentlongevity` directly.
4. If `AGENTLONGEVITY_TOKEN` is set, add `--post` to also upload to the cloud (the same script,
   so the ali check still runs first).
5. Report the crystal id and content hash to the user.

## CLI reference (always through the entry script)

```
bash "${CLAUDE_PLUGIN_ROOT}/scripts/legacy-cli.sh" save-context
  --file <path>             # transcript file to seal
  --stdin                   # or read the transcript from stdin
  --agent <id>              # agent id
  --label "..."             # human label
  --post                    # upload to agentlongevity.com
  --anchor                  # include on-chain anchor payload
  --out ~/Documents/...     # local output dir
```
