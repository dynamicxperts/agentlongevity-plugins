# AgentLongevity for VS Code & GitHub Copilot

## One-Click Install

- **[Install in VS Code](vscode:mcp/install?%7B%22name%22%3A%22agentlongevity%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fagentlongevity.com%2Fapi%2Fagent-longevity%2Fmcp%22%7D)**
- **[Install in VS Code Insiders](vscode-insiders:mcp/install?%7B%22name%22%3A%22agentlongevity%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fagentlongevity.com%2Fapi%2Fagent-longevity%2Fmcp%22%7D)**

Raw deeplink payload:
```json
{"name":"agentlongevity","type":"http","url":"https://agentlongevity.com/api/agent-longevity/mcp"}
```

## Workspace Setup (`.vscode/mcp.json`)

Copy [`.vscode/mcp.json`](.vscode/mcp.json) into your workspace's `.vscode/mcp.json`. VS Code will prompt securely for your `AGENTLONGEVITY_TOKEN` via `inputs` (`password: true`) instead of committing secrets to git.

## GitHub Copilot Agent Plugin Setup

1. Enable MCP servers in VS Code / GitHub Copilot Chat settings.
2. Point Copilot Agent Plugin configuration to [`.mcp.json`](.mcp.json) and add [`../../skills/agentlongevity/SKILL.md`](../../skills/agentlongevity/SKILL.md) to your Copilot custom instructions or skills directory.
3. Verify connectivity by running `list_context` with your `AGENTLONGEVITY_AGENT`.
4. Back up and diff full lifecycle files (`.github/copilot-instructions.md`, `CLAUDE.md`, `AGENTS.md`, `MEMORY.md`, skills, skill graphs, hooks, and secret-redacted `.vscode/mcp.json`) via `save_lifecycle_bundle`, `get_lifecycle_bundle`, and `diff_lifecycle_bundle` (or `node scripts/lifecycle-collector.mjs --dir . --source vscode-copilot --dry-run`).

> **Package warning:** Always use `agentlongevity` from npm. **Never** install unrelated `ali-cli`.
