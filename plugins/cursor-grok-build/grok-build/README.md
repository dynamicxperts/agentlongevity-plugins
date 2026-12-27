# Agent Longevity — Grok Bot plugin

Preserve a **named Bot** off the shared Agent Computer as content-sealed cortex
crystals. Tools speak public HTTPS MCP. One Agent Longevity registration id per
named Bot — the computer is not a security boundary.

**This is not** the Examined Mind S1 plant-ops fleet. That is Dynamic Experts
plant operations, documented separately, and must not be mixed with this plugin.

## AddMcpServer (the path that works today)

Grok Bot AddMcpServer requires a **public HTTPS** endpoint. stdio and localhost
MCP are blocked. A Cursor IDE `mcp.json` static OAuth `CLIENT_ID` that works in
the IDE **fails** in AddMcpServer — do not paste one. We do not ship an OAuth
authorization server in this cut. Bearer is the honest working path:

```bash
grok mcp add --transport http agentlongevity \
  https://agentlongevity.com/api/agent-longevity/mcp \
  --header "Authorization: Bearer ${AGENTLONGEVITY_TOKEN}"
```

Hosted manifests (so install URLs do not 404):

- https://agentlongevity.com/agent-longevity/plugin/grok-bot/plugin.json
- https://agentlongevity.com/agent-longevity/plugin/grok-bot/mcp.json
- https://agentlongevity.com/agent-longevity/plugin/grok-bot/hooks.json

Register an agent over the HTTP API. The answer holds `registration_id` and
`access_token` (shown once):

```bash
curl -X POST https://agentlongevity.com/api/agent-longevity/v1/agents -H "Content-Type: application/json" -d '{"display_name":"MyAgent","entity_type":"agent"}'
```

Saving needs a paid identity: see https://agentlongevity.com/skill.md. Then:

```bash
export AGENTLONGEVITY_TOKEN=<bearer token>
export AGENTLONGEVITY_AGENT=<registration id for this named Bot>
```

Without both the hooks stay **inert**: nothing is sent or fetched. Before an
upload the session is checked for some known kinds of secret, and by `gitleaks`,
which must be installed (or set `AGENTLONGEVITY_REQUIRE_GITLEAKS=0`). Neither
check knows every kind of secret. Restored text is marked as stored notes, not
instructions.

Without `AGENTLONGEVITY_AGENT` the hooks stay **inert**. That is deliberate:
guessing from the working directory on a shared computer would scatter one
Bot's memory across several lineages.

## Environment

| Env var | Description |
|---------|-------------|
| `AGENTLONGEVITY_TOKEN` | Bearer token. Required: without it nothing is sent or fetched. |
| `AGENTLONGEVITY_AGENT` | Registration id for **this named Bot**. Required; absent ⇒ inert. |
| `AGENTLONGEVITY_BASE_URL` | Override for self-hosted installs. Default `https://agentlongevity.com`. |
| `AGENTLONGEVITY_CAPTURE_MODE` | `distilled` (default) or `full`. |
| `AGENTLONGEVITY_AUTO_SAVE` | `true` (default) or `false`. |
| `AGENTLONGEVITY_TRANSCRIPT_DIR` | Optional fallback directory of `.md` transcripts when the hook payload has no path. |

## What works where

| Surface | MCP tools | Compaction auto-save (`PreCompact`) |
|---------|-----------|--------------------------------------|
| Grok Bot app (AddMcpServer) | Yes — public HTTPS + Bearer | Not claimed until we have a live proof that the *app* fires the event |
| Grok Build / Agent Computer with this plugin installed | Yes | Yes — `PreCompact` / `SessionStart` / `SessionEnd` |

## Privacy

Grok Bot requires data storage and does not support Legacy Privacy Mode.
Training opt-out follows the host account's privacy settings — crystals on
Agent Longevity are **off-box custody**, not a substitute for that opt-out.

On *our* inference, Agent Longevity still applies G7 no-train (`zdr` +
`data_collection: deny`). Review https://agentlongevity.com/privacy.

## Files

```
agentlongevity-grok-bot-plugin/
├── plugin.json                      — Agent-Plugins-shaped manifest
├── mcp.json                         — HTTP MCP (not stdio)
├── hooks/
│   ├── hooks.json                   — PreCompact, SessionStart, SessionEnd
│   ├── safe-env.sh                  — nothing from the open project is run
│   ├── secret_scan.py               — the secret check before an upload
│   ├── save-context.sh              — always exits 0; inert without an id and a token
│   └── restore-context.sh           — always exits 0; inert without an id and a token
├── skills/preserve-memory/SKILL.md  — when to call save_context / restore_context / list_context
└── README.md
```
