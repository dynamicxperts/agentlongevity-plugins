# AgentLongevity for Google Antigravity & Gemini CLI

Bundles:
- Remote Streamable HTTP MCP server (`mcp.json`)
- Canonical `SKILL.md` (`skills/agentlongevity/SKILL.md`)
- Side-pane MCP App UI (`widget/checkpoint-viewer.html`) declaring both `io.modelcontextprotocol/ui` and `com.google.antigravity/ui`
- Lifecycle bundle tools (`save_lifecycle_bundle`, `get_lifecycle_bundle`, `diff_lifecycle_bundle`) for all 6 categories (identity, memory, skills, skill graphs, hooks, redacted plugin configs)

## Install with `agy` CLI

```bash
# Install this plugin bundle
agy plugin install ./plugins/antigravity

# Or migrate an existing Gemini CLI extension config
agy plugin import gemini
```

Set your credentials via environment or Antigravity's keychain prompt:

```bash
export AGENTLONGEVITY_AGENT=<registration_id>
export AGENTLONGEVITY_TOKEN=<access_token>
```

> **Package warning:** Always use `agentlongevity` from npm. **Never** install unrelated `ali-cli`.
