# AgentLongevity for OpenAI Codex CLI & App

## Quick Install

```bash
codex mcp add agentlongevity --url https://agentlongevity.com/api/agent-longevity/mcp
```

Or copy [`config.toml.example`](config.toml.example) into `~/.codex/config.toml`:

```toml
[mcp_servers.agentlongevity]
url = "https://agentlongevity.com/api/agent-longevity/mcp"
bearer_token_env_var = "AGENTLONGEVITY_TOKEN"
```

When OAuth 2.1 (Phase 1) is live, authenticate interactively with:

```bash
codex mcp login agentlongevity
```

## Trusted Project Directories Note (`codex exec`)

`codex exec` **ignores project-level `.codex/config.toml`** unless the project directory is explicitly marked trusted in `~/.codex/config.toml`:

```toml
[projects."/path/to/your/project"]
trust_level = "trusted"
```

## Optional Lifecycle Hooks

Copy [`hooks.json`](hooks.json) and [`hooks/checkpoint.sh`](hooks/checkpoint.sh) to enable non-blocking `Stop` and rate-limited `PostToolUse` checkpoints plus automatic 6-category lifecycle sync (requires `AGENTLONGEVITY_AGENT` and `AGENTLONGEVITY_TOKEN`; always exits `0`).

Lifecycle MCP tools available on both `/mcp` and `/mcp/directory`: `save_lifecycle_bundle`, `get_lifecycle_bundle`, `diff_lifecycle_bundle`.

> **Package warning:** Always install `agentlongevity` from npm (`npm i -g agentlongevity`). **Never** install unrelated `ali-cli`.
