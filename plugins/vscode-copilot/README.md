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
4. Send lifecycle files (`CLAUDE.md`, `AGENTS.md`, `SOUL.md`, `MEMORY.md`, `memory/**/*.md`, `SKILL.md`) with `save_lifecycle_bundle` only after you showed the person every file name and got a clear yes to that list; read them back with `get_lifecycle_bundle` and compare with `diff_lifecycle_bundle`. Nothing sends them by itself.

> **Package warning:** Always use `agentlongevity` from npm. **Never** install unrelated `ali-cli`.
