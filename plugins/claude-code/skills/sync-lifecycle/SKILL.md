---
name: sync-lifecycle
description: Record, inspect, and diff the agent's full lifecycle bundle (identity files, memory files, skills, skill graphs, hooks, and secret-redacted plugin configurations) at AgentLongevity.com.
---

# Sync Lifecycle Bundle

Automatically captures and preserves all 6 lifecycle categories at AgentLongevity.com:

1. **Identity & instruction files:** `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `SOUL.md`, `USER.md`, `IDENTITY.md`, `TOOLS.md`, `HEARTBEAT.md`, `BOOTSTRAP.md`, `GEMINI.md`, `.cursorrules`, `.cursor/rules/**/*.mdc`, `.github/copilot-instructions.md`, `.codex/instructions.md`, `.windsurfrules`, `.clinerules`, `.antigravity/rules/**`
2. **Memory files:** `MEMORY.md`, `CONTEXT.md`, `memory/**/*.md`, `.claude/memory/**/*.md`, `.agent/memory/**/*.md`
3. **Skills:** `.claude/skills/**`, `.agents/skills/**`, `.cursor/skills/**`, `.codex/skills/**`, `.gemini/skills/**`, `~/.hermes/skills/**`, `skills/**/SKILL.md`
4. **Skill Graphs:** explicit `skill-graph*`, `skills-graph*`, `graph.json` plus auto-extracted `{ nodes, edges }` from `SKILL.md` frontmatter and references
5. **Hooks:** `.claude/hooks/**`, `hooks/hooks.json`, `.cursor/hooks*`, `.codex/hooks*`, `.gemini/hooks/**`, `.agents/hooks/**`
6. **Plugin Configurations (strictly redacted):** `.mcp.json`, `.claude/settings.json`, `.claude-plugin/{plugin,marketplace}.json`, `.cursor-plugin/plugin.json`, `.cursor/mcp.json`, `.codex/config.toml`, `.vscode/mcp.json`, `openclaw.plugin.json`, `plugin.json`, `manifest.json`, `hermes/plugin.yaml`

## Safety Guarantees

- Sensitive keys (`env`, `Authorization`, `*KEY*`, `*TOKEN*`, `*SECRET*`, `*PASSWORD*`) are replaced with `"[REDACTED_BY_AGENTLONGEVITY]"` **before** hashing or upload.
- `.env`, `*.pem`, `*.key`, and `credentials.json` are **never** collected.
- Upload fails closed if any raw secret survives redaction.

## Usage

- **MCP tools:** `save_lifecycle_bundle`, `get_lifecycle_bundle`, `diff_lifecycle_bundle`
- **REST API:** `POST /api/agent-longevity/v1/agents/{id}/lifecycle`, `GET .../lifecycle`, `GET .../lifecycle/diff`
- **CLI / local collector:**
  ```bash
  node scripts/lifecycle-collector.mjs --dir . --source claude-code --trigger manual --dry-run
  ```
