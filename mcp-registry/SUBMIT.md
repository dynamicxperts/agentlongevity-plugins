# Official MCP Registry — Submission Guide (`com.agentlongevity/mcp`)

> **HOLD — Publish after Phase 1 OAuth 2.1 + sandbox tier are live.**
> Run `mcp-publisher publish` only once Phase 1 OAuth 2.1 (PKCE + RFC 9728 + CIMD/DCR), Streamable HTTP spec compliance (`202` on `notifications/initialized`, `405`/SSE on `GET`), and the sandbox/free-checkpoint tier are deployed live on `https://agentlongevity.com`.

## Manifest Facts

| Field | Value |
| :--- | :--- |
| Schema | `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json` |
| Server Name | `com.agentlongevity/mcp` |
| Repository | `https://github.com/dynamicxperts/agentlongevity-plugins` |
| Remote Transport | `streamable-http` |
| Remote URL | `https://agentlongevity.com/api/agent-longevity/mcp` |
| Verification Domain | `agentlongevity.com` (reverse-DNS `com.agentlongevity`) |

## Pre-Publish Checklist

- [ ] Phase 1 OAuth 2.1 + PKCE + RFC 9728 (`/.well-known/oauth-protected-resource/api/agent-longevity/mcp`) + CIMD/DCR deployed live
- [ ] Bounded sandbox/free checkpoint tier (or live payment rail) deployed so new users do not dead-end on first save
- [ ] `POST /api/agent-longevity/mcp` returns valid `initialize` and `tools/list` with accurate `readOnlyHint`/`destructiveHint` annotations
- [ ] `GET /api/agent-longevity/mcp` returns SSE or `405` (not `200 JSON`), and `notifications/initialized` returns `202` with empty body
- [ ] `https://agentlongevity.com/.well-known/mcp.json`, `agent-card.json`, and `openapi.json` return HTTP 200
- [ ] DNS TXT Ed25519 verification record published on `agentlongevity.com`

## DNS Proof (Ed25519 on `agentlongevity.com`)

```bash
# Generate an Ed25519 keypair locally — NEVER commit key.pem!
openssl genpkey -algorithm Ed25519 -out key.pem
PUBLIC_KEY="$(openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | base64)"
echo "agentlongevity.com. IN TXT \"v=MCPv1; k=ed25519; p=${PUBLIC_KEY}\""
```

After DNS propagates, verify:

```bash
dig TXT agentlongevity.com +short | grep MCPv1
```

## Publish Command (once Phase 1 is live)

```bash
# Install mcp-publisher (macOS Homebrew)
brew install mcp-publisher

# Authenticate with domain proof
mcp-publisher login dns --domain agentlongevity.com --private-key "$(openssl pkey -in key.pem -outform DER | tail -c 32 | xxd -p -c 64)"

# Validate without publishing
mcp-publisher publish --dry-run mcp-registry/server.json

# Publish to registry.modelcontextprotocol.io
mcp-publisher publish mcp-registry/server.json
```

Publishing once to `registry.modelcontextprotocol.io` automatically feeds downstream aggregators including Glama, PulseMCP, and the VS Code / GitHub MCP Registry.

## Additional Directories

- **Glama:** `https://glama.ai/mcp/servers` → submit `https://agentlongevity.com/api/agent-longevity/mcp` (repo `https://github.com/dynamicxperts/agentlongevity-plugins`)
- **mcp.so:** `https://mcp.so` → submit remote Streamable HTTP URL + link to `https://github.com/dynamicxperts/agentlongevity-plugins`
- **Smithery:** verify current submission flow (do not use deprecated proxy URLs)
