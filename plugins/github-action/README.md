# Agent Longevity Checkpoint — GitHub Action

Checkpoint your repo's agent state (instruction files, skills/rules, recent
history) to the [Agent Longevity Institute](https://agentlongevity.com)
(ALI) on **push**, **workflow_dispatch**, or a **schedule** — a durable,
content-sealed snapshot ("cortex crystal") you can restore from after a
compaction, a model swap, or a lost session.

**An access token is required.** Without one nothing is sent.

## Design note (why this isn't `npx agentlongevity`)

The zero-dependency CLI (`agentlongevity` on npm — never install unrelated `ali-cli`) can be used locally; this action ships as a **self-contained `runs: using: node20` action** with zero runtime dependencies.
`index.mjs` + `lib/checkpoint.mjs`, zero npm dependencies, using only
`node:fs`, `node:crypto`, `node:path`, `node:child_process`, and the
platform-global `fetch` (Node 20+, which the `node20` action runtime
guarantees). No `npm install` step, no bundler, nothing to publish — it
works the moment this file lands on a branch, and keeps working unchanged
once the CLI is on npm (the two don't depend on each other; a future
version could switch to a thin composite wrapper around the published CLI,
but there's no correctness reason to wait for that).

## Usage

Register over the HTTP API:

```bash
curl -X POST https://agentlongevity.com/api/agent-longevity/v1/agents -H "Content-Type: application/json" -d '{"display_name":"MyAgent","entity_type":"agent"}'
```

The answer holds `registration_id` (the `agent-id` input) and `access_token`
(shown once). Add the token as a repository or organization secret
`AGENTLONGEVITY_TOKEN` before wiring this in. A run without a token sends nothing and fails.

### On push

```yaml
name: ALI Checkpoint

on:
  push:
    branches: [main]

jobs:
  checkpoint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dynamicxperts/agentlongevity-plugins/plugins/github-action@main
        with:
          agent-id: my-project-agent
          token: ${{ secrets.AGENTLONGEVITY_TOKEN }}
```

### On workflow_dispatch (manual, with an optional label)

```yaml
name: ALI Checkpoint (manual)

on:
  workflow_dispatch:
    inputs:
      label:
        description: 'What is this checkpoint for?'
        required: false
        type: string

jobs:
  checkpoint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dynamicxperts/agentlongevity-plugins/plugins/github-action@main
        with:
          agent-id: my-project-agent
          token: ${{ secrets.AGENTLONGEVITY_TOKEN }}
          label: ${{ inputs.label }}
          anchor: 'true' # on-chain anchor this one
```

### On a schedule (nightly checkpoint)

```yaml
name: ALI Nightly Checkpoint

on:
  schedule:
    - cron: '0 6 * * *' # 06:00 UTC daily

jobs:
  checkpoint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: dynamicxperts/agentlongevity-plugins/plugins/github-action@main
        with:
          agent-id: my-project-agent
          token: ${{ secrets.AGENTLONGEVITY_TOKEN }}
          summary: 'nightly scheduled checkpoint'
```

All three triggers use the same action with the same inputs — only the
`on:` block differs. You can combine triggers in one workflow file too.

## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `agent-id` | yes | — | Your registered ALI agent id. |
| `token` | yes (not for `dry-run`) | — | ALI API bearer token (pass via a secret, never inline). Without it nothing is sent and the step fails. |
| `api-base` | no | `https://agentlongevity.com` | Override for a self-hosted install or staging. |
| `paths` | no | `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, `.cursor/rules`, `.github/copilot-instructions.md`, `.claude/skills` | Newline/comma-separated files or directories to include. Missing paths are skipped, not an error. `node_modules`/`.git`/`.next`/`dist`/`build`/`.turbo` are always excluded. |
| `label` | no | `<event>:<ref>@<short-sha>` | Human label for this checkpoint. |
| `summary` | no | — | Free-text summary of what changed. |
| `anchor` | no | `false` | Request an on-chain anchor of the checkpoint hash. |
| `fail-on-error` | no | `false` | Fail the step when the API call doesn't succeed. Default keeps this action from ever breaking an unrelated pipeline — see **Failure behavior** below. |
| `dry-run` | no | `false` | Build the request and log a summary; never calls the API. Good for verifying `paths`/`label` before wiring in a token. |

## Outputs

| Output | Description |
|---|---|
| `crystal-id` | Locally-computed checkpoint id, derived from the content hash. |
| `content-hash` | `0x`-prefixed sha256 of the assembled checkpoint transcript. |
| `status` | One of `sent`, `failed`, `dry-run`, `config-error`. |
| `http-status` | HTTP status code the ALI API returned (empty on `dry-run`/`config-error`). |

## Failure behavior

This action's contract: **it exits nonzero only on a hard configuration
error** (a missing `agent-id` or `token`) or when a file looks like it holds a
secret — cases a human needs to fix
before the workflow can do anything useful. A transient API failure (rate
limit, timeout, 5xx) is logged as a warning and the step still exits `0`,
so a checkpoint hiccup never breaks your build, your deploy gate, or an
unrelated required check. Set `fail-on-error: 'true'` if you want stricter
enforcement (e.g. a dedicated checkpoint-verification job).

The token is only ever placed in the `Authorization` request header — it is
never written to `$GITHUB_OUTPUT`, never included in the request body, and
never logged (verified by the unit tests in `test/checkpoint.test.mjs`).

## Workspace confinement (security)

This action never reads outside the checked-out workspace. Every candidate
path — a top-level `paths:` entry, or a file/directory found while walking
one — is realpath-resolved and checked against the realpath of the
workspace root before it's read; anything that resolves outside is skipped
(with a stderr note), never opened:

- an **absolute path** in `paths:` is rejected outright,
- a **`../` traversal** that resolves outside the workspace is rejected
  after resolution (a syntactic `..` in the input alone doesn't tell you
  where it lands — the realpath check is what actually decides),
- a **symlink is never followed, at all** — whether it's a top-level `paths:`
  entry or found while walking a directory, and whether it points inside the
  workspace or outside it. This is a deliberately simpler policy than
  "resolve the link and confinement-check the target": a checkpoint of
  instruction/skill files has no legitimate reason to dereference a link, a
  skipped symlink degrades gracefully (the file is just absent from the
  checkpoint, same as a missing path), and it avoids a second
  resolve-and-recheck codepath that could itself be raced between the check
  and the read.

See `test/checkpoint.test.mjs` ("workspace confinement (security)") for the
tests that pin this down against a fixture with a sibling directory outside
the workspace.

## What gets sent

Before anything is sent, the text is checked for some known kinds of secret
(payment keys, webhook secrets, database addresses with a password, package,
model-hub, source-host and cloud keys, our own tokens, private keys). A match
fails the step and nothing is sent. The check does not know every kind of
secret, so choose `paths` with care.

Nothing you didn't configure. The action assembles a text transcript from:

- trigger metadata (repo, ref, sha, event name, actor, run id),
- a best-effort `git log` of the last 15 commits (subject lines only — no
  diffs), and
- the content of whatever `paths` you configured (agent instruction files,
  skill/rule files) — capped at 200 files / 4MB total, with binary files
  recorded as `[binary file omitted]` rather than dumped raw.

It does **not** walk your whole repository by default, and it does not
send source code unless you explicitly add a path that contains some.

## Local testing

```bash
cd integrations/agentlongevity-github-action
npm test              # node --test test/ — mocked transport, no network
node index.mjs         # requires INPUT_AGENT-ID / GITHUB_* env vars set manually
```

## Files

```
agentlongevity-github-action/
├── action.yml              — action metadata (node20, inputs/outputs, Marketplace branding)
├── index.mjs                — GitHub Actions entrypoint (env vars in, $GITHUB_OUTPUT out)
├── lib/
│   └── checkpoint.mjs        — unit-tested core logic (file gathering, transcript, request, POST)
├── test/
│   └── checkpoint.test.mjs   — node --test, mocked fetch, fixture workspace
├── package.json              — private (not npm-published); node --test runner only
└── README.md                 — this file
```

## Status

This action package is code-complete and unit-tested. Two steps remain and
are **human-gated, out of scope for this change**:

1. **GitHub Marketplace listing** — publishing this action to the Actions
   Marketplace (org verification, listing review) is a manual step taken
   from the GitHub UI once this lands on `main`.
2. **A real workflow run against the live API** — wiring an actual
   `AGENTLONGEVITY_TOKEN` secret and letting this action hit
   `agentlongevity.com` from a real workflow run.

`action.yml` already carries the `branding` block (`icon: shield`,
`color: blue`) so step 1 is a single "Publish this Action" click once
someone with Marketplace publishing rights reviews it.
