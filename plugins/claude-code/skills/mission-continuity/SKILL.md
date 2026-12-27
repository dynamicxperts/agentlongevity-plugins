---
name: mission-continuity
description: Multi-session Mission Thread continuity with local privacy/secret gating, S3* handover completeness auditing, and automatic GLOVE restore verification on SessionStart.
---

# /agentlongevity mission-continuity

Preserves structured multi-session work across compactions, 25-turn handovers, and multiple developer machines without Turn-1 context bloat, with a local check for known kinds of secrets.

## Guarantees

1. **Native Plugin v2 Mission Thread Hooks (`cli/lib/timeline/mission-thread.mjs` via `ali-hook.sh`):**
   - Captures `UserPromptSubmit` sticky corrections, `PostToolUse` edited files & command outcomes, and `PreCompact` / `Stop` monotonic folds strictly inside `<ALI_STATE_DIR>/missions/<mission_id>/` (mode `0600`, zero network, zero credentials).
   - Surfaces GLOVE-verified Mission Continuity on `SessionStart` (`startup`/`resume`/`compact`), stripping stale branch/HEAD claims against live `.git/HEAD` while staying `< 3 KB`.
2. **Fail-Closed Local Privacy Gate (`save-context.sh` / `restore-context.sh`):**
   - Scans the entire transcript on disk before distillation (no 16 KB truncation bypass, no `ARG_MAX` failure, fail-closed on scanner error) and gates `POST /restore` before transmitting any local crystal text.
   - Blocks remote upload whenever no agent id or API key is set, gitleaks is missing, `AGENTLONGEVITY_LOCAL_ONLY=1`, sensitive ontology markers (`legal_matter`, `attorney_privileged`, `family_office`, `fo_document`, `fo_ledger`, `client_confidential`), or detected secrets (regex + pinned `gitleaks`) match (`0` bytes sent).
3. **Automatic GLOVE Verification & Zero-Delay Safety Contract:**
   - Calls `POST /api/agent-longevity/v1/agents/{id}/restore` (when privacy-gated clean) with the live branch and HEAD, strips stale claims, preserves the Anti-Cutoff verification rule, and exits `0` cleanly when offline.
