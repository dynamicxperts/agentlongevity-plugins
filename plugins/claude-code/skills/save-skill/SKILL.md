---
description: Register a versioned SKILL.md as a content-sealed Skill Crystal — locks its content hash for supply-chain integrity (OWASP AST02/AST07), optionally anchored on Base.
---

# /agentlongevity save-skill

> **How the CLI runs.** Every command below goes through the plugin's entry script,
> `bash "${CLAUDE_PLUGIN_ROOT}/scripts/legacy-cli.sh" <command> ...` — never `npx agentlongevity`
> or `agentlongevity` directly. The script checks for the ali service first; where ali may be set
> up it refuses saves and uploads (exit 3). If the script path does not resolve, or the script
> exits non-zero, stop and tell the user what it printed; do not fall back to another command.
>
> **Where the ali service is set up**, `--post` (the upload) is refused; a local-only seal still
> runs.

Register a versioned SKILL.md as a content-sealed Skill Crystal at the Agent Longevity Institute. Use this after authoring or updating a skill to lock its content hash, establish supply-chain integrity (OWASP AST02/AST07), and optionally anchor it on Base.

## When to use

- After authoring a new SKILL.md or updating an existing one — seals the exact content at that version
- Before distributing or sharing a skill — creates a tamper-evident fingerprint that recipients can verify
- When compliance requires supply-chain provenance for AI-injected instructions (OWASP AST02: insecure consumption of AI outputs; AST07: prompt injection via skill injection)
- When you want to anchor the skill's content hash on Base (chain 8453) for immutable on-chain attestation

## How to invoke

Say any of:
- `/agentlongevity save-skill`
- "seal this skill crystal"
- "register my skill file"
- "anchor skill to agent longevity"

## Instructions

When this skill is triggered:

1. Identify which SKILL.md to seal. Default to the current working skill file; ask the user if ambiguous.
2. Read the agent_id from `AGENTLONGEVITY_AGENT_ID`. If it is not set, stop and say so. Never guess one from the folder or repository name.
3. Seal it through the entry script (local crystal; add `--post` only when the user asks to upload
   and `AGENTLONGEVITY_TOKEN` is set):

```bash
bash "${CLAUDE_PLUGIN_ROOT}/scripts/legacy-cli.sh" save-skill \
  --file ./skills/my-skill/SKILL.md \
  --agent "$AGENT_ID" \
  --version "1.0.0"
```

   If it exits 3 (ali set up and `--post` given), tell the user the upload is off on this machine.
   Any other failure: stop and report it.
4. Report the Skill Crystal id (`sk_<hash16>`), `content_hash`, and the `SkillsLock` entry to the user.
5. If `--anchor` is passed (or `AGENTLONGEVITY_ANCHOR=true`), the CLI emits a Base-ready anchor payload. Remind the user to submit it to lock provenance on-chain.

## What it returns

```
Skill Crystal: sk_a3f8c9d2e1b74012
Content hash:  0x4f9e2a...c7d1
Version:       1.0.0
Trust tier:    trusted
SkillsLock:
  { "sk_a3f8c9d2e1b74012": { "version": "1.0.0", "content_hash": "0x4f9e2a...c7d1", "trust_tier": "trusted" } }
```

Add the `SkillsLock` entry to your project's `skills.lock.json` so any future restore can be GLOVE-verified before injection.

## CLI reference

```
bash "${CLAUDE_PLUGIN_ROOT}/scripts/legacy-cli.sh" save-skill
  --file <path>          # path to SKILL.md (required if not using --stdin)
  --stdin                # read SKILL.md from stdin
  --agent <id>           # agent id
  --version <semver>     # explicit version; defaults to patch-bump
  --trust-tier <tier>    # untrusted | constrained | trusted | privileged (default: untrusted)
  --anchor               # emit on-chain anchor payload for Base
  --post                 # upload to agentlongevity.com (requires AGENTLONGEVITY_TOKEN; refused where ali is set up)
  --out ~/Documents/...  # local output dir for crystal file
```

## Supply-chain rationale

A SKILL.md is executable: when the Claude Code harness loads it, every instruction becomes an action the agent will take. An unverified or tampered skill file is a prompt injection vector (OWASP AST07). Sealing skills as content-addressed crystals means:

- The `content_hash` can be checked before injection — use `/agentlongevity verify-restore` to compare it with the sealed hash.
- Version bumps are explicit and auditable — no silent drifts.
- On-chain anchors (Base 8453) give external parties a trustless way to verify the skill hasn't changed since it was registered.

Pair `save-skill` with `verify-restore` to close the supply chain loop.
