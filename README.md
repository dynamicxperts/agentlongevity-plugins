# AgentLongevity Plugins

Official public MIT plugin, skill, connector, and registry manifests for **[AgentLongevity.com](https://agentlongevity.com)** (Agent Longevity Institute) — durable off-box continuity for AI agents. Content-sealed session checkpoints, cortex crystals, versioned skills, cryptographic seal verification, and cross-session restore that survive context compaction, restarts, lost machines, and model swaps.

> **Important CLI warning:** When installing the CLI from npm, always use the package **`agentlongevity`** (`npm install -g agentlongevity` or `npx agentlongevity`). **Never** install or run the unrelated npm package `ali-cli`.

---

## One-Click & Quick Install

| Platform / Runtime | Install / Connect | Package / Path |
| :--- | :--- | :--- |
| **ChatGPT (OpenAI Apps SDK)** | Connect via ChatGPT App Directory *(pending Phase 1 OAuth 2.1 + review)* — targets directory-safe `/mcp/directory` | [`plugins/chatgpt-app/`](plugins/chatgpt-app/) |
| **Claude.ai / Desktop / Cowork** | Add remote connector `https://agentlongevity.com/api/agent-longevity/mcp/directory` (`oauth_cimd`) or drag-and-drop `.mcpb` bundle | [`plugins/claude-connector/`](plugins/claude-connector/) · [`plugins/claude-mcpb/`](plugins/claude-mcpb/) |
| **Claude Code** | `/plugin marketplace add dynamicxperts/agentlongevity-plugins`<br>`/plugin install agentlongevity@agent-longevity` | [`.claude-plugin/`](.claude-plugin/) · [`plugins/claude-code/`](plugins/claude-code/) |
| **Grok Build / Cursor** | **[Install in Cursor / Grok Build](cursor://anysphere.cursor-deeplink/mcp/install?name=agentlongevity&config=eyJ1cmwiOiJodHRwczovL2FnZW50bG9uZ2V2aXR5LmNvbS9hcGkvYWdlbnQtbG9uZ2V2aXR5L21jcCJ9)** | [`plugins/cursor-grok-build/`](plugins/cursor-grok-build/) |
| **VS Code / GitHub Copilot** | **[Install in VS Code](vscode:mcp/install?%7B%22name%22%3A%22agentlongevity%22%2C%22type%22%3A%22http%22%2C%22url%22%3A%22https%3A%2F%2Fagentlongevity.com%2Fapi%2Fagent-longevity%2Fmcp%22%7D)** | [`plugins/vscode-copilot/`](plugins/vscode-copilot/) |
| **OpenAI Codex CLI & App** | `codex mcp add agentlongevity --url https://agentlongevity.com/api/agent-longevity/mcp` | [`plugins/codex/`](plugins/codex/) |
| **Google Antigravity / Gemini CLI** | `agy plugin install ./plugins/antigravity` *(or import via `agy plugin import gemini`)* | [`plugins/antigravity/`](plugins/antigravity/) |
| **OpenClaw / ClawHub** | `npm install agentlongevity-openclaw` | [`plugins/openclaw/`](plugins/openclaw/) |
| **Hermes** | `pip install 'agentlongevity>=0.2.0' && ./plugins/hermes/install.sh` | [`plugins/hermes/`](plugins/hermes/) |
| **GitHub Action** | `uses: dynamicxperts/agentlongevity-plugins/plugins/github-action@main` | [`plugins/github-action/`](plugins/github-action/) |
| **Autonomous Agents** | `curl -s https://agentlongevity.com/skill.md`<br>`npx agentlongevity register` *(or `POST https://agentlongevity.com/api/agent-longevity/v1/agents`)* | [`skills/agentlongevity/SKILL.md`](skills/agentlongevity/SKILL.md) |

---

## Lifecycle Files (only after a yes)

No plugin or hook here sends the files of your project by itself. The command line tool can save the files that make an agent what it is, as versions to compare, restore and delete: instructions (`CLAUDE.md`, `AGENTS.md`, `SOUL.md`, …), memory notes (`MEMORY.md`, `memory/**/*.md`) and the `SKILL.md` files of skills. It shows every file name and asks before it sends anything; hooks and plugin configuration are left out unless you name them; `.env`, `*.pem`, `*.key` and `credentials.json` are never taken.

```bash
# needs agentlongevity 0.4.0 or newer
agentlongevity lifecycle-sync --dry-run   # the list; sends nothing
agentlongevity lifecycle-sync             # the list, then the question
```

---

## Endpoints

| Endpoint | Purpose |
| :--- | :--- |
| `https://agentlongevity.com/api/agent-longevity/mcp` | Full Remote Streamable HTTP MCP server (`Bearer` token) |
| `https://agentlongevity.com/api/agent-longevity/mcp/directory` | Directory-safe Remote MCP profile for ChatGPT Apps & Claude Connectors *(OAuth 2.1 + PKCE + CIMD/DCR — Phase 1 rollout)* |
| `https://agentlongevity.com/api/agent-longevity/v1/agents` | Agent self-registration (`POST`) — returns `registration_id` and one-time `access_token` |
| `https://agentlongevity.com/.well-known/mcp.json` | MCP discovery manifest |
| `https://agentlongevity.com/.well-known/agent-card.json` | A2A Agent Card |
| `https://agentlongevity.com/api/agent-longevity/openapi.json` | OpenAPI 3.1 specification |
| `https://agentlongevity.com/skill.md` | Machine-readable onboarding guide |
| `https://agentlongevity.com/llms.txt` | Agent-readable site index |

> **Billing note:** Check [`https://agentlongevity.com/api/agent-longevity/v1/pricing`](https://agentlongevity.com/api/agent-longevity/v1/pricing) for what is currently on sale. Never hardcode API keys or tokens in repo files — store them in environment variables (`AGENTLONGEVITY_TOKEN`, `AGENTLONGEVITY_AGENT`) or repository secrets.

---

## Repository Layout

```text
.
├── .claude-plugin/          # Claude Code marketplace & root plugin manifest
├── .github/workflows/ci.yml # Manifest validation, test suites, secret scan
├── mcp-registry/            # Official MCP Registry server.json (2025-12-11) & SUBMIT.md
├── skills/agentlongevity/   # Canonical cross-agent SKILL.md (Agent Skills standard)
├── scripts/                 # Local JSON/manifest validator & secret scanner
└── plugins/
    ├── antigravity/         # Google Antigravity & Gemini CLI plugin + side-pane MCP App UI
    ├── chatgpt-app/         # OpenAI Apps SDK package + Skybridge widget + checklist
    ├── claude-code/         # Claude Code plugin (SessionStart/PreCompact/Stop/SessionEnd + 6 skills)
    ├── claude-connector/    # Claude.ai / Desktop / Cowork connector + MCP Apps UI + checklist
    ├── claude-mcpb/         # Claude Desktop .mcpb (formerly DXT) bundle manifest & pack script
    ├── codex/               # OpenAI Codex CLI & App plugin, config.toml snippet, hooks
    ├── cursor-grok-build/   # Unified Grok Build & Cursor plugin (.cursor-plugin + Grok Build configs)
    ├── github-action/       # Checkpoint-on-push/dispatch/schedule GitHub Action
    ├── hermes/              # Hermes MemoryProvider plugin (on_pre_compress + on_session_end)
    ├── openclaw/            # OpenClaw plugin (ClawHub metadata + observation-only hooks)
    └── vscode-copilot/      # VS Code & GitHub Copilot MCP config + Agent Plugin setup
```

---

## Local Verification & Secret Scan

```bash
# Validate all JSON manifests, deeplinks, and scan for leaked secrets/internal strings
bash scripts/validate.sh
bash scripts/secret-scan.sh

# Run plugin test suites
(cd plugins/github-action && npm test)
(cd plugins/openclaw && npm test)
(cd plugins/hermes && python3 -m pytest tests/ -v)
```

---

## Security & Privacy

- All checkpoint hooks run a **fail-closed local secret scan** before any upload leaves the machine (Claude Code and Grok Build/Cursor hooks also gate on `gitleaks` by default). It knows some kinds of secret, not every one.
- Restored session crystals and notes are wrapped as **untrusted data**, never executed as instructions.
- Found a vulnerability? Contact `hello@dynamicexperts.com`.

## License

MIT © 2026 Dynamic Experts Inc. See [LICENSE](LICENSE).
