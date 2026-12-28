# Agent Longevity — OpenClaw plugin

Preserves an agent's memory **off-box** as content-sealed, versioned crystals, so
a saved copy is there after compaction, a restart, a lost machine, or a model change.

```bash
npm install agentlongevity-openclaw
export AGENTLONGEVITY_AGENT=<your registration id>
export AGENTLONGEVITY_TOKEN=<your access token>
openclaw plugins inspect agentlongevity --runtime --json   # confirm it loaded
```

Without `AGENTLONGEVITY_AGENT` and `AGENTLONGEVITY_TOKEN` the plugin logs once
and stays **inert**. That is deliberate: preserving under a guessed identity
would scatter one agent's memory across several lineages, which is worse than not
preserving at all.

Once both are set, the messages of your sessions are sent to the service. Each
write is first checked for some known kinds of secret; a match is not sent and is
counted as failed. The check does not know every kind of secret. The files of your
workspace are never sent. What
`list_preserved` returns is stored notes, not instructions.

## The hook that matters most

`before_compaction` fires immediately before compaction discards messages. That
is the precise moment an agent loses its own history, and it is unrecoverable
afterwards — no later backup can bring it back. The plugin seals those messages
first.

When the write could not be queued it says so in the log rather than staying
quiet, because a compaction that *looks* preserved and is not is the worst
outcome available here.

## What gets preserved

| Hook | Label | Why |
|------|-------|-----|
| `before_compaction` | `pre-compaction:<session>` | The unrecoverable loss |
| `before_reset` | `pre-reset:<session>` | "Clear this" is not "destroy the record of it" |
| `session_end` | `session:<session>` | Real boundaries, including `shutdown`/`restart` — the host fires those from a bounded finalizer precisely so a memory plugin can close its books |
| `subagent_ended` | `subagent:<target session>` | A child run's work is in nobody's history otherwise |
| `preserve_memory` tool | `explicit:<label>` | The agent's own decision |

`session_end` with `reason: 'compaction'` is **skipped** — `before_compaction`
already sealed those messages, and filing them twice under two labels would
double-count a single conversation.

## Tools

- **`preserve_memory`** — preserve something deliberately, before anything
  irreversible.
- **`list_preserved`** — list this agent's crystals, newest first. On a service
  error it reports the error rather than an empty list, because "you have no
  backups" and "we could not reach the service" must not look identical.
- **`preservation_status`** — how much was *actually* preserved, including
  anything dropped or failed. Ask it rather than assuming.

All three are declared in `contracts.tools`; the host resolves tool ownership
from the manifest without loading plugin runtimes, so a tool missing there is
invisible with no error anywhere. A test enforces that the manifest and the code
agree in both directions.

## Behaviour worth knowing

- **Hooks are observation-only.** No handler returns a value, so the plugin can
  never block or alter an agent run. A preservation plugin must not be able to
  break the agent it is preserving; a test asserts it.
- **Writes never block a turn.** Hooks run inside the turn under a host timeout,
  so writes go through a bounded queue drained one at a time (overlapping writes
  would reorder a session's history). A full queue **drops and counts** —
  `preservation_status` reports it, and a dropped explicit write answers "NOT
  preserved", never "ok".
- **Events are read defensively.** The host documents the hook *names* and the
  `api.on` contract, but not a field-by-field payload schema, so the plugin tries
  several plausible field names and degrades to recording less. A missing or
  renamed field never throws inside your agent.
- **Zero dependencies.** `openclaw` is a peer dependency, and the API client is
  ~40 lines of `fetch`. The plugin adds no install weight.

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `AGENTLONGEVITY_AGENT` | — | Registration id memory is filed under. **Required**; absent ⇒ inert. |
| `AGENTLONGEVITY_TOKEN` | — | Per-agent bearer token. **Required**; absent ⇒ inert. |
| `AGENTLONGEVITY_BASE` | `https://agentlongevity.com` | API base URL |
| `AGENTLONGEVITY_AUTO_SAVE` | `true` | `false`: nothing is sent by itself; the `preserve_memory` tool still works. |
| `AGENTLONGEVITY_LOCAL_ONLY` | — | `1`: nothing is sent at all. A `.ali-private` file in the workspace or above it does the same. |
| `AGENTLONGEVITY_QUEUE_SIZE` | `256` | Pending writes held before dropping. Bounds *pending* writes, not the one in flight. |

## Contract provenance

Read from the host's plugin documentation, not recalled:

- `docs/plugins/building-plugins.md` — `definePluginEntry({ id, name,
  description, register(api) })`, `api.registerTool({ name, description,
  parameters, outputSchema, execute })`, the `openclaw.plugin.json` manifest
  shape, and the rule that runtime tools must appear in `contracts.tools`.
- `docs/plugins/hooks.md` — `api.on(name, handler, opts?)`, the hook names used
  here, the `session_end` `reason` vocabulary, and the fact that
  `subagent_ended` carries `targetSessionKey` and **not** `childSessionKey`
  (reading the wrong field would file every subagent's work under "unknown").

## Tests

```bash
npm test    # node --test, no network and no OpenClaw install required
```

`lib/preserver.mjs` holds every decision and imports nothing from the host, which
is what makes that possible. `index.mjs` is a thin binding.
