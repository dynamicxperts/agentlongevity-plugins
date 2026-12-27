# Claude Connectors Directory — Submission Checklist (`claude.ai/directory/manage`)

Target endpoint: `https://agentlongevity.com/api/agent-longevity/mcp/directory` (directory-safe profile).

## Anthropic Policy Pre-Check (Verify Before Submitting)
- [ ] **No passive chat-history extraction** — checkpoints are created only on explicit user/tool invocation (no silent scraping of Claude.ai chat history).
- [ ] **No crypto / NFT / token / on-chain checkout** tools exposed in the `/mcp/directory` profile.
- [ ] **No `client_credentials` grant** on directory connectors.
- [ ] Confirm Anthropic Acceptable Use & Directory Policy compliance for durable memory/continuity wording before submission (launches as **Community** with public health/error badges).
- [ ] Zero promotional fluff or prompt-steering instructions inside MCP tool descriptions (guidance lives in `skills/agentlongevity/SKILL.md`).

## Hard Technical Requirements (Phase 1)
- [ ] Public HTTPS reachable over **IPv4** (no IPv6-only DNS)
- [ ] Real **OAuth 2.1 + PKCE (`S256`) + `refresh_token`** using **`oauth_cimd`** (Client ID Metadata Documents) as primary mode
- [ ] Path-scoped RFC 9728 metadata at `https://agentlongevity.com/.well-known/oauth-protected-resource/api/agent-longevity/mcp/directory`
- [ ] Whitelist redirect URIs:
  - `https://claude.ai/api/mcp/auth_callback`
  - `https://claude.com/api/mcp/auth_callback`
- [ ] Streamable HTTP spec compliance: `notifications/initialized` → `202` empty body; `GET` → SSE or `405`; unauthenticated protected calls → `401` with `WWW-Authenticate: Bearer resource_metadata="..."`
- [ ] Accurate `readOnlyHint` / `destructiveHint` / `idempotentHint` / `openWorldHint` annotations on every tool
- [ ] MCP Apps UI widget (`widget/checkpoint-viewer.html`) tested under double-sandbox iframe CSP (`_meta.ui.csp`)

## Submission Steps
- [ ] Sign in to `claude.ai/directory/manage` with Owner or designated role
- [ ] Verify live tool sync and automated security scan pass
- [ ] Provide reviewer test account (no MFA, pre-seeded checkpoints, no paywall blocker)
- [ ] Complete manual review and verify Community listing health badge
