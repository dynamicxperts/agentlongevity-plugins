# AgentLongevity for Claude.ai / Desktop / Cowork

Remote Streamable HTTP MCP Connector targeting the **directory-safe** endpoint:

- **Endpoint:** `https://agentlongevity.com/api/agent-longevity/mcp/directory`
- **Auth:** `oauth_cimd` (OAuth 2.1 + PKCE + refresh token; no `client_credentials`)
- **UI:** MCP Apps (`io.modelcontextprotocol/ui`, `ui://agentlongevity/checkpoint-viewer`, `text/html;profile=mcp-app`)
- **Safety:** Zero passive chat-history extraction, zero crypto/NFT tools.
- **Lifecycle tools:** Exposes `save_lifecycle_bundle`, `get_lifecycle_bundle`, and `diff_lifecycle_bundle` for explicit, secret-redacted backups of identity files, memory files, skills, skill graphs, hooks, and plugin configs.

See [`SUBMISSION-CHECKLIST.md`](SUBMISSION-CHECKLIST.md) before submitting at `claude.ai/directory/manage`.
