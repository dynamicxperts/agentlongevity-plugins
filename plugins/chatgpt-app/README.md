# AgentLongevity for ChatGPT (OpenAI Apps SDK)

OpenAI Apps SDK package targeting the **directory-safe** Remote Streamable HTTP endpoint:

- **Endpoint:** `https://agentlongevity.com/api/agent-longevity/mcp/directory`
- **Widget:** `widget/checkpoint-viewer.html` (`text/html+skybridge`, CSP-safe, self-contained HTML/JS using `window.openai`)
- **Explicit exclusions:** No Custom GPT Actions (retired Dec 11, 2026), no crypto/NFT checkout, and no pricing plans inside the app.
- **Lifecycle tools:** Supports `save_lifecycle_bundle`, `get_lifecycle_bundle`, and `diff_lifecycle_bundle` for backing up and diffing identity files, memory files, skills, skill graphs, hooks, and secret-redacted plugin configurations.

See [`SUBMISSION-CHECKLIST.md`](SUBMISSION-CHECKLIST.md) for all OpenAI review requirements.
