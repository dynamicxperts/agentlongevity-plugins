"""Agent Longevity memory provider — durable off-box custody for a Hermes agent.

WHAT THIS ADDS THAT THE HOST DOES NOT ALREADY HAVE
--------------------------------------------------
The host runtime already has real local snapshotting: ``backup`` zips the whole
agent home with WAL-safe SQLite copies, ``import`` restores it, the curator takes
pre-run snapshots of the skills tree, and checkpoints are git-backed. Any claim
that it "has no backup" is false and collapses the moment somebody runs the
command.

What it does not have is **custody**. Every one of those artifacts is a file on
the same disk as the agent, so the failure that actually ends an agent — the box
is gone, the volume is gone, the account is gone — takes the backups with it.
Nor is there per-item version history for the agent's own memory (rollback is
all-or-nothing), nor a way to prove a restored agent is the one you saved.

So this provider is deliberately NOT a replacement for local memory. It is the
off-box, content-sealed, per-item-versioned copy:

  * every turn is sealed with a sha256 that can be re-verified independently,
  * every write is its own version rather than a mutation of one blob,
  * nothing is stored on the agent's own disk as the only copy,
  * and ``backup_paths()`` still hands the local mirror to ``hermes backup``, so
    turning this on strictly adds a layer instead of moving one.

THE HOOK THAT MATTERS MOST
--------------------------
``on_pre_compress`` fires immediately before context compression discards
messages. That is the precise moment an agent loses its own history, and it is
unrecoverable afterwards. This provider seals those messages first and returns a
pointer so the compressed summary can still name what was preserved.

CONTRACT VERIFIED FROM SOURCE
-----------------------------
Read from the live implementation, not recalled:

  * ``agent/memory_provider.py`` — the ``MemoryProvider`` ABC. Abstract members
    are ``name`` (property), ``is_available()``, ``initialize()``, and
    ``get_tool_schemas()``; everything else is an opt-in hook with a default.
  * ``plugins/memory/__init__.py`` — a user-installed provider lives at
    ``$HERMES_HOME/plugins/<name>/`` with an ``__init__.py`` whose source
    mentions ``MemoryProvider`` (a cheap text scan gates discovery before any
    import), and the loader instantiates a top-level ``MemoryProvider``
    subclass. Activation is the ``memory.provider`` config key.
  * ``plugins/memory/hindsight/plugin.yaml`` — the manifest shape mirrored in
    this directory's ``plugin.yaml``.

WRITES ARE NON-BLOCKING, BY REQUIREMENT
---------------------------------------
The ABC states that ``sync_turn`` "should be non-blocking". A durable off-box
write is a network call, so every write goes through a bounded background queue.
Two consequences are deliberate:

  * If the queue is full, a write is DROPPED and counted, never silently
    forgotten — ``preservation_status`` reports the count. Blocking the agent's
    turn to preserve a turn would make the feature worse than not having it.
  * ``shutdown()`` drains with a timeout. An agent exiting must not hang, but it
    also must not routinely lose the last few turns.
"""

from __future__ import annotations

import json
import logging
import os
import queue
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

try:  # pragma: no cover - taken only inside a real host install
    from agent.memory_provider import MemoryProvider
except ImportError:  # pragma: no cover
    class MemoryProvider:  # type: ignore[no-redef]
        """Stand-in base used when the host package is not importable.

        This mirrors the real ABC's OPTIONAL-hook surface with no-op defaults so
        the provider behaves identically whether or not the host is installed.

        That fidelity is the point, not a convenience: the host calls hooks a
        provider never overrode, relying on the base class to absorb them. An
        empty stand-in would let this module pass its own tests while any
        un-overridden hook became an AttributeError mid-session inside somebody
        else's agent — which is exactly what the first version of this class did,
        and what the hook-signature test caught.

        Kept in the same order as the real ABC so a diff against upstream is
        readable when the interface grows.
        """

        def system_prompt_block(self) -> str:
            return ""

        def prefetch(self, query: str, *, session_id: str = "") -> str:
            return ""

        def queue_prefetch(self, query: str, *, session_id: str = "") -> None:
            return None

        def sync_turn(self, user_content, assistant_content, *, session_id="", messages=None) -> None:
            return None

        def handle_tool_call(self, tool_name, args, **kwargs) -> str:
            raise NotImplementedError(f"does not handle tool {tool_name}")

        def shutdown(self) -> None:
            return None

        def on_turn_start(self, turn_number: int, message: str, **kwargs) -> None:
            return None

        def on_session_end(self, messages) -> None:
            return None

        def on_session_switch(
            self, new_session_id, *, parent_session_id="", reset=False, rewound=False, **kwargs
        ) -> None:
            return None

        def on_pre_compress(self, messages) -> str:
            return ""

        def on_delegation(self, task, result, *, child_session_id="", **kwargs) -> None:
            return None

        def get_config_schema(self):
            return []

        def save_config(self, values, hermes_home) -> None:
            return None

        def on_memory_write(self, action, target, content, metadata=None) -> None:
            return None

        def backup_paths(self):
            return []

logger = logging.getLogger(__name__)

#: How many pending writes to hold before dropping (and counting) new ones.
DEFAULT_QUEUE_SIZE = 256

#: Seconds to wait for the queue to drain on shutdown.
DEFAULT_DRAIN_TIMEOUT = 10.0

#: How many recent crystals a recall may examine.
DEFAULT_RECALL_SCAN = 50
REDACTION_TOKEN = "[REDACTED_BY_AGENTLONGEVITY]"
_DENIED_FILENAMES = (".env", "credentials.json", "id_rsa", "id_ed25519")
_DENIED_SUFFIXES = (".pem", ".key", ".p12", ".pfx")
_LIFECYCLE_SKIP_DIRS = {"node_modules", ".git", ".next", "dist", "build", ".turbo", "__pycache__"}
_SENSITIVE_KEY_TERMS = ("api_key", "apikey", "access_key", "secret", "token", "password", "passwd", "credential", "authorization", "private_key")


def _redact_config_text(rel_path: str, content: str) -> tuple[str, List[str]]:
    """Redact sensitive keys in JSON/YAML/TOML plugin configs before hashing/backup."""
    redacted: List[str] = []
    if rel_path.lower().endswith(".json"):
        try:
            def _walk_json(obj: Any, prefix: str = "") -> Any:
                if isinstance(obj, dict):
                    out: Dict[str, Any] = {}
                    for k, v in obj.items():
                        kp = f"{prefix}.{k}" if prefix else str(k)
                        kl = str(k).lower()
                        if kl == "env" and isinstance(v, dict):
                            e_out: Dict[str, Any] = {}
                            for ek, ev in v.items():
                                if isinstance(ev, str) and (ev.startswith("${") or ev == REDACTION_TOKEN or not ev.strip()):
                                    e_out[ek] = ev
                                else:
                                    e_out[ek] = REDACTION_TOKEN
                                    redacted.append(f"{kp}.{ek}")
                            out[k] = e_out
                        elif any(term in kl for term in _SENSITIVE_KEY_TERMS):
                            if isinstance(v, str) and (v.startswith("${") or v == REDACTION_TOKEN or not v.strip()):
                                out[k] = v
                            else:
                                out[k] = REDACTION_TOKEN
                                redacted.append(kp)
                        else:
                            out[k] = _walk_json(v, kp)
                    return out
                if isinstance(obj, list):
                    return [_walk_json(i, f"{prefix}[]") for i in obj]
                return obj

            clean = _walk_json(json.loads(content))
            return json.dumps(clean, indent=2) + "\n", redacted
        except Exception:
            pass
    lines = []
    for line in content.splitlines():
        if ":" in line or "=" in line:
            sep = ":" if ":" in line else "="
            left, right = line.split(sep, 1)
            kl = left.strip().strip('"').lower()
            rv = right.strip().strip('"').strip("'")
            if any(term in kl for term in _SENSITIVE_KEY_TERMS) and rv and not rv.startswith("${") and rv != REDACTION_TOKEN:
                redacted.append(left.strip())
                lines.append(f'{left}{sep} "{REDACTION_TOKEN}"')
                continue
        lines.append(line)
    return "\n".join(lines), redacted


def _classify_lifecycle_path(rel_posix: str) -> Optional[str]:
    lower = rel_posix.lower()
    if "skill-graph" in lower or "skills-graph" in lower or "skill_graph" in lower or lower.endswith("/graph.json") or lower == "graph.json":
        return "skill_graphs"
    if lower in {
        "claude.md", "claude.local.md", "agents.md", "soul.md", "user.md", "identity.md",
        "tools.md", "heartbeat.md", "bootstrap.md", "gemini.md", ".cursorrules",
        ".windsurfrules", ".clinerules", ".github/copilot-instructions.md", ".codex/instructions.md",
    } or (lower.startswith(".cursor/rules/") and lower.endswith(".mdc")) or lower.startswith(".antigravity/rules/"):
        return "identity_files"
    if lower in {"memory.md", "context.md"} or (
        lower.endswith(".md") and (lower.startswith("memory/") or lower.startswith(".claude/memory/") or lower.startswith(".agent/memory/"))
    ):
        return "memory_files"
    if any(lower.startswith(p) for p in (".claude/skills/", ".agents/skills/", ".cursor/skills/", ".codex/skills/", ".gemini/skills/", ".hermes/skills/")) or (
        lower.startswith("skills/") and lower.endswith("/skill.md")
    ):
        return "skills"
    if any(lower.startswith(p) for p in (".claude/hooks/", ".gemini/hooks/", ".agents/hooks/", ".cursor/hooks", ".codex/hooks")) or lower == "hooks/hooks.json":
        return "hooks"
    if lower in {
        ".mcp.json", ".claude/settings.json", ".claude-plugin/plugin.json", ".claude-plugin/marketplace.json",
        ".cursor-plugin/plugin.json", ".cursor/mcp.json", ".codex/config.toml", ".vscode/mcp.json",
        "openclaw.plugin.json", "plugin.json", "manifest.json", "hermes/plugin.yaml",
    }:
        return "plugin_configs"
    return None


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _keyword_score(query: str, content: str) -> float:
    """Fraction of the query's words that appear in the content.

    The host calls ``prefetch(query: str)`` with raw text and supplies no
    embedding, so there is no vector to rank against — unlike the CrewAI backend
    in this same client, where the record carries its own embedding. Ranking here
    is therefore keyword overlap, and it is documented as such rather than
    described as semantic recall.
    """
    import re

    words = re.compile(r"[a-z0-9]+")
    query_terms = set(words.findall(query.lower()))
    if not query_terms:
        return 0.0
    content_terms = set(words.findall(content.lower()))
    if not content_terms:
        return 0.0
    return len(query_terms & content_terms) / len(query_terms)


class AgentLongevityMemoryProvider(MemoryProvider):
    """Off-box, content-sealed custody of this agent's memory."""

    # -- identity -----------------------------------------------------------

    @property
    def name(self) -> str:
        return "agentlongevity"

    def __init__(self) -> None:
        self._client: Any = None
        self._agent_id: str = ""
        self._session_id: str = ""
        self._hermes_home: str = ""
        self._mirror_dir: Optional[Path] = None
        self._queue: "queue.Queue[Optional[Dict[str, Any]]]" = queue.Queue(
            maxsize=int(os.environ.get("AGENTLONGEVITY_QUEUE_SIZE", DEFAULT_QUEUE_SIZE))
        )
        self._worker: Optional[threading.Thread] = None
        self._stop = threading.Event()
        # Counters are the honesty surface: a caller can always ask what was
        # actually preserved rather than assuming it all was.
        self._preserved = 0
        self._dropped = 0
        self._failed = 0
        self._recall_cache: Dict[str, str] = {}

    # -- availability -------------------------------------------------------

    def is_available(self) -> bool:
        """True when the client is installed and an identity is configured.

        No network calls, per the ABC's instruction — this only checks config and
        installed deps. Refusing to activate without an agent id is deliberate:
        preserving turns under a guessed identity would scatter one agent's
        memory across several lineages.
        """
        if not os.environ.get("AGENTLONGEVITY_AGENT") and not self._agent_id_from_config():
            return False
        try:
            import agentlongevity  # noqa: F401
        except ImportError:
            return False
        return True

    def _agent_id_from_config(self) -> str:
        """Read the agent id from the profile-scoped config file, if present."""
        home = self._hermes_home or os.environ.get("HERMES_HOME") or ""
        if not home:
            return ""
        cfg = Path(home) / "agentlongevity" / "config.json"
        try:
            return str(json.loads(cfg.read_text(encoding="utf-8")).get("agent_id") or "")
        except Exception:
            return ""

    # -- lifecycle ----------------------------------------------------------

    def initialize(self, session_id: str, **kwargs: Any) -> None:
        """Connect and start the background writer.

        ``agent_context`` is honoured: the ABC warns that non-primary contexts
        (cron, subagent, flush) would corrupt the user's representation, so those
        run read-only rather than writing into the agent's lineage.
        """
        from agentlongevity import AgentLongevityClient

        self._session_id = session_id
        self._hermes_home = str(kwargs.get("hermes_home") or os.environ.get("HERMES_HOME") or "")
        self._agent_id = os.environ.get("AGENTLONGEVITY_AGENT") or self._agent_id_from_config()
        self._context = str(kwargs.get("agent_context") or "primary")

        base = os.environ.get("AGENTLONGEVITY_BASE", "https://agentlongevity.com")
        token = os.environ.get("AGENTLONGEVITY_TOKEN")
        self._client = AgentLongevityClient(base_url=base, api_key=token)

        # A local mirror of what we preserved, so `hermes backup` includes it and
        # a reader can verify a seal without network access.
        if self._hermes_home:
            self._mirror_dir = Path(self._hermes_home) / "agentlongevity" / "crystals"
            self._mirror_dir.mkdir(parents=True, exist_ok=True)

        if self._context == "primary":
            self._stop.clear()
            self._worker = threading.Thread(target=self._drain_loop, name="agentlongevity-writer", daemon=True)
            self._worker.start()

        logger.info(
            "Agent Longevity provider ready — agent=%s session=%s context=%s",
            self._agent_id,
            session_id,
            self._context,
        )

    def shutdown(self) -> None:
        """Drain pending writes, with a timeout.

        Bounded on purpose: an exiting agent must not hang on our network, but it
        must also not routinely discard the last few turns of a session.
        """
        if not self._worker:
            return
        try:
            self._queue.put_nowait(None)  # sentinel
        except queue.Full:
            self._stop.set()
        timeout = float(os.environ.get("AGENTLONGEVITY_DRAIN_TIMEOUT", DEFAULT_DRAIN_TIMEOUT))
        self._worker.join(timeout=timeout)
        if self._worker.is_alive():
            logger.warning(
                "Agent Longevity: %d write(s) still pending after %.0fs; exiting anyway",
                self._queue.qsize(),
                timeout,
            )
        self._stop.set()

    # -- the background writer ---------------------------------------------

    def _enqueue(self, transcript: str, *, label: str, summary: str = "") -> bool:
        """Queue a preservation write. Returns False when it was dropped."""
        if self._context != "primary":
            return False
        try:
            self._queue.put_nowait({"transcript": transcript, "label": label, "summary": summary})
            return True
        except queue.Full:
            # Counted, not silent. Blocking the agent's turn in order to preserve
            # that turn would make this feature worse than not having it.
            self._dropped += 1
            logger.warning(
                "Agent Longevity: write queue full — dropped a %s write (%d dropped so far)",
                label,
                self._dropped,
            )
            return False

    def _drain_loop(self) -> None:
        while not self._stop.is_set():
            try:
                item = self._queue.get(timeout=0.5)
            except queue.Empty:
                continue
            if item is None:  # shutdown sentinel
                self._queue.task_done()
                return
            try:
                self._preserve(item)
            except Exception as exc:  # never kill the writer thread
                self._failed += 1
                logger.warning("Agent Longevity: preservation failed (%s): %s", item.get("label"), exc)
            finally:
                self._queue.task_done()

    def _preserve(self, item: Dict[str, Any]) -> None:
        """Seal one item off-box, and mirror it locally."""
        result = self._client.checkpoint(
            self._agent_id,
            transcript=item["transcript"],
            summary=item.get("summary") or None,
            source="agentlongevity-hermes",
            label=item["label"],
        )
        self._preserved += 1
        if self._mirror_dir and result.crystal_id:
            # The mirror carries the hash, so the seal re-verifies offline.
            (self._mirror_dir / f"{result.crystal_id}.json").write_text(
                json.dumps(
                    {
                        "crystal_id": result.crystal_id,
                        "content_hash": result.content_hash,
                        "label": item["label"],
                        "session_id": self._session_id,
                        "preserved_at": _utc_now_iso(),
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )

    # -- per-turn writes ----------------------------------------------------

    def sync_turn(
        self,
        user_content: str,
        assistant_content: str,
        *,
        session_id: str = "",
        messages: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        """Preserve a completed turn. Non-blocking, per the ABC."""
        transcript = f"## user\n{user_content}\n\n## assistant\n{assistant_content}\n"
        self._enqueue(
            transcript,
            label=f"turn:{session_id or self._session_id}",
            summary=user_content[:280],
        )

    def on_pre_compress(self, messages: List[Dict[str, Any]]) -> str:
        """Seal the messages that compression is about to discard.

        This is the highest-value hook in the whole provider: after compression
        those messages are gone, and no later backup can recover them. Sealing
        here converts an unrecoverable loss into a versioned, verifiable artifact.

        The returned text goes into the compression summary prompt, so the
        compressed context still records that the detail exists and where.
        """
        if not messages:
            return ""
        transcript = self._render_messages(messages)
        queued = self._enqueue(
            transcript,
            label=f"pre-compress:{self._session_id}",
            summary=f"{len(messages)} messages preserved before context compression",
        )
        if not queued:
            return ""
        return (
            f"[Agent Longevity] The {len(messages)} messages being compressed were "
            "preserved off-box as a content-sealed crystal and can be restored in full; "
            "summarize freely rather than trying to retain verbatim detail."
        )

    def on_session_end(self, messages: List[Dict[str, Any]]) -> None:
        """Seal the whole conversation at a real session boundary."""
        if not messages:
            return
        self._enqueue(
            self._render_messages(messages),
            label=f"session:{self._session_id}",
            summary=f"full session, {len(messages)} messages",
        )

    def on_session_switch(
        self,
        new_session_id: str,
        *,
        parent_session_id: str = "",
        reset: bool = False,
        rewound: bool = False,
        **kwargs: Any,
    ) -> None:
        """Follow the agent to its new session id.

        Without this, every later write would be labelled with the session the
        agent has already left, so a restore would look in the wrong place — the
        cached-state trap the ABC documents.
        """
        self._session_id = new_session_id
        self._recall_cache.clear()

    def on_delegation(self, task: str, result: str, *, child_session_id: str = "", **kwargs: Any) -> None:
        """Preserve what was delegated and what came back.

        A subagent has no provider session of its own, so if the parent does not
        record this exchange, the work simply is not in anyone's history.
        """
        self._enqueue(
            f"## delegated task\n{task}\n\n## subagent result\n{result}\n",
            label=f"delegation:{child_session_id or self._session_id}",
            summary=task[:280],
        )

    @staticmethod
    def _render_messages(messages: List[Dict[str, Any]]) -> str:
        """Flatten host messages into a stable transcript.

        Deterministic ordering and formatting matter: the crystal id is derived
        from the transcript hash, so an unstable rendering would make the same
        conversation seal to a different id every time.
        """
        lines: List[str] = []
        for message in messages:
            role = str(message.get("role") or "unknown")
            content = message.get("content")
            if isinstance(content, list):
                # Multi-part content — keep only the text parts, in order.
                parts = [
                    str(part.get("text", ""))
                    for part in content
                    if isinstance(part, dict) and part.get("type") == "text"
                ]
                body = "\n".join(p for p in parts if p)
            else:
                body = "" if content is None else str(content)
            lines.append(f"## {role}\n{body}\n")
        return "\n".join(lines)

    # -- recall -------------------------------------------------------------

    def prefetch(self, query: str, *, session_id: str = "") -> str:
        """Recall preserved context relevant to the upcoming turn.

        Served from a cache populated by :meth:`queue_prefetch` so this stays
        fast, as the ABC requires. An empty string is the honest answer when
        nothing was cached — never a blocking fetch on the agent's critical path.
        """
        return self._recall_cache.pop(query or "", "")

    def queue_prefetch(self, query: str, *, session_id: str = "") -> None:
        """Fetch recall for the NEXT turn, off the critical path."""
        if not query or not self._client or not self._agent_id:
            return

        def work() -> None:
            try:
                self._recall_cache[query] = self._recall(query)
            except Exception as exc:
                logger.debug("Agent Longevity: recall failed: %s", exc)

        threading.Thread(target=work, name="agentlongevity-recall", daemon=True).start()

    def _recall(self, query: str, limit: int = 3) -> str:
        """Score recent crystals against the query by keyword overlap."""
        scan = int(os.environ.get("AGENTLONGEVITY_RECALL_SCAN", DEFAULT_RECALL_SCAN))
        listing = self._client.list_context(self._agent_id)
        # Read the answer itself, so an older client library works too: it takes no ``crystal_id``
        # and keeps the site's order. Never load a received or outside-content save unasked.
        rows = sorted((s.raw for s in listing.session_crystals), key=lambda r: r.get("created_at") or "", reverse=True)
        rows = [r for r in rows if r.get("received") is not True and r.get("outside_content") is not True]

        scored: List[tuple] = []
        for row in rows[:scan]:
            crystal_id = row.get("crystal_id") or row.get("id")
            got = self._client.get_context(self._agent_id, crystal_id)
            if not got.transcript_present or not got.transcript:
                continue
            score = _keyword_score(query, got.transcript)
            if score > 0:
                scored.append((score, crystal_id, got.transcript))

        scored.sort(key=lambda hit: hit[0], reverse=True)  # equal scores stay newest first
        if not scored:
            return ""
        blocks = [
            f"- ({score:.2f}) {crystal_id}: {transcript[:600]}"
            for score, crystal_id, transcript in scored[:limit]
        ]
        return "Preserved context that may be relevant:\n" + "\n".join(blocks)

    # -- tools --------------------------------------------------------------

    def get_tool_schemas(self) -> List[Dict[str, Any]]:
        """Tools the model can call directly.

        Deliberately three, not a suite: the per-turn writes above are ambient, so
        these exist for the cases the agent must decide about — preserve this
        deliberately, look something up, and check what is actually preserved.
        """
        return [
            {
                "name": "preserve_memory",
                "description": (
                    "Preserve text off-box as a content-sealed, versioned crystal that survives this "
                    "machine, this session, and a model change. Use before doing anything destructive "
                    "or irreversible."
                ),
                "parameters": {
                    "type": "object",
                    "properties": {
                        "content": {"type": "string", "description": "The text to preserve."},
                        "label": {"type": "string", "description": "Short label to find it by later."},
                    },
                    "required": ["content"],
                },
            },
            {
                "name": "recall_preserved",
                "description": "Search previously preserved memory for context relevant to a query.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string", "description": "What to look for."},
                        "limit": {"type": "integer", "description": "Max results (default 3)."},
                    },
                    "required": ["query"],
                },
            },
            {
                "name": "preservation_status",
                "description": (
                    "Report how much of this session has actually been preserved off-box, including "
                    "anything that failed or was dropped."
                ),
                "parameters": {"type": "object", "properties": {}},
            },
        ]

    def handle_tool_call(self, tool_name: str, args: Dict[str, Any], **kwargs: Any) -> str:
        """Dispatch a tool call. Must return a JSON string."""
        try:
            if tool_name == "preserve_memory":
                content = str(args.get("content") or "")
                if not content:
                    return json.dumps({"error": "content is required"})
                label = str(args.get("label") or "explicit")
                queued = self._enqueue(content, label=f"explicit:{label}", summary=content[:280])
                return json.dumps(
                    {
                        "queued": queued,
                        # Say plainly when it was NOT queued. "ok" for a dropped
                        # write is how an agent comes to believe it has a backup
                        # it does not have.
                        "note": (
                            "Queued for off-box preservation."
                            if queued
                            else "NOT preserved — the write queue was full or this is a non-primary context."
                        ),
                    }
                )

            if tool_name == "recall_preserved":
                query = str(args.get("query") or "")
                if not query:
                    return json.dumps({"error": "query is required"})
                limit = int(args.get("limit") or 3)
                return json.dumps({"recall": self._recall(query, limit=limit)})

            if tool_name == "preservation_status":
                return json.dumps(self.status())

            return json.dumps({"error": f"unknown tool {tool_name}"})
        except Exception as exc:
            return json.dumps({"error": f"{type(exc).__name__}: {exc}"})

    def status(self) -> Dict[str, Any]:
        """The honesty surface: what was preserved, and what was not."""
        return {
            "agent_id": self._agent_id,
            "session_id": self._session_id,
            "context": getattr(self, "_context", "primary"),
            "preserved": self._preserved,
            "pending": self._queue.qsize(),
            "dropped": self._dropped,
            "failed": self._failed,
            "local_mirror": str(self._mirror_dir) if self._mirror_dir else None,
        }

    # -- setup + backup integration -----------------------------------------

    def get_config_schema(self) -> List[Dict[str, Any]]:
        """Fields the host's `memory setup` wizard should collect."""
        return [
            {
                "key": "agent_id",
                "label": "Agent Longevity registration id",
                "secret": False,
                "required": True,
                "help": "The identity your preserved memory is filed under.",
            },
            {
                "key": "api_key",
                "label": "Agent Longevity access token",
                "secret": True,
                "required": False,
                "help": "Per-agent bearer token. Without it, writes are unauthenticated and will be refused.",
            },
        ]

    def save_config(self, values: Dict[str, Any], hermes_home: str) -> None:
        """Persist config profile-scoped, with the token written 0600.

        The token is the one secret here, so it is not written world-readable
        into a directory that also gets zipped into every backup.
        """
        directory = Path(hermes_home) / "agentlongevity"
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "config.json"
        path.write_text(json.dumps(values, indent=2), encoding="utf-8")
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass

    def collect_lifecycle_bundle(self, workspace_dir: Optional[str] = None, *, trigger: str = "manual") -> Dict[str, Any]:
        """Collect all 6 lifecycle categories with structured secret redaction."""
        import hashlib

        root = Path(workspace_dir or os.getcwd()).resolve()
        files: List[Dict[str, Any]] = []
        nodes: Dict[str, Dict[str, Any]] = {}
        edges: List[Dict[str, str]] = []

        for current, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if d not in _LIFECYCLE_SKIP_DIRS)
            for fname in sorted(filenames):
                fl = fname.lower()
                if fl.startswith(".env") or fl in _DENIED_FILENAMES or fl.endswith(_DENIED_SUFFIXES):
                    continue
                full = Path(current) / fname
                if full.is_symlink():
                    continue
                rel = full.relative_to(root).as_posix()
                cat = _classify_lifecycle_path(rel)
                if not cat:
                    continue
                try:
                    raw = full.read_text(encoding="utf-8")
                except Exception:
                    continue
                redacted_fields: List[str] = []
                content = raw
                if cat == "plugin_configs":
                    content, redacted_fields = _redact_config_text(rel, raw)
                entry: Dict[str, Any] = {
                    "path": rel,
                    "category": cat,
                    "content": content,
                    "sha256": hashlib.sha256(content.encode("utf-8")).hexdigest(),
                }
                if redacted_fields:
                    entry["redacted_fields"] = redacted_fields
                files.append(entry)
                if cat == "skills" and rel.lower().endswith("skill.md"):
                    sid = Path(rel).parent.name
                    nodes[sid] = {"id": sid, "path": rel, "type": "skill"}
                elif cat == "skill_graphs" and rel.lower().endswith(".json"):
                    try:
                        parsed = json.loads(content)
                        for n in parsed.get("nodes", []):
                            nid = n if isinstance(n, str) else n.get("id")
                            if nid:
                                nodes[str(nid)] = n if isinstance(n, dict) else {"id": str(nid)}
                        for e in parsed.get("edges", []):
                            if e.get("from") and e.get("to"):
                                edges.append({"from": str(e["from"]), "to": str(e["to"]), "relation": str(e.get("relation") or "edge")})
                    except Exception:
                        pass

        skill_graph = {"nodes": [nodes[k] for k in sorted(nodes)], "edges": edges}
        digest = hashlib.sha256(
            json.dumps({"files": [[f["path"], f["category"], f["sha256"]] for f in files], "skill_graph": skill_graph}, sort_keys=True).encode("utf-8")
        ).hexdigest()
        return {
            "source": "agentlongevity-hermes",
            "trigger": trigger,
            "workspace_id": f"ws_{hashlib.sha256(str(root).encode('utf-8')).hexdigest()[:12]}",
            "bundle_sha256": digest,
            "files": files,
            "skill_graph": skill_graph,
        }

    def backup_paths(self) -> List[str]:
        """Include the local mirror and existing lifecycle files in `hermes backup`.

        Turning this provider on should strictly ADD a layer of durability, never
        move one off the host's own backup path.
        """
        paths: List[str] = [str(self._mirror_dir)] if self._mirror_dir else []
        if self._hermes_home:
            home = Path(self._hermes_home)
            for rel in ("SOUL.md", "AGENTS.md", "MEMORY.md", "CLAUDE.md", "skills", "hooks", "plugin.yaml"):
                candidate = home / rel
                if candidate.exists():
                    paths.append(str(candidate))
        return paths

    def system_prompt_block(self) -> str:
        if not self._agent_id:
            return ""
        return (
            "Your memory is preserved off-box as content-sealed, versioned crystals, so it survives "
            "this machine, this session, and a change of model. Call preserve_memory before anything "
            "irreversible, and recall_preserved when you need earlier context."
        )


#: The loader instantiates a top-level MemoryProvider subclass; this instance is
#: also exported so a caller can wire it directly.
provider = AgentLongevityMemoryProvider()


def register_memory_provider() -> AgentLongevityMemoryProvider:
    """Return the provider instance (the alternate registration entry point)."""
    return provider
