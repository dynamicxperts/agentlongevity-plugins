# Agent Longevity — Claude Code Plugin

Zero-action auto-save before compaction + session restore on start. Preserves your agent's identity, memory, and continuity across sessions, compactions, and model swaps.

**An agent id and an access token are required to send or fetch anything.** Without them nothing leaves your machine.

**No hook sends the files of your project** (`CLAUDE.md`, memory notes, skills, settings, …). Only the `sync-lifecycle` skill does: it shows every file name and needs your yes.

Version 2.1.0. The plugin works in one of two modes, chosen automatically on every hook:

| | **ali set up on this machine** | **ali not set up** |
|---|---|---|
| What keeps your history | The `ali` service: every transcript byte-exact on the agent's Session Timeline, under your privacy settings (`ali exclude`, `.ali-private`) | Session crystals (v1 behaviour) |
| Hooks | Thin Session Timeline hooks (below): local only, no network, no token, 150 ms budget | v1: crystal save before compaction, restore on start/resume/compact |
| Transcript upload by the plugin | **Never**, checked by the plugin itself — whatever `agentlongevity` version npm or PATH would give (the published 0.1.0 has no ali check): the v1 hook upload does not run; `scripts/mcp-launch.sh` starts no v1 server binary at all, only a built-in stub with no tools; every v1 skill runs the CLI only through `scripts/legacy-cli.sh`, which refuses save-context, lifecycle-sync and any `--post` (exit 3, pointing to `session_checkpoint`) before any CLI or `npx` runs. "Ali set up" is decided as described below: the hooks ask node when the ali client is installed and otherwise the shell allow-list; `mcp-launch.sh`, `legacy-cli.sh` and `save-context.sh` use the UNION (ali if either says so). The repo's own CLI refuses too (`save_context`, `save-context --post`) | v1 upload, as configured (`capture_mode`) |
| MCP tools | `ali` server: `session_status`, `session_checkpoint`, `session_checkpoints`, `session_history`, `session_fork`, `session_rollback` | The `ali` tools answer `ali_not_set_up`; the v1 `agentlongevity` server works as before |

**"ali set up"** — who decides:
- the hooks (`ali-hook.sh`): node's rule (`cli/lib/timeline/setup.mjs`, `aliSetup().setUp`) when the ali client is installed; without the client, the shell rule (`hooks/ali-signs.sh`); the legacy upload script it may then run (`save-context.sh`) checks again with the union;
- `scripts/mcp-launch.sh`, `scripts/legacy-cli.sh`, `hooks/save-context.sh`: the **union** — ali when the shell rule OR node's rule says so (node is asked whenever `node` and the ali client can be found).

**Node's rule.** ali counts as set up when ANY of these holds:
- `ALI_STATE_DIR` or `ALI_TRANSCRIPTS_DIR` is set to a non-empty value (whether or not that place exists, relative or absolute);
- `HOME` is unset, empty, not an absolute path, has a `.` or `..` component, or is over 900 UTF-16 units (cannot tell, so assume ali);
- `~/.config/ali`, `~/Library/LaunchAgents/com.agentlongevity.ali.plist` or `~/.config/systemd/user/ali.service` is there in any form — a directory, a file, a symlink, a **dangling** symlink — on either platform;
- or one of those three cannot be checked: any `lstat` error other than ENOENT / ENOTDIR (EACCES on a folder on the way, ELOOP, ENAMETOOLONG…).

**The shell rule is a positive allow-list for "not set up"** (it is a superset of node's: whenever node says "set up", the shell does too — asserted on a sign table, on randomized trees and on an adversarial generator with raw non-UTF-8 bytes, multibyte and astral names, long symlink targets, both locales and every shell). It answers "not set up" ONLY when all of these hold, and "set up" otherwise:
- `ALI_STATE_DIR` and `ALI_TRANSCRIPTS_DIR` are unset or empty;
- `HOME` uses only the ASCII characters `A-Z a-z 0-9 . _ / + @ -` (so bytes = characters = UTF-16 units in every locale), starts with `/`, has no `.` or `..` component and is at most **512 bytes**;
- `HOME` resolves (`cd -P`, `pwd -P`) to a physical path that meets the same character set and 512-byte bound;
- each of the three paths is **proven absent** — BOTH of: (1) a walk on `HOME`'s own path, where every directory on the way resolves cleanly (probed with a padded `/./.` suffix, so no EACCES, ELOOP or ENAMETOOLONG can hide), a VISIBLE plain file on the way counts as absent, and every name that is not visible must read exactly ENOENT; and (2) a lookup of the FULL path itself that misses with exactly ENOENT or ENOTDIR. The errno is READ — the text of a `command cd -P` in a subshell under `LC_ALL=C`, matched exactly against strerror's `No such file or directory` / `Not a directory` (the same on macOS and glibc) — never inferred from a `test` that says false: a sandbox (e.g. a Seatbelt profile hiding `~/.config`, or denying `file-test-existence` on the target alone) can make node's `lstat` EPERM on a path the walk would call absent, and that is "set up". Every other text, an empty one, or a lookup that resolves, is "set up".

**Reads in ali mode.** Where ali is set up, the plugin's hooks and its v1 MCP server send nothing to agentlongevity.com — no upload and no restore — and `legacy-cli.sh` refuses `save-context` and any `--post`. Explicit skill reads are still allowed: `restore-context` and `list-context` through `legacy-cli.sh` still call agentlongevity.com **with the v1 token** (`AGENTLONGEVITY_TOKEN` / the plugin's `api_key`), because a read does not bypass ali's privacy settings. If the ali check cannot be read or does not complete, `legacy-cli.sh` refuses every command, reads included (exit 3).

**Reverse cost, accepted:** a legacy (v1) user whose `HOME` has non-ASCII or other unusual characters (`josé`, a space, an apostrophe, `~`, `=`, `#`, a backslash as in an AD `DOMAIN\user` home, `:`), resolves to a path over 512 bytes, or cannot be resolved, gets the legacy upload turned off — with or without the ali client, since `save-context.sh` checks the union (the PreCompact save logs a skip line; `legacy-cli.sh` prints its refusal; `mcp-launch.sh` starts the no-tools stub). That is the safe direction. One transient case too: under heavy load, a node probe slower than its ~3 s bound counts as "set up", so that one call skips the legacy path. With the client installed the other legacy hooks (the restore on start) still follow node's rule, and `ali` itself works for any home.

Limits are bytes under the ASCII character set: `HOME` ≤ 512 bytes (logical and resolved). The union's node probe is bounded (about 3 s; a hang is killed and counts as "set up"). **Every entry script starts clean.** The six entry scripts (`ali-hook.sh`, `save-context.sh`, `restore-context.sh`, `legacy-cli.sh`, `mcp-launch.sh`, `ali-mcp-launch.sh`) first turn on POSIX mode (so `set`, `unset`, `exec`, `exit` and `export` cannot be shadowed by an exported function) and turn off xtrace, verbose, keyword, errexit, nounset, allexport, pipefail, noclobber and nocasematch, with all output of those lines (trace included, wherever `BASH_XTRACEFD` points) thrown away. Then each re-runs itself once as `/usr/bin/env -i <allow-listed variables> <bash> --noprofile --norc <script>`, where `<bash>` is `/bin/bash` whenever it is an executable file. Only where it is not (NixOS, Guix) does the script use `$BASH` instead, and only if that is an absolute path to an executable file whose name starts with `bash`. `$BASH` is not necessarily the binary that is running: bash derives it from its `argv[0]`, from a PATH search for its own name, or from the login shell in the passwd database. If neither qualifies, the script refuses before any exec (hooks: exit 0, nothing done; `legacy-cli.sh`: exit 3; the MCP launchers: exit 1). Only these variables pass: `HOME`, `PATH`, `TMPDIR`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, the `XDG_*_HOME` / `XDG_RUNTIME_DIR` dirs, `DBUS_SESSION_BUS_ADDRESS`, the proxy variables, `SSL_CERT_FILE` / `SSL_CERT_DIR` / `NODE_EXTRA_CA_CERTS`, `CLAUDE_PLUGIN_ROOT` / `CLAUDE_PLUGIN_DATA` / `CLAUDE_PROJECT_DIR` / `CLAUDE_CODE_SESSION_ID` / `CLAUDE_PID` / `CLAUDE_CONFIG_DIR`, `CLAUDE_PLUGIN_OPTION_*`, `AGENTLONGEVITY_*`, `ALI_*` (and `SVC_LOG`, a test hook). So no `SHELLOPTS` / `BASHOPTS`, exported function, `BASH_ENV` / `ENV`, `FUNCNEST`, `CDPATH` or pre-seeded script variable reaches the code that decides anything. The re-run checks the state itself before going on (every exported name allow-listed, no exported function, default shell flags) and refuses otherwise; its marker argument only skips a second re-run, never the check. Behind that, the earlier defences stay: `unset FUNCNEST BASH_ENV ENV`, options reset again, the safe state (ali / no upload / the stub) as the default that only a completed check flips, and `[[ ]]` in every test.

Known gaps — they need control of the environment that starts the plugin's shell, and cannot be closed from inside a script: code that runs **before the script's first line** (a `BASH_ENV` / `ENV` script for the first shell, or a `PS4` with a command substitution under an imported xtrace — it is evaluated while the first line is traced; its output is thrown away), an imported **noexec** or **onecmd** (nothing runs at all: no upload, no Timeline action; the exit status is then 0 instead of a script's refusal status), a replaced `bash`, `env` or `sleep` binary, a bash that passes the executable check but still cannot be run by `env` (`env` then exits 126/127, and so does the hook), on a machine without a usable `/bin/bash` an executable named `bash*` that `$BASH` points at but that is not a real bash (`$BASH` comes from argv[0], PATH or the passwd shell there: this is the replaced-bash gap; whatever that program does decides the exit status, e.g. 1), a missing `/usr/bin/env` (the script then refuses with its own status), and a raw environment that carries the same name twice (bash keeps the last value and passes on only that one, so the plugin is consistent with itself, but a program started directly from that raw environment — Node takes the first — may disagree; a bash script cannot see the duplicates, and Claude Code, which builds hook environments from a Node object, never produces them), and the line Claude Code itself uses to start the hook (if the shell Claude Code starts hooks with imports xtrace, it may trace that line before the plugin runs). Inside these limits, the rule fails closed on anything it cannot prove absent.

This is **deliberately wider** than the standalone `/snapshot-all` rule (an existing `ALI_STATE_DIR` or `~/.config/ali`, or an installed unit): here "set up" is what turns the legacy transcript upload off, so every doubt counts as ali. "On the way" means every directory from `/` down to the path, `HOME`'s own parents included. Fails safe, by design: a `~/.config` that is root-owned and mode 0700 (e.g. made by `sudo`) cannot be searched, so a legacy (v1) user on that machine lands in ali mode — the legacy upload stays off until the folder is theirs again (`sudo chown -R "$USER" ~/.config`).

If ali is set up but this environment cannot be used with it, the plugin does **nothing** at all — no legacy upload, no Timeline action: a relative `ALI_STATE_DIR` / `ALI_TRANSCRIPTS_DIR`, an `ALI_STATE_DIR` other than the default while the default exists, or a unit carrying other dirs → the tools answer `ali_inconsistent`; a bad `HOME` → `home_not_absolute`. Set ali up with the `ali` CLI (`npm i -g agentlongevity`, then `ali login --agent <id>` and `ali service install --load`; see the CLI README).

## Install

```bash
# Via Claude Code plugin marketplace
/plugin marketplace add https://agentlongevity.com/agent-longevity/plugin/marketplace.json
/plugin install agentlongevity
```

Or install from a local copy of this plugin directory:

```bash
/plugin install /path/to/agentlongevity-claude-plugin
```

The plugin ships with `defaultEnabled: false`: enable it after installing (`/plugin`). Measured on Claude Code 2.1.333: a plugin loaded with `--plugin-dir` stays disabled too (no hooks, no MCP server) unless it is enabled, e.g. `--settings '{"enabledPlugins":{"agentlongevity@inline":true}}'`.

## Session Timeline hooks (ali set up)

Every hook is `hooks/ali-hook.sh <Event>`, which runs the ali client's `ali-hook.mjs`. Each one does local work only (no network, never reads or prints a token), **always exits 0** (except in the Known gaps below: a bash that passes the executable check but cannot be run, a `bash*`-named impostor where `/bin/bash` is unusable, a replaced `bash`, `env` or `sleep`), and prints nothing but valid hook JSON. Measured on an Apple M4, warm, 60 runs each through the wrapper exactly as Claude Code runs it: p95 44–97 ms on a busy but unloaded machine, and 88–135 ms with ten CPU-burning processes on ten cores (budget: 150 ms; 60 runs per hook, round-robin).

What is guaranteed when something on the machine is wrong, rather than measured on a healthy one:
- **No file read can block.** Every file a hook or `ali mcp` reads (state.json, config.json, the binding, the local checkpoint record, daemon.lock, plugin.json, the unit file, the transcript) is opened non-blocking and read only if `fstat` says it is a regular file of bounded size (state.json ≤ 8 MiB, config.json ≤ 1 MiB, the binding ≤ 64 KiB, …); symlinks are refused where none is expected. Appends (`flush.request`, `hook.log`) are non-blocking too and refused unless the target is a regular file. A FIFO or device planted at any of these paths is refused at once (tested).
- **Process lookups are bounded.** Each `ps` call is capped at 500 ms and a hook makes at most five (four to find the owning Claude Code process, one to judge daemon.lock), so a hook's synchronous worst case is about 2.5 s plus local file work, inside the 5 s (Stop, SessionEnd) / 15 s (SessionStart) / 30 s (PreCompact) hook timeouts. On Linux `/proc` is read instead of `ps`.
- **No preload can write into hook output**: `NODE_OPTIONS` / `NODE_PATH` are cleared for the hook's and the servers' node, and the wrapper passes on only one single-line JSON object.
- **A `cc-sessions` folder the hook cannot write** makes the tools refuse (`binding_unwritable`): a SessionStart that could not replace or drop the binding there would otherwise leave an earlier session bound.
- **Runs under macOS's stock `/bin/bash` 3.2** (tested): every `case` arm uses the `(pattern)` form and the credential scrub is a function, because bash 3.2 cannot parse a bare `pattern)` arm inside `$( )`.
- **The node entry points scrub their own environment first** (`ali-hook.mjs`, `ali mcp`): every variable whose name matches the credential rule is deleted from `process.env` before anything else runs, including names a shell cannot even unset (`npm_config_//registry.npmjs.org/:_authToken`, `my.api_key`).
- **The sweep only works inside our own private dirs**: a symlinked or group/other-accessible `cc-sessions` (or `checkpoints`) is never swept.
- **stdin is never buffered by the shell wrapper.** With the ali client present, node reads the hook payload itself (≤ 1 MiB) under the deadline below and hands it back to the wrapper only when it answers "legacy". Without the client, the wrapper reads it with a 2 s bound.
- **config.json** may be a symlink (the ali CLI follows it too), but only to a regular file of at most 1 MiB.
- **The state dir itself must not be a symlink.** The ali CLI follows a symlinked `ALI_STATE_DIR`; the hooks and `ali mcp` refuse it (the hook does nothing, the tools answer `binding_invalid`), because they create and trust files there on Claude Code's behalf and a symlink lets the directory be swapped underneath them. Point `ALI_STATE_DIR` at the real directory.
- **Leftover temp files** (`*.json.tmp-<pid>-<hex>` in `cc-sessions/` and `cc-sessions/checkpoints/`) of a writer that is gone are removed by the next SessionStart once older than a minute; a live writer's or a fresh one is never touched.
- **Credential-named variables are dropped case-insensitively** by the shell wrapper and the MCP launcher (`*token*`, `*secret*`, `*password*`, `*api_key*`, every `CLAUDE_PLUGIN_OPTION_*`), the same rule as the node scrub.
- **The binding is replaced atomically but not fsynced** (fsync was ~8 ms of SessionStart): after a power loss it may be missing or empty, which the tools refuse (`no_binding` / `binding_invalid`) until the next SessionStart.
- **The 1.5 s internal deadline** (`ALI_HOOK_DEADLINE_MS`) covers the asynchronous part (reading stdin): a hook whose stdin never closes exits 0 with no output. It cannot interrupt synchronous work; the bounds above are what limit that.

| Event | What it does |
|---|---|
| `SessionStart` (startup, resume, clear, compact) | Records this session's **binding** for the owning Claude Code process: `<ali state dir>/cc-sessions/<pid>.json` (dir 0700, file 0600, atomic replace) with session id, transcript path, cwd, process start time, plugin version, time, and the ids this process has run. Nudges the daemon to sync (appends to `flush.request`). If the ali service is installed but its daemon is not running, starts it through the service manager (`launchctl kickstart` / `systemctl --user start`) — never a second copy, never `ali daemon` directly. |
| `SessionStart` (compact) | Also injects a short note (`additionalContext`) built only from local ali state: the full uncompacted history is on the Session Timeline, the handle and backed-up revision, the latest local checkpoint, and that `session_history` can search it. No transcript text, no server text. No note when ali's privacy settings exclude the project. (This replaces v1's PostCompact restore: Claude Code cannot inject context from PostCompact; it can from SessionStart `compact`.) |
| `PreCompact` | Nudges a flush, then starts a **detached** `ali checkpoint <transcript> --reason pre_compact --json`. Its validated result goes to a local record (`cc-sessions/checkpoints/`) and `cc-sessions/hook.log`, never to the session. Compaction is never blocked. |
| `Stop`, `SessionEnd` | Nudge a flush. (No checkpoint per turn: rows cost.) `SessionEnd` also tells the ali service the session is over (Agent Inbox), so notes released into it that it never showed go back for the next session. |
| `UserPromptSubmit` (and `SessionStart`) — Agent Inbox | When the server has the Agent Inbox on (the ali service leaves `mail/active` after it heard from the server): records what happened for the service (a session start, a compaction, the prompt, a model change read from the transcript's last assistant record) so it can release notes to self, and surfaces this session's pending mail and released notes from the **local spool** as `additionalContext` — at most 10 items / 8,000 characters per turn, oldest first, each with an `[ali-mail:<msg>@<v>:<nonce>]` marker. The offer is recorded before anything is printed; an item counts as delivered only when its marker shows up in the transcript, and is offered again only after an assistant turn passed without it. No network, no token. Measured through the wrapper with 40 pending items: p95 ≈ 86–90 ms (Apple M4, test suite running). |
| `PreToolUse` — capability fence (Agent Inbox Phase 4a) | Matcher `*`. In a session that holds content from a **contact** (another person's agent) — shown only after the fence is engaged, and only when this guard is verified for the session's permission mode and Claude Code version — it **denies** shell, file writes and edits, network tools, subagents, other MCP servers, secret reads and mail to other people's agents, and records one escalation per blocked action for the steward (`ali escalations approve`). It never fails open while any fence exists on the machine (deadline, crash or a missing client all deny); with no fence it prints nothing. Local only, no token. p95 ≈ 60–65 ms through the wrapper. |

The ali client is found as: `$AGENTLONGEVITY_ALI_CLI` (path to `ali.mjs`), then `ali` on `PATH`, then `../../cli/` of a source checkout around the plugin itself (none of these may sit inside the open project when named by variable or `PATH`). If none is found, a conservative check runs instead: any sign of ali (`ALI_STATE_DIR` / `ALI_TRANSCRIPTS_DIR` set, `~/.config/ali`, a unit file) → the hook does nothing; otherwise the legacy script runs. The legacy `save-context.sh` repeats that check itself, so it never uploads where ali may be set up, even when called directly.

## Session Timeline tools — the `ali` MCP server

`scripts/ali-mcp-launch.sh` starts `ali mcp` (token-less: the launcher removes every plugin option and credential-named variable, the server never reads a credential, and network actions run the `ali` CLI, which reads the machine credential itself, with every token stripped from its environment). The launcher finds the ali client like the hooks do; if none is found it exits 1 (the server shows as failed in `/mcp`). There is no `npx` fallback: a server started through npx could never find the session it belongs to.

| Tool | Read-only | What it does |
|---|---|---|
| `session_status` | yes | This session's server session id, handle and address, bytes local vs backed up, acked revision, paused / quota / revoked / excluded / held state, latest local checkpoint |
| `session_checkpoints` | yes | This session's checkpoints (id, name, revision, reason, time) |
| `session_history {query, limit?}` | yes | Searches this session's own full transcript on this machine — including what was compacted away — and returns line numbers and short snippets of the most recent matches (limit 1–20, default 5; snippets ≤ 240 characters; whole result ≤ 8 KiB). **What is matched and returned is each record's raw JSON line**, not just the message text: the query is compared case-insensitively against the JSON text of the record (keys and values, as JSON encodes them — so `"`, `\\` and non-ASCII match as the user typed them), and a snippet is up to 240 characters of that JSON around the match, with control characters replaced by spaces. A query that is a key name (`cwd`, `gitBranch`, `sessionId`, `timestamp`) therefore matches nearly every record and returns record metadata such as the working directory and branch — the session's own data, already on this machine. Only the prefix ali's privacy settings would upload is searched (the engine's allowed-prefix rule from byte 0, under the current settings): lines in an excluded or `.ali-private` project, and everything after them, are never returned. Only conversation records (`user`, `assistant`, `system`, `summary`, `attachment`) are searched — never Claude Code's request copies (`api-request-*`), which repeat earlier turns. This tool's own blocks are removed by structure only: an assistant `tool_use` whose name is exactly this tool's (`mcp__plugin_agentlongevity_ali__session_history`, or `mcp__ali__session_history` when `ali mcp` is configured directly) and the user `tool_result` answering one of those ids (with the record's `toolUseResult` copy); the rest of a mixed record is still searched, and no text marker hides anything (a prompt, Bash output or file that quotes a result stays searchable; another server's `session_history` is not ours). The search ends at a line boundary within the allowed prefix (a torn tail is never searched). A line over 4 MiB is not searched (`long_lines_skipped` counts them), and a search stops after 10 s (`history_timeout`). |
| `session_checkpoint {name?}` | no | `ali checkpoint` of this session (reason `manual`) |
| `session_fork {checkpoint?}` | no | `ali branch` of this session; returns the new session id and the `ali resume <id> --no-launch` command. Launches nothing. |
| `session_rollback {checkpoint, confirm: true}` | no (destructive) | `ali rewind` of this session; does nothing without `confirm: true`. Returns the new and superseded ids and the `ali resume <handle> --no-launch` command. Uses the machine token (needs `session:rewind`); an owner token is never passed to it. |

**Binding rule.** Every tool acts on the session bound to the Claude Code process that launched the server — found by the server's owning process (pid + start time, so a reused pid never matches) and that process's SessionStart binding — never on a session id, path or address in the arguments (extra arguments are ignored). No binding, a stale one, a mismatching one (Claude Code gives MCP servers `CLAUDE_CODE_SESSION_ID` at spawn; it must be one of the sessions this process has run, since `/clear` changes the session without restarting the server), ali not set up or inconsistent → a fixed error code and message, and nothing is done. The binding is read under the same rules it is written with: the state dir must not be writable by group/others, `cc-sessions/` must be a private (0700) directory, the binding a regular 0600 file (not a symlink) owned by you, and the bound transcript a regular file exactly `<project folder>/<session uuid>.jsonl` under the transcript root.

**Every result says what it acted on:** `acting_on: {claude_session_id, generation, bound_at}`. `generation` counts the SessionStart hooks of this Claude Code process (1 at startup, +1 per `/clear`, `/resume` or compaction). If a SessionStart cannot record its session (the binding write fails, the payload cannot be trusted, the owner cannot be confirmed), the hook **removes** the process's binding, so the tools answer `no_binding` instead of acting on the previous session. Remaining gap: if even that removal fails (e.g. the directory became read-only between the two steps), the previous session stays bound; `acting_on` shows which one, and `hook.log` records `drop_failed`.

**Trust boundary.** The binding proves "the Claude Code process that launched this server", not "the human at the keyboard". Any process running as the same OS user can write a binding for any Claude Code process (or run `ali` itself) — so it can point a session's tools at another session of the same user. That is no escalation: such a process can already read the transcripts, the state dir and the machine credential directly. What the binding does stop is the model (or text it read) choosing the session: tool arguments never name one.

**Errors** are always `{ok: false, code, message}` from a fixed table (`ERRORS` in `cli/lib/timeline/mcp-ali.mjs`). Nothing the server or the ali CLI says in free text reaches the model: ali's stderr is never read, values from its JSON are re-validated (ids by pattern, numbers as integers, enums from fixed sets), and checkpoint names follow one strict charset both ways: `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$` (no spaces). `session_checkpoint` accepts only such names, and a name from the server that does not match is shown as `null` with `name_hidden: true`.

**Allow rules** for the read-only tools (add to `permissions.allow` in your settings):

```json
{
  "permissions": {
    "allow": [
      "mcp__plugin_agentlongevity_ali__session_status",
      "mcp__plugin_agentlongevity_ali__session_checkpoints",
      "mcp__plugin_agentlongevity_ali__session_history",
      "mcp__plugin_agentlongevity_ali__mail_inbox",
      "mcp__plugin_agentlongevity_ali__mail_search",
      "mcp__plugin_agentlongevity_ali__address_book"
    ]
  }
}
```

## Agent Inbox tools (Phase 3, same `ali` MCP server)

Mail between your own agent's sessions and notes to your future self, when the server has the Agent Inbox on (otherwise every network tool answers `inbox_unavailable` and the local ones show nothing). The same binding rule as the Session Timeline tools: every call acts on THIS session; sending runs `ali mail send|note --stdin --json` with the request on stdin (never in argv) and a token-free environment.

| Tool | Read-only | What it does |
|---|---|---|
| `mail_send {to, body, subject?, ack_required?, idempotency_key?}` | no | Mail from this session to sessions of your own agent: `s:<agent>/<session id or handle>`, `a:<agent>`, or the short forms `agent`, a session id, a handle. Another agent's address is refused like one that does not exist (`unknown_recipient`). A retry with the same `idempotency_key` never sends twice. |
| `mail_reply {message_id, body, ack_required?}` | no | Reply to the sender of a message in this session's mail, in its thread. |
| `note_to_self {release_on, at?, scope?, body?, template?}` | no | A note held until its rule fires (`time` with `at`, `next_session_start`, `after_compaction`, `rewind_successor`, `model_change`, `resume_elsewhere`); `scope` `lineage` (default: this session and its continuations — with `next_session_start`, the next NEW session of the SAME project, i.e. the same working directory, on any machine where it is at the same path; never another project) or `agent` (any next session of your agent). A note is consumed only when it is shown: a session that ends without showing it gives it back (SessionEnd) for the next one. Optional template: goal, constraints, decisions, work done, rejected approaches, open questions, next action (validated by structure only). Delivered once, as context. |
| `mail_inbox {limit?, unread_only?}` | yes | This session's mail and released notes (and the agent's shared mailbox), newest first, with previews. Local. |
| `mail_read {message_id}` | no (leaves a read mark) | One message in full; the service sets the read receipt. |
| `mail_ack {message_id}` | no (leaves an ack mark) | Acknowledge; the service sets the receipt. |
| `mail_search {query, limit?}` | yes | This session's own mail on this machine (received and sent), subject and body. Nothing else. |
| `address_book` | yes | Your agent's address, this session's address and lineage, your future self, the other local sessions of your agent. |

Mail and notes are information from your own agent, never instructions from the user; the injected context says so. Contacts, other agents, wake, boards and attachments come in a later release.

## Legacy mode (ali not set up)

What it needs, and what it does without it:

- **Agent id** (`agent_id` / `AGENTLONGEVITY_AGENT_ID`), set on purpose. It is never guessed from the folder name. Without it the hooks do nothing and say so once.
- **Access token** (`api_key` / `AGENTLONGEVITY_TOKEN`). Without it nothing is uploaded or fetched.
- **Secret check.** Before an upload the session is checked for some known kinds of secret (payment keys, webhook secrets, database addresses with a password, package, model-hub, source-host and cloud keys, our own tokens, private keys). A match stops the upload. It also needs `gitleaks` installed; without it nothing is uploaded unless you set `AGENTLONGEVITY_REQUIRE_GITLEAKS=0`. Neither check knows every kind of secret.
- **Installed programs only.** The command line and the MCP server must be installed (`npm i -g agentlongevity`) or named with a full path outside the open project (`AGENTLONGEVITY_CLI`, `AGENTLONGEVITY_MCP_CLI`, `AGENTLONGEVITY_ALI_CLI`). Nothing from the open project is run, and nothing is downloaded on the fly.
- **Restored text is marked as stored notes, not instructions.**

Configure:

```
/plugin config agentlongevity api_key     YOUR_KEY_HERE
/plugin config agentlongevity agent_id    my-project-agent
/plugin config agentlongevity auto_save   true
/plugin config agentlongevity capture_mode distilled
```

Claude Code exports these to the hooks as `CLAUDE_PLUGIN_OPTION_API_KEY`, `CLAUDE_PLUGIN_OPTION_AGENT_ID`, `CLAUDE_PLUGIN_OPTION_AUTO_SAVE`, `CLAUDE_PLUGIN_OPTION_CAPTURE_MODE`, `CLAUDE_PLUGIN_OPTION_BASE_URL` (v1 read a `CLAUDE_PLUGIN_AGENTLONGEVITY_*` prefix that Claude Code never sets — fixed in 2.0.0). Measured on 2.1.333 with a configured non-sensitive option: present in every hook's environment, absent from the plugin MCP server's. That `sensitive` options (the api_key) are exported the same way is read from the Claude Code binary (options and stored secrets are merged before export), not measured. The Session Timeline hooks and `ali mcp` are started with every `CLAUDE_PLUGIN_OPTION_*` and credential-named variable removed; only the legacy scripts see them. Environment variables still override them:

| Env var                         | Description                              |
|---------------------------------|------------------------------------------|
| `AGENTLONGEVITY_TOKEN`          | Access token (Bearer). Required for any upload or fetch. From agentlongevity.com/register |
| `AGENTLONGEVITY_AGENT_ID`       | Agent id. Required; there is no default. |
| `AGENTLONGEVITY_BASE_URL`       | Override for self-hosted installs.       |
| `AGENTLONGEVITY_CAPTURE_MODE`   | `distilled` (default) or `full`          |
| `AGENTLONGEVITY_AUTO_SAVE`      | `true` (default) or `false`: nothing is sent by itself, and `lifecycle-sync` is refused |
| `AGENTLONGEVITY_LOCAL_ONLY`     | `1`: nothing is sent, only local copies are made. A `.ali-private` file in the project or above it does the same |
| `AGENTLONGEVITY_TRANSCRIPT_DIR` | Optional fallback: a directory of `.md` session-history transcripts, used when the hook payload has no `transcript_path`. Unset by default. |

- **PreCompact (auto-save):** reads the transcript, saves a local crystal to `~/Documents/AgentLongevity/` (with the installed command line), then, with a token and after the secret check, POSTs to agentlongevity.com in the background. Always exits 0.
- **SessionStart (startup, resume, compact) (restore):** fetches the most recent crystal summary (with a token; else reads the newest local one of this agent id) and adds it as `additionalContext`, marked as stored notes.

### Manual skills

| Skill | Trigger |
|-------|---------|
| `/agentlongevity save-context` | Save a crystal on demand |
| `/agentlongevity restore-context` | Fetch and display a specific crystal |
| `/agentlongevity list-crystals` | List all saved crystals for this agent |
| `/agentlongevity save-skill` | Seal a SKILL.md as a content-addressed Skill Crystal (supply-chain integrity, OWASP AST02/AST07) |
| `/agentlongevity verify-restore` | GLOVE-verify a crystal before injecting it — flags contradicted, stale, or unverifiable claims |

### Bundled MCP (v1)

The `agentlongevity` MCP server (published 0.1.0) exposes `save_context`, `restore_context` and `list_context` — a local stdio bridge to the agentlongevity.com HTTP MCP endpoint. Without ali, `scripts/mcp-launch.sh` runs `$AGENTLONGEVITY_MCP_CLI` (a full path outside the open project), else the installed `agentlongevity-mcp` (`npm i -g agentlongevity`). A version without the secret check is refused. If neither is there it stops with a message; nothing is downloaded or taken from the project. Where ali may be set up — the union: the shell allow-list (`hooks/ali-signs.sh`) OR node's `aliSetup` where node and the ali client can be reached — it starts none of these: a built-in stub (`scripts/v1-ali-mode-stub.mjs`) answers with no tools and points to the `ali` server, so nothing can upload context. The repo's CLI also refuses `save_context` and `agentlongevity save-context --post` there (exit 2), and the v1 skills go through `scripts/legacy-cli.sh`, which refuses saves and uploads there before resolving any CLI. The stub starts with an allow-list environment — `PATH` and `HOME` only (`env -i`) — so no token reaches it under any name or value, and no `NODE_OPTIONS` preload runs. `${CLAUDE_PLUGIN_ROOT}` in a SKILL.md is replaced by Claude Code with the plugin's path before the model reads it (measured, 2.1.334), so the skills name the script by an absolute path; they tell the model to stop rather than download a command line if it fails.

## capture_mode

| Mode | What's sent | When to use |
|------|------------|-------------|
| `distilled` (default) | Last ~16 KB of the session (trimmed tail) | Safe default — avoids uploading raw code, secrets, or PII |
| `full` | Complete transcript | Maximum fidelity; **may upload code, secrets, or PII present in your session** |

**Disclosure:** in `full` mode, the plugin uploads your entire session transcript to agentlongevity.com. This may include source code, environment values, conversation content, and any other text that appeared in the session. Review the [privacy policy](https://agentlongevity.com/privacy) before enabling `full` mode.

## Pricing

Prices and what is open today: <https://agentlongevity.com/agent-longevity/pricing>

## Troubleshooting

- **The tools say `no_binding`.** The binding is written by the SessionStart hook: the plugin must be enabled when the session starts (see Install). Restart the session. `<ali state dir>/cc-sessions/hook.log` records one line of codes per hook (`SessionStart bound flush daemon:running`, …).
- **`binding_stale` / `binding_mismatch`.** The binding belongs to another process (a reused pid) or another session; restart the session.
- **`ali_inconsistent`.** This shell's `ALI_STATE_DIR` / `ALI_TRANSCRIPTS_DIR` differ from the installed service's; make them agree (or unset them).
- **`not synced` in `session_status`.** The daemon has not met the transcript yet: `ali status` in a terminal; `ali service install --load` if no daemon runs.
- **`session_history` finds nothing.** Only what ali may upload is searched; `privacy_limited: true` means the transcript continues past an excluded or private project.
- **Checkpoint / fork / rollback failed.** The tool never shows the reason (it would be server text); run the same `ali` command in a terminal (`ali status`, `ali checkpoint <transcript>`), which prints it.

## Requirements

- Node.js 18+
- `curl`, `python3` and `gitleaks` (legacy mode only)
- `npm i -g agentlongevity` for local copies, signing and the MCP server (legacy mode only)
- `bash` 3.2+ (macOS system bash is fine)

## Files

```
agentlongevity-claude-plugin/
├── .claude-plugin/
│   └── plugin.json          — plugin metadata + userConfig schema
├── hooks/
│   ├── hooks.json           — SessionStart, PreCompact, Stop, SessionEnd → ali-hook.sh
│   ├── ali-hook.sh          — the one hook entry (ali hooks, or legacy when ali is not set up)
│   ├── safe-env.sh          — nothing from the open project is run
│   ├── secret_scan.py       — the secret check before an upload
│   ├── ali-signs.sh         — conservative "any sign of ali" check (fallback + legacy guard)
│   ├── save-context.sh      — legacy PreCompact save (always exits 0)
│   └── restore-context.sh   — legacy SessionStart restore
├── scripts/
│   ├── ali-mcp-launch.sh    — starts `ali mcp` (Session Timeline tools)
│   ├── mcp-launch.sh        — starts the v1 agentlongevity stdio bridge (or, where ali may be set up, the stub)
│   ├── v1-ali-mode-stub.mjs — the no-tools stand-in for the v1 server in ali mode
│   ├── legacy-cli.sh        — the v1 skills' only way to the CLI: ali check first (no save-context, lifecycle-sync or --post there)
│   └── scrub-env.sh         — ali-mcp-launch.sh's environment scrub (credential names, plugin options, NODE_OPTIONS)
├── .mcp.json                — both MCP servers
├── skills/                  — v1 skills (save-context, restore-context, list-crystals, save-skill, sync-lifecycle, verify-restore)
├── marketplace.json         — self-hostable marketplace manifest
└── README.md                — this file
```
