# Agent Longevity memory provider

A first-party memory provider that gives an agent **off-box, content-sealed,
per-item-versioned custody** of its own memory. Drops into
`$HERMES_HOME/plugins/agentlongevity/` and activates via the `memory.provider`
config key.

```bash
pip install 'agentlongevity>=0.2.0'
./install.sh
export AGENTLONGEVITY_AGENT=<your registration id>
export AGENTLONGEVITY_TOKEN=<your access token>
# then set  memory.provider = agentlongevity
```

## What this adds that the host does not already have

The host runtime already has real local snapshotting: `backup` zips the whole
agent home with WAL-safe SQLite copies, `import` restores it, the curator takes
pre-run snapshots of the skills tree, and checkpoints are git-backed. **Any claim
that it "has no backup" is false** and collapses the moment somebody runs the
command.

What it does not have is **custody**:

| The host has | The host lacks |
|---|---|
| Local snapshotting | Off-box durability — every artifact is a file on the same disk as the agent, so the failure that actually ends an agent takes the backups with it |
| Integrity checks (is the DB corrupt?) | A seal you can independently re-verify, per item |
| Skill tarballs, project git history | Per-item version history for the agent's own memory; rollback is all-or-nothing |
| A zip of its own layout | Portability — `import` only overlays onto another install of the same runtime |

So this provider is **not a replacement** for local memory. `backup_paths()`
hands the local mirror back to `hermes backup`, so turning it on strictly adds a
layer instead of moving one.

## The hook that matters most

`on_pre_compress` fires immediately before context compression discards messages.
That is the precise moment an agent loses its own history, and it is
unrecoverable afterwards. This provider seals those messages first, then returns
a note so the compressed summary can still record that the detail exists and is
restorable.

If the write could not be queued, the provider returns **nothing** rather than
that note — telling a compressor "preserved, summarize freely" when nothing was
preserved would destroy the detail on our advice.

## What gets preserved

| Trigger | Label |
|---------|-------|
| every completed turn | `turn:<session>` |
| just before context compression | `pre-compress:<session>` |
| session end | `session:<session>` |
| a subagent returning to its parent | `delegation:<child session>` |
| the agent calling `preserve_memory` | `explicit:<label>` |

## Tools the agent gets

- **`preserve_memory`** — preserve something deliberately, before anything
  irreversible.
- **`recall_preserved`** — search preserved memory.
- **`preservation_status`** — how much was *actually* preserved, including
  anything dropped or failed. This is the honesty surface: ask it rather than
  assuming.

## Behaviour worth knowing

- **Writes never block a turn.** The ABC requires `sync_turn` to be
  non-blocking and a durable off-box write is a network call, so writes go
  through a bounded background queue. When the queue is full a write is **dropped
  and counted** — never silently forgotten, and never reported as preserved.
- **Recall is keyword overlap, not semantic search.** The host calls
  `prefetch(query: str)` with raw text and supplies no embedding, so there is no
  vector to rank against. (Contrast the CrewAI backend in the same client, where
  the record carries its own embedding and ranking is true cosine similarity.)
- **Non-primary contexts never write.** `cron`, `subagent`, and `flush` contexts
  run read-only, because the host warns that writing from them corrupts the
  user's representation.
- **`shutdown()` drains with a timeout.** An exiting agent must not hang on our
  network, but must not routinely lose the last few turns either.

## Environment

| Variable | Default | Purpose |
|----------|---------|---------|
| `AGENTLONGEVITY_AGENT` | — | Registration id memory is filed under. **Required**; without it the provider reports itself unavailable rather than guessing an identity. |
| `AGENTLONGEVITY_TOKEN` | — | Per-agent bearer token |
| `AGENTLONGEVITY_BASE` | `https://agentlongevity.com` | API base URL |
| `AGENTLONGEVITY_QUEUE_SIZE` | `256` | Pending writes held before dropping |
| `AGENTLONGEVITY_DRAIN_TIMEOUT` | `10` | Seconds to drain on shutdown |
| `AGENTLONGEVITY_RECALL_SCAN` | `50` | Recent crystals a recall may examine |

`agent_id` and the token can also live in
`$HERMES_HOME/agentlongevity/config.json` (written `0600`, since that directory
is zipped into every backup).

## Contract provenance

Every interface detail was read from the live implementation, not recalled:

- `agent/memory_provider.py` — the `MemoryProvider` ABC. Abstract members are
  `name`, `is_available()`, `initialize()`, `get_tool_schemas()`; everything else
  is an opt-in hook with a default.
- `plugins/memory/__init__.py` — a user-installed provider lives at
  `$HERMES_HOME/plugins/<name>/`, its `__init__.py` source must mention
  `MemoryProvider` (a text scan gates discovery *before* any import), and the
  loader instantiates a top-level subclass.
- `plugins/memory/hindsight/plugin.yaml` — the manifest shape mirrored here.

## Tests

```bash
python3 -m pytest tests/ -v
```

No network and no host install required. The suite pins the hook signatures the
host calls, the pre-compression safety net, drop-and-count behaviour, the
non-primary-context rule, and deterministic message rendering (the crystal id is
derived from the transcript hash, so unstable rendering would seal the same
conversation to a different id every time).
