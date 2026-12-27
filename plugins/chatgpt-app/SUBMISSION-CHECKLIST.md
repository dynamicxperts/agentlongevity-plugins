# ChatGPT App Directory — Submission Checklist

Target endpoint: `https://agentlongevity.com/api/agent-longevity/mcp/directory` (directory-safe profile).

## Hard Exclusions (Policy Compliance)
- [x] **No Custom GPT Actions** (retired Dec 11, 2026; migration drops OpenAPI Actions completely)
- [x] **No crypto / NFT checkout or minting tools** in the directory profile
- [x] **No pricing plans or upsell copy** inside the app UI or tool descriptions
- [x] **No prompt-steering or promotional adjectives** in MCP tool descriptions (guidance lives in `skills/agentlongevity/SKILL.md`)

## Backend Prerequisites (Phase 1 — Required Before Submission)
- [ ] Real **OAuth 2.1 + PKCE (`S256`) + OIDC** authorization server live
- [ ] `/.well-known/oauth-protected-resource/api/agent-longevity/mcp/directory` (RFC 9728) live
- [ ] **OAuth `state` column/storage supports `>500` characters** — ChatGPT sends a base64 JSON `state` parameter exceeding 400–500 chars; using `VARCHAR(255)` silently breaks OAuth callbacks during review! Use `TEXT` / unbounded storage.
- [ ] Whitelist both redirect URIs:
  - `https://platform.openai.com/apps-manage/oauth`
  - `https://chatgpt.com/connector_platform_oauth_redirect`
- [ ] Serve **`/.well-known/openai-apps-challenge`** as plain text (`text/plain`), **exempt from mTLS / auth / redirects**
- [ ] All tools expose accurate `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` annotations and valid dereferenced JSON schemas (zero dangling `$ref`s)
- [ ] `notifications/initialized` returns `202` empty body; `GET` returns SSE or `405`

## Submission Assets (at `platform.openai.com`)
- [ ] Organization identity verification completed
- [ ] App package ZIP (`mcp.json` + `widget/checkpoint-viewer.html`) uploaded
- [ ] **64×64 PNG icon** (clean, high-contrast, no text overlays)
- [ ] **1–3 minute demo video** showing OAuth connect, saving a checkpoint, viewing the timeline widget, and verifying a seal
- [ ] Published **Privacy Policy** & **Terms of Service** URLs (`https://agentlongevity.com/privacy`, `/terms`)
- [ ] **MFA-free reviewer test account** pre-seeded with sample checkpoints & a verified seal (no payment wall blocking review!)
- [ ] Widget CSP verified inside double-sandboxed iframe (`default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none';`)
