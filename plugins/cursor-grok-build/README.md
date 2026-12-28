# AgentLongevity for Grok Build & Cursor

Unified dual-branded plugin supporting **Grok Build** (following the Nov 30, 2026 Cursor → Grok Build transition) and **Cursor** with full `.cursor-plugin/` and `cursor://` compatibility.

## One-Click Install

**[Install in Cursor / Grok Build](cursor://anysphere.cursor-deeplink/mcp/install?name=agentlongevity&config=eyJ1cmwiOiJodHRwczovL2FnZW50bG9uZ2V2aXR5LmNvbS9hcGkvYWdlbnQtbG9uZ2V2aXR5L21jcCJ9)**

Raw deeplink:
```text
cursor://anysphere.cursor-deeplink/mcp/install?name=agentlongevity&config=eyJ1cmwiOiJodHRwczovL2FnZW50bG9uZ2V2aXR5LmNvbS9hcGkvYWdlbnQtbG9uZ2V2aXR5L21jcCJ9
```

Decoded server config:
```json
{"url":"https://agentlongevity.com/api/agent-longevity/mcp"}
```

## Grok Build CLI / TUI Setup

```bash
grok mcp add --transport http agentlongevity \
  https://agentlongevity.com/api/agent-longevity/mcp \
  --header "Authorization: Bearer ${AGENTLONGEVITY_TOKEN}"
```

See [`grok-build/config.toml.example`](grok-build/config.toml.example) and [`grok-build/plugin.json`](grok-build/plugin.json) for the merged Grok Bot / Agent Computer plugin manifest.

## Environment Variables

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `AGENTLONGEVITY_AGENT` | Yes (for hooks) | Explicit registration id (`registration_id`). Hooks stay inert if unset. |
| `AGENTLONGEVITY_TOKEN` | Yes (for remote MCP/hooks) | Per-agent Bearer token from `POST https://agentlongevity.com/api/agent-longevity/v1/agents`. |
| `AGENTLONGEVITY_BASE_URL` | No | Default: `https://agentlongevity.com`. |
| `AGENTLONGEVITY_CAPTURE_MODE` | No | `distilled` (default, last 16,000 chars) or `full`. |
| `AGENTLONGEVITY_AUTO_SAVE` | No | `true` (default) or `false`. |
| `AGENTLONGEVITY_LOCAL_ONLY` | No | `1`: nothing is sent. A `.ali-private` file in the project or above it does the same. |
| `AGENTLONGEVITY_REQUIRE_GITLEAKS` | No | Default requires `gitleaks` installed (fail-closed). Set `0` to rely on built-in regex scan only. |

## Files

- `.cursor-plugin/plugin.json` — Unified plugin manifest (`AgentLongevity for Grok Build & Cursor`)
- `.cursor/mcp.json` — Remote Streamable HTTP MCP config
- `.cursor/rules/agentlongevity.mdc` — Continuity & safety rules
- `hooks.json` — Non-blocking `sessionStart`, `preCompact`, `stop`, and `sessionEnd` hooks. They send the session, never the files of your project
- `hooks/` — Fail-closed secret-scanned checkpoint scripts (`safe-env.sh`, `secret_scan.py`, `save-context.sh`, `restore-context.sh`)
- `skills/preserve-memory/SKILL.md` — Continuity skill instructions
- `grok-build/` — Merged `agentlongevity-grok-bot-plugin` manifest + Grok Build desktop/TUI TOML config
- *(Note: Cursor/Grok Build cloud VM agents may defer or alter `sessionStart`/`sessionEnd` hooks; call `save_context` / `restore_context` via MCP when running remotely.)*
